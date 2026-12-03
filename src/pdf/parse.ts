// PDFから取り出した「文字と座標」を、単語帳の項目に組み立てる（PDF.jsには依存しない）
import { CATEGORIES, CATEGORY_LABEL, COLUMNS, type Category, type Column, type Entry } from '../model';
import { buildVocabulary, joinCell, joinSources, type CellLine } from './join';

/** x, y はPDFの座標（原点は左下、yは文字の基準線） */
export type TextItem = { str: string; x: number; y: number; width: number; size: number };
export type PageText = { page: number; width: number; items: TextItem[] };
export type CharWidth = (ch: string, size: number) => number;

export type DraftEntry = Entry & { page: number; warnings: string[] };

export type CategorySummary = { category: Category; found: number; expected: number | null };

export type ParseResult =
  | { ok: false; reason: string }
  | { ok: true; entries: DraftEntry[]; summary: CategorySummary[]; warnings: string[] };

const LINE_TOLERANCE = 3;
const ITEM_GAP = 20;
const PAGE_NUMBER_MAX_Y = 40;
const DEFAULT_PADDING = 6;

type Line = { y: number; items: TextItem[] };
type Header = { category: Category; y: number; columns: (Column & { x: number })[] };
type RawEntry = { category: Category; page: number; header: Header; cells: CellLine[][]; pageWidth: number; padding: number };

/**
 * PDFのフォントによっては、見た目が同じでコードが違う漢字（互換漢字・部首文字）が出てくる。
 * 検索や照合ができるように標準の文字にそろえる。全角記号は変えない。
 */
export function normalizeText(text: string): string {
  return text.normalize('NFC').replace(/[⼀-⿟]/g, (c) => c.normalize('NFKC'));
}

function toLines(items: readonly TextItem[]): Line[] {
  const lines: Line[] = [];
  for (const raw of items) {
    if (raw.str.trim() === '') continue;
    const item = { ...raw, str: normalizeText(raw.str) };
    let line = lines.find((l) => Math.abs(l.y - item.y) < LINE_TOLERANCE);
    if (!line) lines.push((line = { y: item.y, items: [] }));
    line.items.push(item);
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => b.y - a.y);
}

const squeeze = (s: string) => s.replace(/\s/g, '');

/** 1行が、ある区分の列名の並びと一致すれば、各列の左端x座標を返す */
function matchHeader(line: Line): Header | null {
  for (const category of CATEGORIES) {
    const columns: Header['columns'] = [];
    let index = 0;
    for (const column of COLUMNS[category]) {
      const name = squeeze(column.name);
      const first = line.items[index];
      let text = '';
      while (index < line.items.length && text.length < name.length) text += squeeze(line.items[index++].str);
      if (!first || text !== name) break;
      columns.push({ ...column, x: first.x });
    }
    if (columns.length === COLUMNS[category].length && index === line.items.length) {
      return { category, y: line.y, columns };
    }
  }
  return null;
}

const lineText = (line: Line) => line.items.map((i) => i.str).join(' ');

function isPageNumber(line: Line): boolean {
  return line.y < PAGE_NUMBER_MAX_Y && /^\s*\d+\s*$/.test(lineText(line));
}

/** 列の中の1行分（同じ行に文字のかたまりが複数あればつなぐ） */
function toCellLine(items: TextItem[], charWidth: CharWidth): CellLine {
  let text = '';
  let end = items[0].x;
  for (const item of items) {
    if (text !== '' && item.x - end > charWidth(' ', item.size) * 0.5) text += ' ';
    text += item.str.trim();
    end = item.x + item.width;
  }
  return { text, x: items[0].x, width: end - items[0].x, size: items[0].size };
}

function splitIntoEntries(page: PageText, header: Header, body: Line[], padding: number, charWidth: CharWidth) {
  const groups: Line[][] = [];
  let prevY = Infinity;
  for (const line of body) {
    if (groups.length === 0 || prevY - line.y > ITEM_GAP) groups.push([]);
    groups[groups.length - 1].push(line);
    prevY = line.y;
  }
  return groups.map((lines): RawEntry => {
    const cells: CellLine[][] = header.columns.map(() => []);
    for (const line of lines) {
      const byColumn: TextItem[][] = header.columns.map(() => []);
      for (const item of line.items) {
        let column = 0;
        header.columns.forEach((c, i) => {
          if (item.x >= c.x - 1.5) column = i;
        });
        byColumn[column].push(item);
      }
      byColumn.forEach((items, i) => {
        if (items.length > 0) cells[i].push(toCellLine(items, charWidth));
      });
    }
    return { category: header.category, page: page.page, header, cells, pageWidth: page.width, padding };
  });
}

