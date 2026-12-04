// 検索・読み上げる文の取り出し・バックアップの自動テスト。単語はすべて架空のもの
import { describe, expect, it } from 'vitest';
import { applyRestore, isBackupDue, makeBackup, parseBackup, planRestore } from '../src/backup';
import type { Word } from '../src/model';
import { DEFAULT_PREFS } from '../src/prefs';
import { emptyFilter, filterWords, localDate } from '../src/search';
import { exampleTexts, germanOnly, headwordSpeech, pastSpeech, pluralSpeech } from '../src/speech-text';

const make = (id: string, headword: string, extra: Partial<Word> = {}, meaning = 'もの'): Word => ({
  id,
  category: 'noun',
  fields: { headword, meaning },
  sources: ['1/1'],
  addedAt: '2026-01-10T03:00:00.000Z',
  updatedAt: '2026-01-10T03:00:00.000Z',
  ...extra,
});

describe('検索と絞り込み', () => {
  const words = [
    make('a', 'der Blümpf', {}, '青いもの'),
    make('b', 'die Zorbel', { sources: ['2/2'], weak: true }, '丸いもの'),
    make('c', 'florpen', { category: 'verb', addedAt: '2026-03-05T03:00:00.000Z' }, 'ぐるぐるする'),
  ];
  const find = (change: object) => filterWords(words, { ...emptyFilter(), ...change }).map((w) => w.id);

  it('冠詞を除いた順に並べる', () => expect(find({})).toEqual(['a', 'c', 'b']));
  it('ドイツ語はウムラウトや大文字小文字を気にせず探せる', () => expect(find({ query: 'blumpf' })).toEqual(['a']));
  it('日本語で探せる。濁点は区別する', () => {
    expect(find({ query: 'ぐるぐる' })).toEqual(['c']);
    expect(find({ query: 'くるくる' })).toEqual([]);
  });
  it('区分、出典、追加日、苦手で絞り込める', () => {
    expect(find({ categories: ['verb'] })).toEqual(['c']);
    expect(find({ source: '2/2' })).toEqual(['b']);
    expect(find({ date: localDate('2026-03-05T03:00:00.000Z') })).toEqual(['c']);
    expect(find({ weakOnly: true })).toEqual(['b']);
  });
});

describe('読み上げる文', () => {
  it('日本語の補足や記号は読まない', () => {
    expect(germanOnly('florpen / sich florpen')).toBe('florpen, sich florpen');
    expect(germanOnly('blank‑')).toBe('blank');
  });

  it('名詞は冠詞を付ける', () => {
    expect(headwordSpeech(make('a', 'der Blumpf'))).toBe('der Blumpf');
    expect(headwordSpeech(make('a', 'Blumpf', { fields: { headword: 'Blumpf', gender: '女性' } }))).toBe('die Blumpf');
  });

  it('複数形は先頭の「die ○○」だけ。例文と分ける', () => {
    const word = make('a', 'die Zorbel', {
      fields: { headword: 'die Zorbel', note: 'die Zorbeln／Keine Zorbel! なくて平気！' },
    });
    expect(pluralSpeech(word)).toBe('die Zorbeln');
    expect(exampleTexts(word)).toEqual(['Keine Zorbel!']);
  });

  it('過去形・過去分詞を区切って読む', () => {
    const word = make('a', 'florpen', { category: 'verb', fields: { past: 'florpte\ngeflorpt' } });
    expect(pastSpeech(word)).toBe('florpte, geflorpt');
  });

  it('補足の中の2語以上のドイツ語を例文にする', () => {
    const word = make('a', 'florpen', {
      category: 'verb',
      fields: { note: '通常なし\nsich（4格）＋ mit ＋ 人（3格）\num 7 florpen は「7時に」\nzu + 3格（例：Wir florpen heute.）' },
    });
    expect(exampleTexts(word)).toEqual(['um 7 florpen', 'Wir florpen heute.']);
  });
});

describe('バックアップ', () => {
  const now = '2026-04-01T00:00:00.000Z';
  const words = [make('a', 'der Blumpf', { weak: true })];
  const text = JSON.stringify(makeBackup(words, { ...DEFAULT_PREFS, rate: 1.2 }, now));
  const parsed = parseBackup(text);
  if (!parsed.ok) throw new Error(parsed.reason);
  const { backup } = parsed;
  const restore = (existing: Word[], choices: boolean[] = []) =>
    applyRestore(existing, backup, planRestore(existing, backup), choices, now, () => 'new');

  it('決めた項目だけを書き出す（APIキーなどは入らない）', () => {
    const dirty = [{ ...words[0], apiKey: 'secret' } as Word];
    const output = JSON.stringify(makeBackup(dirty, { ...DEFAULT_PREFS, apiKey: 'secret' } as never, now));
    expect(output).not.toContain('secret');
  });

  it('空の端末に戻すと、そのままの内容になる', () => {
    expect(restore([])).toMatchObject({ added: 1, words });
    expect(backup.settings.rate).toBe(1.2);
  });

  it('自動で読み上げる設定も書き出して戻せる（古いファイルにはなくてよい）', () => {
    expect(backup.settings.autoSpeak).toBe(true);
    const off = parseBackup(JSON.stringify(makeBackup(words, { ...DEFAULT_PREFS, autoSpeak: false }, now)));
    expect(off.ok && off.backup.settings.autoSpeak).toBe(false);
    const old = parseBackup(text.replace('"autoSpeak":true,', ''));
    expect(old.ok && 'autoSpeak' in old.backup.settings).toBe(false);
  });

  it('今ある単語は消さず、苦手の記録と出典をまとめる', () => {
    const existing = [make('x', 'der Blumpf', { sources: ['9/9'] })];
    const result = restore(existing);
    expect(result).toMatchObject({ added: 0, updated: 1 });
    expect(result.words[0]).toMatchObject({ id: 'x', weak: true, sources: ['9/9', '1/1'] });
  });

  it('同じ内容なら苦手の記録だけを戻す', () => {
    const result = restore([make('x', 'der Blumpf')]);
    expect(result).toMatchObject({ updated: 1, unchanged: 0 });
    expect(result.words).toMatchObject([{ id: 'x', weak: true }]);
  });

  it('別のファイルや壊れたファイルは読み込まない', () => {
    expect(parseBackup('abc').ok).toBe(false);
    expect(parseBackup('{"app":"other"}').ok).toBe(false);
    expect(parseBackup(text.replace('"sources":["1/1"]', '"sources":1')).ok).toBe(false);
  });

  it('決めた日数バックアップがないと知らせる', () => {
    const day = 24 * 60 * 60 * 1000;
    const added = Date.parse(words[0].addedAt);
    expect(isBackupDue(words, DEFAULT_PREFS, added + 6 * day)).toBe(false);
    expect(isBackupDue(words, DEFAULT_PREFS, added + 7 * day)).toBe(true);
    expect(isBackupDue(words, { ...DEFAULT_PREFS, lastBackupAt: new Date(added + 5 * day).toISOString() }, added + 7 * day)).toBe(false);
    expect(isBackupDue(words, { ...DEFAULT_PREFS, backupDays: 0 }, added + 99 * day)).toBe(false);
  });
});
