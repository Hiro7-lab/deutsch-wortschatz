// 出題が偏らないことの自動テスト。単語はすべて架空のもの
import { describe, expect, it } from 'vitest';
import { connectQuestions, pickConnect, questionKey } from '../src/connect';
import type { Category, Word } from '../src/model';
import { pickQuestions } from '../src/quiz';
import { emptyHistory, formatHistory, markAsked, parseHistory, startRound, type History } from '../src/rotation';

const make = (category: Category, headword: string, note = '', weak = false): Word => ({
  id: headword,
  category,
  fields: { headword, meaning: `${headword}の意味`, note },
  sources: [],
  addedAt: '2026-01-10T03:00:00.000Z',
  updatedAt: '2026-01-10T03:00:00.000Z',
  ...(weak ? { weak: true } : {}),
});

const words = (count: number) => Array.from({ length: count }, (_, i) => make('other', `zorb${i}`));

/** アプリと同じ順で、1回のテストを行う */
function play(pool: Word[], count: number, history: History): string[] {
  const picked = pickQuestions(pool, count, history);
  startRound(history);
  for (const word of picked) markAsked(history, [word.id]);
  return picked.map((w) => w.id);
}

describe('単語テストの出題', () => {
  it('まだ出ていない単語から出し、直前のテストの単語は出さない', () => {
    for (let trial = 0; trial < 50; trial++) {
      const pool = words(25);
      const history = emptyHistory();
      const counts = new Map<string, number>();
      let previous: string[] = [];
      for (let test = 0; test < 10; test++) {
        const now = play(pool, 10, history);
        expect(new Set(now).size).toBe(10);
        expect(now.filter((id) => previous.includes(id))).toEqual([]);
        now.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
        previous = now;
      }
      // 100問を25語で分けるので、どの単語もちょうど4回
      expect(counts.size).toBe(25);
      expect(new Set(counts.values())).toEqual(new Set([4]));
    }
  });

  it('単語が少なくて重なるときも、出ていなかった単語は必ず出す', () => {
    const pool = words(15);
    const history = emptyHistory();
    const first = play(pool, 10, history);
    const second = play(pool, 10, history);
    const rest = pool.map((w) => w.id).filter((id) => !first.includes(id));
    expect(rest.every((id) => second.includes(id))).toBe(true);
  });

  it('苦手の単語は毎回出す。苦手が出題数より多ければ、苦手の中で順に出す', () => {
    const weak = [make('other', 'a', '', true), make('other', 'b', '', true)];
    const history = emptyHistory();
    for (let test = 0; test < 5; test++) expect(play([...words(20), ...weak], 5, history)).toEqual(expect.arrayContaining(['a', 'b']));

    const many = words(20).map((w) => ({ ...w, weak: true }));
    const other = emptyHistory();
    const first = play(many, 10, other);
    const second = play(many, 10, other);
    expect(new Set([...first, ...second]).size).toBe(20);
  });

  it('記録は保存した形から戻せる。壊れていれば空にする', () => {
    const history = emptyHistory();
    markAsked(history, ['a', 'b']);
    expect(parseHistory(formatHistory(history))).toEqual(history);
    expect(parseHistory('こわれた')).toEqual(emptyHistory());
    expect(parseHistory(null)).toEqual(emptyHistory());
    expect(parseHistory('null')).toEqual(emptyHistory());
  });
});

describe('接続問題の出題', () => {
  const verbs = Array.from({ length: 12 }, (_, i) => make('verb', `florp${i}en`, 'あり\nauf + 物（4格）'));
  const questions = connectQuestions(verbs);

  function playConnect(count: number, history: History) {
    const picked = pickConnect(questions, count, history);
    startRound(history);
    for (const q of picked) markAsked(history, [q.word.id, questionKey(q)]);
    return picked;
  }

  it('1回のテストで同じ単語を重ねず、前回の単語は後に回す', () => {
    for (let trial = 0; trial < 50; trial++) {
      const history = emptyHistory();
      const first = playConnect(6, history);
      const second = playConnect(6, history);
      const ids = [...first, ...second].map((q) => q.word.id);
      expect(new Set(ids).size).toBe(12);
    }
  });

  it('同じ単語がまた出るときは、まだ出ていない種類の問題にする', () => {
    for (let trial = 0; trial < 50; trial++) {
      const history = emptyHistory();
      const asked = [1, 2, 3, 4].flatMap(() => playConnect(6, history)).map(questionKey);
      expect(questions).toHaveLength(24);
      expect(new Set(asked).size).toBe(24);
    }
  });

  it('問題数が単語より多ければ、全部の単語を1問ずつ出してから2問目を出す', () => {
    const picked = pickConnect(questions, 20);
    expect(picked).toHaveLength(20);
    expect(new Set(picked.slice(0, 12).map((q) => q.word.id)).size).toBe(12);
    expect(new Set(picked.map(questionKey)).size).toBe(20);
    expect(pickConnect(questions, 0)).toHaveLength(24);
  });
});
