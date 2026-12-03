// セル内で複数行になった文字列を結合する。
// PDFには「単語の途中で折れた」のか「空白の位置で折れた」のかが記録されていないため、
// 列の幅・文字の幅・同じPDF内に出てくる単語を手がかりに判定する。
import type { ColumnKey } from '../model';

export type CellLine = { text: string; x: number; width: number; size: number };

export type JoinContext = {
  key: ColumnKey;
  /** 列の左端x座標 */
  columnX: number;
  /** 列に文字が入る幅 */
  contentWidth: number;
  charWidth: (ch: string, size: number) => number;
  /** 同じPDF内で、折り返しに関係なく現れる単語（小文字） */
  vocabulary: ReadonlySet<string>;
};

export type JoinResult = { text: string; uncertain: string[] };

const LETTER = /[A-Za-zÀ-ÖØ-öø-ÿẞ]/;
const KANA_KANJI = /[ぁ-ゖゝ-ゟァ-ヺー-ヿ㐀-䶿一-鿿々〆]/;
const TRAILING_WORD = /[A-Za-zÀ-ÖØ-öø-ÿẞ]+$/;
const LEADING_WORD = /^[A-Za-zÀ-ÖØ-öø-ÿẞ]+/;
const SINGLE_LOWER = /^[a-zà-öø-ÿ]$/;
const FULL_WIDTH = /[　-鿿豈-﫿＀-｠]/;
/** 日本語の組版で、これ以上は切り離せない最小のまとまり（開き括弧＋1文字＋行頭に来られない記号） */
const FIRST_UNIT = /^[（「『【(]*.[）」』】)、。，．,.：；:;！？!?・‑]*/;
/** 動詞の補足欄の1行目にある再帰の有無。この後は原文で改行されている */
const REFLEXIVE_FLAG = /^(通常なし|あり|なし)(（[^（）]*）)?$/;
const FUZZ = 0.5;
const MARGIN = 2;

function textWidth(text: string, size: number, ctx: JoinContext): number {
  let sum = 0;
  for (const ch of text) sum += ctx.charWidth(ch, size);
  return sum;
}

/** 行頭が列の左端より右にあるのは、行頭に空白があった印 */
function startsWithSpace(line: CellLine, ctx: JoinContext): boolean {
  return line.x - ctx.columnX > 1.2;
}

/** 前の行に次のまとまりがまだ十分入るのに改行されている ＝ 原文の改行 */
function isHardBreak(prev: CellLine, next: CellLine, ctx: JoinContext): boolean {
  // 「A ＋ B」の「＋」の後ろは文の途中
  if (startsWithSpace(next, ctx) || /[+＋]$/.test(prev.text)) return false;
  if (FULL_WIDTH.test(prev.text.slice(-1)) && FULL_WIDTH.test(next.text.charAt(0))) {
    // 日本語同士はどの文字の間でも折り返せる
    return prev.width + textWidth(next.text.match(FIRST_UNIT)![0], next.size, ctx) <= ctx.contentWidth + FUZZ;
  }
  // それ以外は空白区切りの語ごと。ぎりぎりの場合は折り返しとみなすため、余裕を求める
  const space = ctx.charWidth(' ', prev.size);
  const [token, ...rest] = next.text.split(' ');
  const needed = prev.width + space + textWidth(token, next.size, ctx) + (rest.length > 0 ? space : 0);
  return needed <= ctx.contentWidth - MARGIN;
}

/** 原文の改行を残す列かどうかを、列ごとの書き方も使って判定する */
function keepsNewline(prev: CellLine, next: CellLine, index: number, count: number, ctx: JoinContext): boolean {
  if (ctx.key === 'note' && index === 1 && REFLEXIVE_FLAG.test(prev.text)) return true;
  switch (ctx.key) {
    case 'present':
      return /^(du|er)\s/.test(next.text) || isHardBreak(prev, next, ctx);
    case 'kind':
      return /^非?分離/.test(next.text) || isHardBreak(prev, next, ctx);
    case 'past':
      // 2行なら「過去形」と「過去分詞」
      return count === 2 || isHardBreak(prev, next, ctx);
    case 'note':
      return /^完了形は/.test(next.text) || isHardBreak(prev, next, ctx);
    default:
      return false;
  }
}

