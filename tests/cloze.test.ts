// 長文の穴埋め（指示文、返答の確認、答え合わせ、バックアップ）の自動テスト。単語と文はすべて架空のもの
import { describe, expect, it } from 'vitest';
import { makeBackup, newClozes, parseBackup } from '../src/backup';
import {
  blanksOf,
  buildPrompt,
  findWord,
  gradeBlank,
  lineText,
  makeTargets,
  parseReply,
  sentences,
  wordResults,
  type Cloze,
  type Target,
} from '../src/cloze';
import type { Category, Word } from '../src/model';
import { DEFAULT_PREFS } from '../src/prefs';

const make = (id: string, category: Category, headword: string, meaning: string, extra: Record<string, string> = {}): Word => ({
  id,
  category,
  fields: { headword, meaning, ...extra },
  sources: ['77/1'],
  addedAt: '2026-01-10T03:00:00.000Z',
  updatedAt: '2026-01-10T03:00:00.000Z',
});

const words = [
  make('a', 'noun', 'der Blümpf', '青いもの', { marker: 'マーカー印', gender: '男性', note: 'die Blümpfe' }),
  make('b', 'verb', 'abflorpen', '飛び立つ', { past: 'florpte ab, abgeflorpt', kind: '分離' }),
  make('c', 'other', 'zorbig', '丸い', { pos: '形容詞' }),
];

const target = (key: string, word: Word): Target => ({
  key,
  wordId: word.id,
  category: word.category,
  headword: word.fields.headword!,
  meaning: word.fields.meaning!,
});
const targets = [target('waaa', words[0]), target('wbbb', words[1]), target('wccc', words[2])];

const reply = (change: Record<string, unknown> = {}) =>
  JSON.stringify({
    text: 'Der {{Blümpf}} ist {{zorbig}}.\nEr {{florpt}} heute {{ab}}.',
    blanks: [
      { id: 'waaa', form: 'Blümpf' },
      { id: 'wccc', form: 'zorbig' },
      { id: 'wbbb', form: 'florpt' },
      { id: 'wbbb', form: 'ab' },
    ],
    translation: '青いものは丸い。\n今日飛び立つ。',
    ...change,
  });

const errorsOf = (text: string) => {
  const parsed = parseReply(text, targets);
  return parsed.ok ? [] : parsed.errors;
};

describe('指示文', () => {
  it('単語のIDは重ならない', () => {
    let n = 0;
    // 同じ値が続く乱数でも、別のIDになるまで作り直す
    const made = makeTargets(words, () => Math.floor(n++ / 6) / 31);
    expect(new Set(made.map((t) => t.key)).size).toBe(3);
  });

  it('選んだ単語の内容を入れ、出典とマーカーの形は入れない', () => {
    const prompt = buildPrompt('A1', targets, [...words, make('x', 'noun', 'die Geheim', '選んでいない単語')]);
    expect(prompt).toContain('CEFR A1');
    expect(prompt).toContain('ID: wbbb ／ 区分: 動詞 ／ 原形: abflorpen ／ 和訳: 飛び立つ ／ 過去形・過去分詞: florpte ab, abgeflorpt ／ 種類・分離: 分離');
    expect(prompt).toContain('die Blümpfe');
    expect(prompt).not.toContain('77/1');
    expect(prompt).not.toContain('マーカー印');
    expect(prompt).not.toContain('Geheim');
  });

  it('指示文を返答として貼ると、その旨を伝える', () => {
    expect(errorsOf(buildPrompt('A1', targets, words))[0]).toContain('指示文が貼り付けられています');
  });
});

describe('返答の確認', () => {
  it('正しい返答を問題にする。分離動詞は空欄が2つ', () => {
    const parsed = parseReply(reply(), targets);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(blanksOf(parsed.parts)).toEqual([
      { target: 'waaa', form: 'Blümpf' },
      { target: 'wccc', form: 'zorbig' },
      { target: 'wbbb', form: 'florpt' },
      { target: 'wbbb', form: 'ab' },
    ]);
    expect(parsed.parts[0]).toBe('Der ');
  });

  it('コードブロックや前後の説明、本文中のそのままの改行があっても読む', () => {
    const raw = reply().replace('\\nEr', '\nEr');
    expect(parseReply(`こちらです。\n\`\`\`json\n${raw}\n\`\`\`\nどうぞ {参考}`, targets).ok).toBe(true);
  });

  it('blanks の順番が違っても、語形で対応させる', () => {
    const data = JSON.parse(reply());
    data.blanks.reverse();
    const parsed = parseReply(JSON.stringify(data), targets);
    expect(parsed.ok && blanksOf(parsed.parts)[0]).toEqual({ target: 'waaa', form: 'Blümpf' });
  });

  it('単語IDが存在しない', () => {
    expect(errorsOf(reply().replace('"waaa"', '"wzzz"')).join()).toContain('今回の単語にないIDがあります（wzzz）');
  });

  it('語形が本文にない', () => {
    expect(errorsOf(reply().replace('"form":"florpt"', '"form":"florpte"')).join()).toContain('語形が一致しません');
  });

  it('空欄の数が一致しない', () => {
    expect(errorsOf(reply({ text: 'Der {{Blümpf}} ist {{zorbig}}. Er {{florpt}} heute ab.' })).join()).toContain(
      '本文の {{ }} は3か所、blanks は4件',
    );
  });

  it('使われていない単語、崩れた形、欠けた項目', () => {
    expect(errorsOf(reply({ text: 'Der {{Blümpf}}.', blanks: [{ id: 'waaa', form: 'Blümpf' }] })).join()).toContain('wbbb abflorpen');
    expect(errorsOf(reply({ text: 'Der {{Blümpf ist.' }))[0]).toContain('形が崩れています');
    expect(errorsOf(reply({ translation: '' }))[0]).toContain('translation');
    expect(errorsOf(reply({ blanks: 'なし' }))[0]).toContain('blanks');
    expect(errorsOf('すみません、できません。')[0]).toContain('JSON');
    expect(errorsOf('  ')[0]).toContain('空');
  });
});

