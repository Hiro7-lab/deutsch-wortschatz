// 単語一覧の絞り込み・検索・並び順
import type { Category, Word } from './model';

export type WordFilter = {
  /** 選んだ区分。空なら「すべて」 */
  categories: Category[];
  /** 空文字は「すべて」。groupValue の形なら「/」の前の数字でまとめて選ぶ */
  source: string;
  /** 追加日（localDate の形）。空文字は「すべて」 */
  date: string;
  weakOnly: boolean;
  query: string;
};

export const emptyFilter = (): WordFilter => ({ categories: [], source: '', date: '', weakOnly: false, query: '' });

/** 大文字小文字、ウムラウト（ä→a）、ß→ss、ハイフンの種類の違いを無視して比べる形にする */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[‐‑]/g, '-');
}

/** 端末の時刻での日付（例：2026/12/03） */
export function localDate(iso: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${two(d.getMonth() + 1)}/${two(d.getDate())}`;
}

/** 並べ替えには、冠詞や sich を除いた形を使う */
const sortKey = (word: Word) => (word.fields.headword ?? '').replace(/^(der|die|das|sich)\s+/i, '');

const collator = new Intl.Collator('de', { numeric: true });

export function filterWords(words: readonly Word[], filter: WordFilter): Word[] {
  const query = fold(filter.query.trim());
  const found: { word: Word; rank: number }[] = [];
  for (const word of words) {
    if (filter.categories.length > 0 && !filter.categories.includes(word.category)) continue;
    if (filter.source !== '' && !word.sources.some((s) => matchesSource(s, filter.source))) continue;
    if (filter.date !== '' && localDate(word.addedAt) !== filter.date) continue;
    if (filter.weakOnly && !word.weak) continue;
    let rank = 0;
    if (query !== '') {
      // 見出し語で見つかったもの → 和訳 → そのほかの欄、の順に出す
      if (fold(word.fields.headword ?? '').includes(query)) rank = 0;
      else if (fold(word.fields.meaning ?? '').includes(query)) rank = 1;
      else if (fold([...Object.values(word.fields), ...word.sources].join('\n')).includes(query)) rank = 2;
      else continue;
    }
    found.push({ word, rank });
  }
  found.sort((a, b) => a.rank - b.rank || collator.compare(sortKey(a.word), sortKey(b.word)));
  return found.map((f) => f.word);
}

export const allSources = (words: readonly Word[]) =>
  [...new Set(words.flatMap((w) => w.sources))].sort(collator.compare);

const GROUP = 'group:';

/** 出典の「/」の前の数字（「98/8 選択肢3」なら 98）。その形でなければ空文字 */
export const sourceGroup = (source: string) => source.match(/^\s*(\d+)\s*\//)?.[1] ?? '';

export const groupValue = (group: string) => GROUP + group;

const matchesSource = (source: string, selected: string) =>
  selected.startsWith(GROUP) ? sourceGroup(source) === selected.slice(GROUP.length) : source === selected;

/** まとめて選べる出典と、それぞれの語数 */
export function sourceGroups(words: readonly Word[]): { group: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const word of words) {
    for (const group of new Set(word.sources.map(sourceGroup))) {
      if (group !== '') counts.set(group, (counts.get(group) ?? 0) + 1);
    }
  }
  return [...counts].map(([group, count]) => ({ group, count })).sort((a, b) => collator.compare(a.group, b.group));
}

export const allDates = (words: readonly Word[]) =>
  [...new Set(words.map((w) => localDate(w.addedAt)))].sort().reverse();