function separator(prev: CellLine, next: CellLine, ctx: JoinContext): { sep: string; note?: string } {
  if (startsWithSpace(next, ctx)) return { sep: ' ' };
  const a = prev.text.slice(-1);
  const b = next.text.charAt(0);
  const aLetter = LETTER.test(a);
  const bLetter = LETTER.test(b);

  if (aLetter && bLetter) return betweenLetters(prev, next, ctx);
  if (a === '+' || a === '＋') return { sep: ' ' };
  if ((b === '+' || b === '＋') && aLetter) return { sep: ' ' };
  // ドイツ語と日本語の間は、見本の書き方に合わせて空白を入れる
  if ((aLetter || /[‑\-?!.]/.test(a)) && KANA_KANJI.test(b)) return { sep: ' ' };
  if (KANA_KANJI.test(a) && bLetter) return { sep: ' ' };
  if ((aLetter && b === '⋯') || (a === '⋯' && bLetter)) return { sep: ' ' };
  if (/[,;:!?.]/.test(a) && (bLetter || /\d/.test(b))) return { sep: ' ' };
  if ((aLetter && /\d/.test(b)) || (/\d/.test(a) && bLetter)) return { sep: ' ' };
  return { sep: '' };
}

function betweenLetters(prev: CellLine, next: CellLine, ctx: JoinContext): { sep: string; note?: string } {
  const left = prev.text.match(TRAILING_WORD)![0];
  const right = next.text.match(LEADING_WORD)![0];
  // ドイツ語に小文字1文字の語はないので、単語の途中
  if (SINGLE_LOWER.test(left) || SINGLE_LOWER.test(right)) return { sep: '' };
  // 次の行の最初のまとまりが前の行に入るなら、単語の途中で切る必要はなかった
  if (prev.width + textWidth(next.text.match(FIRST_UNIT)![0], next.size, ctx) <= ctx.contentWidth + FUZZ) {
    return { sep: ' ' };
  }

  const joined = ctx.vocabulary.has((left + right).toLowerCase());
  const parts = ctx.vocabulary.has(left.toLowerCase()) && ctx.vocabulary.has(right.toLowerCase());
  if (joined && !parts) return { sep: '' };
  if (parts && !joined) return { sep: ' ' };

  // 手がかりがないので推定し、確認してもらう
  const latterHalf = prev.text.slice(Math.floor(prev.text.length / 2));
  const sep = /\s/.test(latterHalf) ? ' ' : '';
  return { sep, note: `折り返し「${left}／${right}」を「${left}${sep}${right}」と推定` };
}

export function joinCell(lines: readonly CellLine[], ctx: JoinContext): JoinResult {
  if (lines.length === 0) return { text: '', uncertain: [] };
  const uncertain: string[] = [];
  let text = lines[0].text;
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const next = lines[i];
    if (keepsNewline(prev, next, i, lines.length, ctx)) {
      text += '\n' + next.text;
      continue;
    }
    const { sep, note } = separator(prev, next, ctx);
    if (note) uncertain.push(note);
    text += sep + next.text;
  }
  return { text, uncertain };
}

/** 出典の折り返しを結合し、カンマ区切りで分ける */
export function joinSources(lines: readonly CellLine[]): string[] {
  let text = '';
  for (const line of lines) {
    if (text === '') text = line.text;
    else if (/[,、，]$/.test(text) || (/[\d)）]$/.test(text) && KANA_KANJI.test(line.text.charAt(0)))) {
      text += ' ' + line.text;
    } else text += line.text;
  }
  return splitSources(text);
}

export function splitSources(text: string): string[] {
  const parts = text.split(/[,、，\n]/).map((s) => s.trim());
  return [...new Set(parts.filter((s) => s !== ''))];
}

/**
 * 判定の手がかりにする単語の集まりを作る。
 * 折り返しの境目にある語は途中で切れている可能性があるので入れない。
 */
export function buildVocabulary(cells: readonly (readonly CellLine[])[]): Set<string> {
  const words = new Set<string>();
  for (const lines of cells) {
    lines.forEach((line, i) => {
      let text = line.text;
      const prev = lines[i - 1];
      const next = lines[i + 1];
      if (prev && LETTER.test(prev.text.slice(-1))) text = text.replace(LEADING_WORD, '');
      if (next && LETTER.test(next.text.charAt(0))) text = text.replace(TRAILING_WORD, '');
      for (const m of text.matchAll(/[A-Za-zÀ-ÖØ-öø-ÿẞ]+/g)) words.add(m[0].toLowerCase());
    });
  }
  return words;
}