describe('本文を1文ずつに分ける', () => {
  const split = (parts: Parameters<typeof sentences>[0]) => sentences(parts).map(lineText);

  it('改行と文の終わりで分ける。空欄は残る', () => {
    const parts = ['Er kommt. ', { target: 'w', form: 'Heute' }, ' nicht!\nDann „', { target: 'w', form: 'ja' }, '“.'];
    expect(split(parts)).toEqual(['Er kommt.', 'Heute nicht!', 'Dann „ja“.']);
    expect(sentences(parts).flat().filter((p) => typeof p !== 'string')).toHaveLength(2);
  });

  it('省略の点や序数では分けない', () => {
    expect(split(['Ich mag z. B. Tee am 3. Mai. Gut.'])).toEqual(['Ich mag z. B. Tee am 3. Mai.', 'Gut.']);
  });

  it('空欄の直後で文が終わる', () => {
    expect(split(['Er florpt ', { target: 'w', form: 'ab' }, '. Gut.'])).toEqual(['Er florpt ab.', 'Gut.']);
  });
});

describe('答え合わせ', () => {
  const blank = { target: 'waaa', form: 'Blümpf' };

  it('選ぶ方式は、その単語を選べば正解', () => {
    expect(gradeBlank('select', 'waaa', blank, targets).correct).toBe(true);
    expect(gradeBlank('select', 'wbbb', blank, targets).correct).toBe(false);
    expect(gradeBlank('select', '', blank, targets).correct).toBe(false);
  });

  it('入力方式は、本文の語形と合えば正解。大文字小文字の違いは注意、ウムラウトの違いは不正解', () => {
    expect(gradeBlank('type', ' Blümpf ', blank, targets)).toEqual({ correct: true, note: '' });
    expect(gradeBlank('type', 'blümpf', blank, targets)).toMatchObject({ correct: true });
    expect(gradeBlank('type', 'Blumpf', blank, targets)).toMatchObject({ correct: false, note: 'ウムラウト（ä ö ü）や ß が違います。' });
    expect(gradeBlank('type', 'der Blümpf', blank, targets).correct).toBe(false);
  });

  it('空欄が2つの単語は、両方合って正解', () => {
    const parsed = parseReply(reply(), targets);
    if (!parsed.ok) throw new Error('parse');
    const blanks = blanksOf(parsed.parts);
    const results = wordResults(blanks, [true, true, true, false].map((correct) => ({ correct, note: '' })), targets);
    expect(results.map((r) => [r.target.key, r.correct])).toEqual([
      ['waaa', true],
      ['wccc', true],
      ['wbbb', false],
    ]);
  });

  it('IDが変わっていても、区分と原形で単語を探す', () => {
    const moved = { ...words[1], id: 'other-id' };
    expect(findWord(targets[1], [words[0], moved])).toBe(moved);
    expect(findWord(targets[1], [words[0]])).toBeUndefined();
  });
});

describe('バックアップ', () => {
  const parsed = parseReply(reply(), targets);
  if (!parsed.ok) throw new Error('parse');
  const cloze: Cloze = {
    id: 'c1',
    createdAt: '2026-04-01T00:00:00.000Z',
    level: 'A2',
    targets,
    parts: parsed.parts,
    translation: parsed.translation,
    result: { at: '2026-04-02T00:00:00.000Z', correct: 3, total: 4 },
  };

  it('長文の問題も書き出して読み込める', () => {
    const read = parseBackup(JSON.stringify(makeBackup(words, DEFAULT_PREFS, '2026-04-03T00:00:00.000Z', [cloze])));
    expect(read.ok && read.backup.clozes).toEqual([cloze]);
    if (!read.ok) return;
    expect(newClozes([], read.backup)).toHaveLength(1);
    expect(newClozes([cloze], read.backup)).toHaveLength(0);
  });

  it('長文の欄がない古いファイルも読める。壊れた問題は読み込まない', () => {
    const { clozes: _clozes, ...old } = makeBackup(words, DEFAULT_PREFS, '2026-04-03T00:00:00.000Z');
    const read = parseBackup(JSON.stringify(old));
    expect(read.ok && read.backup.clozes).toEqual([]);
    const broken = { ...old, clozes: [{ ...cloze, parts: [{ target: 'nothing', form: 'x' }] }] };
    expect(parseBackup(JSON.stringify(broken)).ok).toBe(false);
  });
});
