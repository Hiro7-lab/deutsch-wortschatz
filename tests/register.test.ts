// 登録（重複の扱い）の自動テスト。単語はすべて架空のもの
import { describe, expect, it } from 'vitest';
import type { Entry, Word } from '../src/model';
import { applyPlan, planRegistration } from '../src/register';

const entry = (headword: string, meaning: string, sources: string[], category: Entry['category'] = 'noun'): Entry => ({
  category,
  fields: { headword, meaning },
  sources,
});
const word = (e: Entry): Word => ({ ...e, id: 'old', addedAt: '2026-01-01', updatedAt: '2026-01-01' });
let n = 0;
const run = (existing: Word[], drafts: Entry[], choices: boolean[] = []) =>
  applyPlan(planRegistration(existing, drafts), choices, '2026-02-02', () => `id${n++}`);

describe('重複の扱い', () => {
  it('同じ区分と原形は1件にして出典を足す', () => {
    const result = run([], [entry('der Blumpf', 'もの', ['1/1']), entry('der Blumpf', 'もの', ['2/2'])]);
    expect(result.added).toBe(1);
    expect(result.words[0].sources).toEqual(['1/1', '2/2']);
  });

  it('区分が違えば別の項目', () => {
    expect(run([], [entry('plink', 'あ', ['1']), entry('plink', 'あ', ['1'], 'other')]).added).toBe(2);
  });

  it('登録済みと同じ内容なら、出典だけ足す。追加日は変えない', () => {
    const result = run([word(entry('der Blumpf', 'もの', ['1/1']))], [entry('der Blumpf', 'もの', ['2/2'])]);
    expect(result).toMatchObject({ added: 0, updated: 1, unchanged: 0 });
    expect(result.words[0]).toMatchObject({ id: 'old', addedAt: '2026-01-01', sources: ['1/1', '2/2'] });
  });

  it('まったく同じなら何も変えない', () => {
    const result = run([word(entry('der Blumpf', 'もの', ['1/1']))], [entry('der Blumpf', 'もの', ['1/1'])]);
    expect(result).toMatchObject({ added: 0, updated: 0, unchanged: 1, words: [] });
  });

  it('和訳が違う場合は選ばせる', () => {
    const saved = [word(entry('der Blumpf', '古い訳', ['1/1']))];
    const drafts = [entry('der Blumpf', '新しい訳', ['2/2'])];
    expect(planRegistration(saved, drafts).conflicts[0].columns).toEqual(['和訳']);
    expect(run(saved, drafts, [false]).words[0]).toMatchObject({ fields: { meaning: '古い訳' }, sources: ['1/1', '2/2'] });
    expect(run(saved, drafts, [true]).words[0]).toMatchObject({ fields: { meaning: '新しい訳' }, sources: ['1/1', '2/2'] });
  });

  it('和訳が同じなら、ほかの列が違っても選ばせず、今の内容を残して出典を足す', () => {
    const saved = [word({ category: 'noun', fields: { headword: 'der Blumpf', meaning: 'もの', marker: 'Blumpf' }, sources: ['1/1'] })];
    const drafts: Entry[] = [{ category: 'noun', fields: { headword: 'der Blumpf', meaning: 'もの', marker: 'Blumpfe' }, sources: ['2/2'] }];
    expect(planRegistration(saved, drafts).conflicts).toEqual([]);
    expect(run(saved, drafts).words[0]).toMatchObject({ fields: { marker: 'Blumpf' }, sources: ['1/1', '2/2'] });
  });

  it('元の登録内容は書き換えない', () => {
    const saved = [word(entry('der Blumpf', 'もの', ['1/1']))];
    run(saved, [entry('der Blumpf', 'もの', ['2/2'])]);
    expect(saved[0].sources).toEqual(['1/1']);
  });
});
