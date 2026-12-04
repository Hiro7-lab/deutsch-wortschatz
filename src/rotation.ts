// 同じ単語ばかり出ないようにするための、出題の記録（この端末内だけ。バックアップには入れない）
import { shuffle, type Random } from './shuffle';

export type History = {
  /** 今の一巡で出題したもの */
  seen: Set<string>;
  /** 直前のテストで出題したもの */
  last: Set<string>;
  /** 前の一巡の残りとして出すもの。出しても、新しい一巡の分には数えない */
  carry: Set<string>;
};

export const emptyHistory = (): History => ({ seen: new Set(), last: new Set(), carry: new Set() });

/**
 * items を出す順に並べる。今の一巡でまだ出ていないもの → 直前のテストで出ていないもの → 直前に出たもの。
 * 同じ順位の中は毎回ばらばら。need 件がまだ出ていないものだけで足りないときは、items の一巡を始め直す
 */
export function rotate<T>(items: readonly T[], need: number, key: (item: T) => string, history: History, random: Random = Math.random): T[] {
  const rank = (item: T) => (history.last.has(key(item)) ? 2 : history.seen.has(key(item)) ? 1 : 0);
  const ordered = shuffle(items, random).sort((a, b) => rank(a) - rank(b));
  const fresh = items.filter((item) => rank(item) === 0).map(key);
  if (fresh.length < need) {
    items.forEach((item) => history.seen.delete(key(item)));
    fresh.forEach((k) => history.carry.add(k));
  }
  return ordered;
}

/** 新しいテストを始める。このあと出題したものが「直前のテスト」になる */
export const startRound = (history: History) => history.last.clear();

export function markAsked(history: History, keys: readonly string[]): void {
  for (const k of keys) {
    if (!history.carry.delete(k)) history.seen.add(k);
    history.last.add(k);
  }
}

/* ---------- 保存 ---------- */

/** 単語の意味のテストと接続問題は、別々に記録する */
export type HistoryKind = 'meaning' | 'connect';

const storageKey = (kind: HistoryKind) => `wortschatz-asked-${kind}`;

export function parseHistory(text: string | null): History {
  try {
    const value = JSON.parse(text ?? '{}') as { seen?: unknown; last?: unknown; carry?: unknown } | null;
    const set = (list: unknown) => new Set(Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : []);
    return { seen: set(value?.seen), last: set(value?.last), carry: set(value?.carry) };
  } catch {
    return emptyHistory();
  }
}

export const formatHistory = (history: History) =>
  JSON.stringify({ seen: [...history.seen], last: [...history.last], carry: [...history.carry] });

export function loadHistory(kind: HistoryKind): History {
  try {
    return parseHistory(localStorage.getItem(storageKey(kind)));
  } catch {
    return emptyHistory();
  }
}

export function saveHistory(kind: HistoryKind, history: History): void {
  try {
    localStorage.setItem(storageKey(kind), formatHistory(history));
  } catch (error) {
    console.error(error);
  }
}
