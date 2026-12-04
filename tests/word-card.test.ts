// 単語1件の画面に並べる欄の自動テスト。単語はすべて架空のもの
import { describe, expect, it } from 'vitest';
import type { Category, Fields, Word } from '../src/model';
import { cardSections, cardTitle, splitNounNote } from '../src/word-card';

const make = (category: Category, fields: Fields): Word => ({
  id: 'w',
  category,
  fields,
  sources: ['1/1', '2/3'],
  addedAt: '2026-01-10T03:00:00.000Z',
  updatedAt: '2026-01-10T03:00:00.000Z',
});

const labels = (word: Word) => cardSections(word).map((s) => s.label);
const lines = (word: Word, label: string) => cardSections(word).find((s) => s.label === label)?.lines;

describe('名詞のカード', () => {
  const word = make('noun', {
    marker: 'Zorbeln',
    headword: 'die Zorbel',
    gender: '女性',
    meaning: '丸いもの',
    note: 'die Zorbeln／Keine Zorbel! なくて平気！',
  });

  it('画像の順に欄を並べ、マーカーの形は出さない', () => {
    expect(labels(word)).toEqual(['性／複数形', '和訳', '補足', '例文・語句', '出典／追加日']);
    expect(JSON.stringify(cardSections(word))).not.toContain('"Zorbeln"');
  });

  it('見出し語から冠詞を外し、性の欄に複数形と一緒に出す', () => {
    expect(cardTitle(word)).toBe('Zorbel');
    expect(lines(word, '性／複数形')).toEqual([{ text: 'die・die Zorbeln', speech: 'die Zorbeln', german: true }]);
    expect(lines(word, '補足')).toEqual([{ text: 'Keine Zorbel! なくて平気！' }]);
    expect(lines(word, '例文・語句')).toEqual([{ text: 'Keine Zorbel!', speech: 'Keine Zorbel!', german: true }]);
  });

  it('見出し語に冠詞がなければ、性から決める。空の欄は出さない', () => {
    const bare = make('noun', { headword: 'Blumpf', gender: '男性', meaning: 'もの', note: 'die Blümpfe' });
    expect(lines(bare, '性／複数形')?.[0].text).toBe('der・die Blümpfe');
    expect(labels(bare)).toEqual(['性／複数形', '和訳', '出典／追加日']);
  });

  it('複数形が先頭にない補足は、そのまま残す', () => {
    const noPlural = make('noun', { headword: 'das Quarz', meaning: '石', note: 'ohne Quarz は「石なしで」' });
    expect(splitNounNote(noPlural)).toEqual({ plural: '', rest: 'ohne Quarz は「石なしで」' });
    expect(lines(noPlural, '性／複数形')).toEqual([{ text: 'das', german: true }]);
  });

  it('複数形のすぐ後ろに続きがある補足は、削らずに残す', () => {
    const more = make('noun', { headword: 'der Blumpf', meaning: 'もの', note: 'die Blümpfe（まれ）' });
    expect(splitNounNote(more)).toEqual({ plural: 'die Blümpfe', rest: 'die Blümpfe（まれ）' });
  });
});

describe('動詞とその他のカード', () => {
  it('動詞は画像の順に並べ、語句があれば例文の欄も出す', () => {
    const word = make('verb', {
      headword: 'florpen',
      meaning: '跳ねる',
      past: 'florpte\ngeflorpt',
      kind: '規則\n非分離',
      present: 'ich florpe\ndu florpst',
      note: '通常なし\num 7 florpen は「7時に跳ねる」',
    });
    expect(labels(word)).toEqual(['過去形／過去分詞', '和訳', '規則・分離', '現在形', '再帰・格・前置詞・補足', '例文・語句', '出典／追加日']);
    expect(lines(word, '過去形／過去分詞')).toEqual([{ text: 'florpte・geflorpt', speech: 'florpte, geflorpt', german: true }]);
    expect(lines(word, '規則・分離')?.[0].text).toBe('規則・非分離');
    expect(lines(word, '現在形')?.[0].text).toBe('ich florpe\ndu florpst');
    expect(lines(word, '出典／追加日')?.[0].text).toMatch(/^1\/1, 2\/3 ／ 2026\/01\/10$/);
  });

  it('その他の欄', () => {
    const word = make('other', { headword: 'zorb', pos: '形容詞', meaning: '青い', note: '' });
    expect(cardTitle(word)).toBe('zorb');
    expect(labels(word)).toEqual(['品詞・支配格', '和訳', '出典／追加日']);
  });
});