function contentWidth(raw: RawEntry, index: number, tableLeft: number): number {
  const { columns } = raw.header;
  const right = index + 1 < columns.length ? columns[index + 1].x : raw.pageWidth - tableLeft;
  return right - columns[index].x - raw.padding * (index + 1 < columns.length ? 2 : 1);
}

function buildEntry(raw: RawEntry, vocabulary: Set<string>, charWidth: CharWidth): DraftEntry {
  const entry: DraftEntry = { category: raw.category, fields: {}, sources: [], page: raw.page, warnings: [] };
  const tableLeft = raw.header.columns[0].x - raw.padding;
  raw.header.columns.forEach((column, i) => {
    if (column.key === 'source') {
      entry.sources = joinSources(raw.cells[i]);
      return;
    }
    const result = joinCell(raw.cells[i], {
      key: column.key,
      columnX: column.x,
      contentWidth: contentWidth(raw, i, tableLeft),
      charWidth,
      vocabulary,
    });
    entry.fields[column.key] = result.text;
    for (const note of result.uncertain) entry.warnings.push(`${column.name}：${note}`);
  });
  entry.warnings.push(...checkEntry(entry));
  return entry;
}

/** 必須の列の抜けなどを調べる。規則動詞の現在形のように、空欄が正しい列は調べない */
export function checkEntry(entry: Entry): string[] {
  const warnings: string[] = [];
  const name = (key: string) => COLUMNS[entry.category].find((c) => c.key === key)!.name;
  if (entry.sources.length === 0) warnings.push('出典が空欄です');
  if (!entry.fields.headword?.trim()) warnings.push(`${name('headword')}が空欄です`);
  if (!entry.fields.meaning?.trim()) warnings.push('和訳が空欄です');
  if (entry.category === 'noun' && !entry.fields.gender?.trim()) warnings.push('性が空欄です');
  return warnings;
}

export function parsePages(pages: readonly PageText[], charWidth: CharWidth): ParseResult {
  if (pages.every((p) => p.items.every((i) => i.str.trim() === ''))) {
    return { ok: false, reason: '文字情報がないPDFです（画像だけのPDFは読み取れません）。' };
  }

  const raws: RawEntry[] = [];
  const expected = new Map<Category, Set<number>>();
  const warnings: string[] = [];
  const skipped: number[] = [];

  for (const page of pages) {
    const lines = toLines(page.items);
    const headerIndex = lines.findIndex((l) => matchHeader(l) !== null);
    if (headerIndex < 0) {
      const similar = lines.find((l) => squeeze(l.items[0].str).startsWith('出典'));
      if (similar) {
        return { ok: false, reason: `${page.page}ページの見出し行の列名が一致しません：「${lineText(similar)}」` };
      }
      if (lines.length > 0) skipped.push(page.page);
      continue;
    }
    const header = matchHeader(lines[headerIndex])!;
    const above = lines.slice(0, headerIndex);
    const count = above.map((l) => lineText(l).match(/(\d+)\s*項目/)).find((m) => m);
    if (count) {
      if (!expected.has(header.category)) expected.set(header.category, new Set());
      expected.get(header.category)!.add(Number(count[1]));
    }
    const titleLeft = Math.min(...above.map((l) => l.items[0].x));
    const gap = header.columns[0].x - titleLeft;
    const padding = gap > 0 && gap < 20 ? gap : DEFAULT_PADDING;
    const body = lines.slice(headerIndex + 1).filter((l) => !isPageNumber(l));
    raws.push(...splitIntoEntries(page, header, body, padding, charWidth));
  }

  if (raws.length === 0) {
    return { ok: false, reason: '単語帳の見出し行（出典、マーカーの形、…）が見つかりません。列名が一致するPDFを選んでください。' };
  }
  if (skipped.length > 0) warnings.push(`見出し行がないため読み飛ばしたページ：${skipped.join('、')}`);

  const vocabulary = buildVocabulary(raws.flatMap((r) => r.cells));
  const entries = raws.map((r) => buildEntry(r, vocabulary, charWidth));

  const summary: CategorySummary[] = [];
  for (const category of CATEGORIES) {
    const found = entries.filter((e) => e.category === category).length;
    const counts = [...(expected.get(category) ?? [])];
    if (counts.length > 1) {
      warnings.push(`${CATEGORY_LABEL[category]}の見出しの項目数がページによって違います：${counts.join('、')}`);
    }
    if (found > 0 || counts.length > 0) summary.push({ category, found, expected: counts[0] ?? null });
  }
  return { ok: true, entries, summary, warnings };
}
