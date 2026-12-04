// 接続問題と、区分の複数選択の自動テスト。単語はすべて架空のもの
import { describe, expect, it } from 'vitest';
import {
  connectChoices,
  connectQuestions,
  filledPhrase,
  phraseQuestions,
  pickConnect,
  prepositionQuestions,
  REFLEXIVE_NO,
  REFLEXIVE_YES,
  reflexiveQuestion,
} from '../src/connect';
import type { Category, Word } from '../src/model';
import { emptyFilter, filterWords } from '../src/search';

let n = 0;
const make = (headword: string, meaning: string, note = '', category: Category = 'verb'): Word => ({
  id: `c${n++}`,
  category,
  fields: { headword, meaning, note },
  sources: ['1/1'],
  addedAt: '2026-01-10T03:00:00.000Z',
  updatedAt: '2026-01-10T03:00:00.000Z',
});

describe('前置詞と格', () => {
  const word = make('florpen', '跳ねる', '通常なし\n跳ねる相手（3格）。auf + 的（4格）、mit ＋ 道具（3格）＝～で跳ねる\nauf + 4格で「跳ねる」');
  const questions = prepositionQuestions(word);

  it('前置詞ごとに1問作り、同じ組は繰り返さない', () => {
    expect(questions.map((q) => [q.prompt, q.role, q.answers])).toEqual([
      ['（　？　）', '的', ['auf ＋ 4格']],
      ['（　？　）＝～で跳ねる', '道具', ['mit ＋ 3格']],
    ]);
  });

  it('あとに来るものは、問題文ではなくすべての選択肢に添える', () => {
    for (let i = 0; i < 30; i++) {
      const { answer, choices } = connectChoices(questions[0], [word]);
      expect(answer).toBe('auf ＋ 4格（的）');
      expect(choices).toHaveLength(8);
      expect(choices).toContain(answer);
      expect(choices.every((c) => c.endsWith('格（的）'))).toBe(true);
      // 同じ単語の他の正解は、誤りの選択肢にしない
      expect(choices).not.toContain('mit ＋ 3格（的）');
    }
  });

  it('あとに来るものが書かれていなければ、何も添えない', () => {
    const [q] = prepositionQuestions(make('zorbeln', '光る', '通常なし\ngegen + 4格で言う'));
    expect(q.prompt).toBe('（　？　）で言う');
    expect(connectChoices(q, [q.word]).answer).toBe('gegen ＋ 4格');
  });

  it('「in/an」はどちらか一方だけを選択肢に出し、「または」の格も誤りにしない', () => {
    const either = prepositionQuestions(make('blorfen', '着く', '通常なし\nin/an + 場所（3格）'))[0];
    const both = prepositionQuestions(make('quarzen', '歩く', '通常なし\nin ＋ 場所（3格）または行き先（4格）'))[0];
    expect(either.answers).toEqual(['in ＋ 3格', 'an ＋ 3格']);
    expect(both.prompt).toBe('（　？　）');
    for (let i = 0; i < 30; i++) {
      const { choices } = connectChoices(either, [either.word]);
      expect(choices.filter((c) => either.answers.some((a) => c === `${a}（場所）`))).toHaveLength(1);
      expect(connectChoices(both, [both.word]).choices).not.toContain('in ＋ 4格（場所）');
    }
  });

  it('かっこの前の言い方で答えが分かる部分は出さない', () => {
    const q = prepositionQuestions(make('zorbeln', '歩く', '通常なし\nim Garten（in ＋ 3格）などで場所を示す'))[0];
    expect(q.prompt).toBe('（　？　）などで場所を示す');
  });

  it('場所の問題では、ほかの場所の言い方を誤りにしない', () => {
    const [stay] = prepositionQuestions(make('florpen', '寝ている', '通常なし\nin + 寝る場所（3格）'));
    const [go] = prepositionQuestions(make('blorfen', '飛ぶ', '通常なし\nnach + 国の名前、in + 行き先（4格）'));
    // 添えた言葉を外して、前置詞と格だけで比べる
    const combos = (q: typeof stay) => connectChoices(q, [q.word]).choices.map((c) => c.replace(/（.*）$/, ''));
    for (let i = 0; i < 30; i++) {
      const stayChoices = combos(stay);
      expect(stayChoices).toContain('in ＋ 3格');
      expect(stayChoices).not.toContain('auf ＋ 3格');
      expect(stayChoices).not.toContain('bei ＋ 3格');
      const goChoices = combos(go);
      expect(goChoices).toContain('in ＋ 4格');
      expect(goChoices).not.toContain('auf ＋ 4格');
      expect(goChoices).not.toContain('nach ＋ 3格');
    }
  });

  it('相手の問題では、使える可能性のある組を誤りにしない', () => {
    const [q] = prepositionQuestions(make('gnarfen', '遊ぶ', '通常なし\nmit + 遊ぶ相手（3格）'));
    for (let i = 0; i < 30; i++) {
      const { choices } = connectChoices(q, [q.word]);
      expect(choices).not.toContain('gegen ＋ 4格（遊ぶ相手）');
      expect(choices).not.toContain('zu ＋ 3格（遊ぶ相手）');
    }
  });

  it('格のない言い方や、動詞以外からは作らない', () => {
    expect(prepositionQuestions(make('gnarfen', '飛ぶ', '通常なし\nnach + 国の名前'))).toEqual([]);
    expect(prepositionQuestions(make('der Blumpf', 'もの', 'zu + 3格', 'noun'))).toEqual([]);
  });
});

