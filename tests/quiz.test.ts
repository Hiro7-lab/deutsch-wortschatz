// 単語テストの出題・採点と、出典のまとめ絞り込みの自動テスト。単語はすべて架空のもの
import { describe, expect, it } from 'vitest';
import { makeBackup, parseBackup } from '../src/backup';
import type { Category, Word } from '../src/model';
import { DEFAULT_PREFS } from '../src/prefs';
import { acceptedAnswers, applyAnswer, gradeWritten, makeChoices, meaningsOverlap, pickQuestions, setWeak } from '../src/quiz';
import { emptyFilter, filterWords, groupValue, sourceGroups } from '../src/search';

let n = 0;
const make = (headword: string, meaning: string, category: Category = 'noun', extra: Partial<Word> = {}): Word => ({
  id: `id${n++}`,
  category,
  fields: { headword, meaning },
  sources: ['1/1'],
  addedAt: '2026-01-10T03:00:00.000Z',
  updatedAt: '2026-01-10T03:00:00.000Z',
  ...extra,
});

describe('出題', () => {
  const pool = [
    ...Array.from({ length: 20 }, (_, i) => make(`der Blumpf${i}`, `もの${i}`)),
    make('der Zorbel', '苦手なもの', 'noun', { weak: true }),
  ];

  it('苦手の単語を先に出し、指定の数だけ選ぶ', () => {
    const queue = pickQuestions(pool, 10);
    expect(queue).toHaveLength(10);
    expect(queue[0].fields.headword).toBe('der Zorbel');
    expect(new Set(queue.map((w) => w.id)).size).toBe(10);
  });

  it('0は全部。和訳がない単語は出さない', () => {
    expect(pickQuestions([...pool, make('der Leer', '')], 0)).toHaveLength(21);
  });
});

describe('8択', () => {
  const target = make('florpen', '飛び跳ねる、はねる', 'verb');
  const words = [
    target,
    make('zorben', 'はねる、踊る', 'verb'),
    make('blanken', '大きく飛び跳ねる', 'verb'),
    make('der Florp', '石', 'noun'),
    ...['眠る', '食べる', '洗う', '歌う', '泳ぐ', '書く', '読む', '買う', '売る'].map((m, i) => make(`verb${i}`, m, 'verb')),
  ];

  it('正解を含む8つ。誤答は同じ区分から選び、意味が重なるものは除く', () => {
    for (let i = 0; i < 30; i++) {
      const choices = makeChoices(target, words);
      expect(choices).toHaveLength(8);
      expect(new Set(choices).size).toBe(8);
      expect(choices).toContain('飛び跳ねる、はねる');
      expect(choices).not.toContain('はねる、踊る');
      expect(choices).not.toContain('大きく飛び跳ねる');
      expect(choices).not.toContain('石');
    }
  });

  it('意味の重なりの判定', () => {
    expect(meaningsOverlap('（長く）ねむる', 'だらける、ねむる')).toBe(true);
    expect(meaningsOverlap('する、やる', '昼寝する')).toBe(false);
    expect(meaningsOverlap('～へ', 'あれへ')).toBe(false);
    expect(meaningsOverlap('歩く', '急いで歩く')).toBe(true);
    expect(meaningsOverlap('～が得意である', '大得意である')).toBe(true);
  });
});

describe('記述式の採点', () => {
  const noun = make('die Zörbel', '丸いもの');
  const grade = (input: string, target = noun, others: Word[] = []) => gradeWritten(input, target, [target, ...others]);

  it('冠詞まで合えば正解', () => {
    expect(grade(' die  Zörbel ')).toMatchObject({ correct: true, note: '' });
    expect(grade('die zörbel')).toMatchObject({ correct: true });
  });

  it('冠詞がない、違う、ウムラウトが違う場合は不正解', () => {
    expect(grade('Zörbel')).toMatchObject({ correct: false, note: '冠詞（der / die / das）も必要です。' });
    expect(grade('der Zörbel')).toMatchObject({ correct: false, note: '冠詞が違います。' });
    expect(grade('die Zorbel')).toMatchObject({ correct: false, note: 'ウムラウト（ä ö ü）や ß が違います。' });
    expect(grade('')).toMatchObject({ correct: false, answer: 'die Zörbel' });
  });

  it('同じ和訳の別の単語も正解', () => {
    const other = make('das Blank', '丸いもの');
    expect(grade('das Blank', noun, [other])).toMatchObject({ correct: true, answer: 'das Blank', others: [] });
  });

  it('「/」や語幹だけの見出し語', () => {
    expect(acceptedAnswers(make('florpen / sich florpen', 'a', 'verb'))).toContain('sich florpen');
    expect(acceptedAnswers(make('blank / sehr', 'a', 'other'))).toContain('sehr blank');
    expect(acceptedAnswers(make('blank / sehr', 'a', 'other'))).not.toContain('blank');
    expect(acceptedAnswers(make('zorb‑', 'a', 'other'))).toContain('zorbe');
    const stem = make('zorb‑', 'a', 'other');
    expect(gradeWritten('zorb‑', stem, [stem])).toMatchObject({ correct: true });
  });
});

describe('苦手', () => {
  const word = make('der Blumpf', 'もの');

  it('間違えると苦手になる', () => expect(applyAnswer(word, false, 'choice')).toMatchObject({ weak: true, streak: 0 }));

  it('8択と自己採点は、2回続けて正解で外れる。間違えると数え直す', () => {
    let current = applyAnswer(word, false, 'choice');
    current = applyAnswer(current, true, 'choice');
    expect(current.weak).toBe(true);
    current = applyAnswer(current, false, 'self');
    current = applyAnswer(current, true, 'self');
    expect(current.weak).toBe(true);
    current = applyAnswer(current, true, 'choice');
    expect(current).toEqual(word);
  });

  it('記述式では自動で外さない', () => {
    let current = setWeak(word, true);
    current = applyAnswer(current, true, 'written');
    current = applyAnswer(current, true, 'written');
    expect(current.weak).toBe(true);
    expect(setWeak(current, false)).toEqual(word);
  });

  it('苦手でない単語は、正解しても変わらない', () => expect(applyAnswer(word, true, 'choice')).toBe(word));

  it('続けて正解した回数もバックアップに残る', () => {
    const text = JSON.stringify(makeBackup([{ ...word, weak: true, streak: 1 }], DEFAULT_PREFS, '2026-04-01T00:00:00.000Z'));
    const parsed = parseBackup(text);
    expect(parsed.ok && parsed.backup.words[0]).toMatchObject({ weak: true, streak: 1 });
  });
});

describe('出典をまとめて選ぶ', () => {
  const words = [
    make('a', 'あ', 'noun', { sources: ['98/8'] }),
    make('b', 'い', 'noun', { sources: ['98/8 選択肢3', '98/9'] }),
    make('c', 'う', 'noun', { sources: ['198/1'] }),
    make('d', 'え', 'noun', { sources: ['メモ'] }),
  ];

  it('「/」の前の数字ごとに語数を数える', () => {
    expect(sourceGroups(words)).toEqual([
      { group: '98', count: 2 },
      { group: '198', count: 1 },
    ]);
  });

  it('まとめて絞り込む。1つずつも選べる', () => {
    const find = (source: string) => filterWords(words, { ...emptyFilter(), source }).map((w) => w.fields.headword);
    expect(find(groupValue('98'))).toEqual(['a', 'b']);
    expect(find('98/8')).toEqual(['a']);
  });
});
