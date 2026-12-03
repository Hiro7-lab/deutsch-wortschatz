// 単語一覧の絞り込み・検索・並び順
import type { Category, Word } from './model';

export type WordFilter = {
  category: Category | 'all';
  /** 空文字は「すべて」 */
  source: string;
  /** 追加日（localDate の形）。空文字は「すべて」 */
  date: string;
  weakOnly: boolean;
  query: string;
};

export const emptyFilter = (): WordFilter => ({ category: 'all', source: '', date: '', weakOnly: false, query: '' });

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
    if (filter.category !== 'all' && word.category !== filter.category) continue;
    if (filter.source !== '' && !word.sources.includes(filter.source)) continue;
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

export const allDates = (words: readonly Word[]) =>
  [...new Set(words.map((w) => localDate(w.addedAt)))].sort().reverse();