describe('sichの有無', () => {
  it('補足の1行目で決める', () => {
    expect(reflexiveQuestion(make('florpen / sich florpen', '喜ぶ', 'あり（任意）\n…'))).toMatchObject({
      title: 'florpen',
      answers: [REFLEXIVE_YES],
    });
    expect(reflexiveQuestion(make('blorfen', '着く', '通常なし\n…'))?.answers).toEqual([REFLEXIVE_NO]);
    expect(reflexiveQuestion(make('quarzen', '歩く', ''))).toBeNull();
    expect(connectChoices(reflexiveQuestion(make('zorbeln', '歩く', 'あり'))!, []).choices).toEqual([REFLEXIVE_YES, REFLEXIVE_NO]);
  });
});

describe('定型句', () => {
  const haben = make('haben', '持っている', '通常なし');
  const noun = make('Grumpf', '心配', 'die Grümpfe／Grumpf haben は「心配する」', 'noun');
  const take = make('blorfen', 'かかる、必要とする', '通常なし\neine Zorbel blorfen は「1回かかる」\nsich（3格） Quarz blorfen＝「休む」');
  const last = make('quarzen', '（時間が）かかる', '通常なし\nquarzt zwei Zorbeln は「長い」\num 7 da blorfen は「着く」');
  const words = [haben, noun, take, last, ...Array.from({ length: 8 }, (_, i) => make(`gnarf${'abcdefgh'[i]}en`, `動き${'一二三四五六七八'[i]}`))];

  it('名詞と動詞の定型句だけを、補足の欄から取り出す', () => {
    expect(phraseQuestions(words).map((q) => [filledPhrase(q), q.hint])).toEqual([
      ['Grumpf haben', '心配する'],
      ['eine Zorbel blorfen', '1回かかる'],
      ['sich（3格） Quarz blorfen', '休む'],
    ]);
  });

  it('意味が重なる動詞は、誤りの選択肢にしない', () => {
    const q = phraseQuestions(words)[1];
    for (let i = 0; i < 30; i++) {
      const { choices } = connectChoices(q, words);
      expect(choices).toContain('blorfen');
      expect(choices).not.toContain('quarzen');
    }
  });

  it('絞り込んだ単語の定型句を、単語帳全体の動詞で作る', () => {
    expect(connectQuestions([noun], words).map((q) => q.kind)).toEqual(['phrase']);
  });
});

describe('出題と範囲', () => {
  it('苦手の単語の問題を先に出す', () => {
    const weak = { ...make('blorfen', '着く', 'あり'), weak: true };
    const questions = connectQuestions([make('florpen', '跳ねる', '通常なし'), weak]);
    expect(pickConnect(questions, 1)[0].word.id).toBe(weak.id);
    expect(pickConnect(questions, 0)).toHaveLength(2);
  });

  it('区分は複数選べる', () => {
    const words = [make('der Blumpf', 'もの', '', 'noun'), make('florpen', '跳ねる'), make('zorb', '青い', '', 'other')];
    const found = filterWords(words, { ...emptyFilter(), categories: ['noun', 'verb'] });
    expect(found.map((w) => w.category).sort()).toEqual(['noun', 'verb']);
  });
});
