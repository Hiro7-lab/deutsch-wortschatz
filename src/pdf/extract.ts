// PDF.js で文字と座標を取り出す。処理はすべて端末内で行い、PDFは送信しない。
// 「legacy」版は、少し古いブラウザでも動くように補助コードが入っている版。
import { getDocument, GlobalWorkerOptions, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy } from 'pdfjs-dist';
import { normalizeText, type CharWidth, type PageText, type TextItem } from './parse';

export function setWorkerSource(url: string): void {
  GlobalWorkerOptions.workerSrc = url;
}

async function readItems(page: PDFPageProxy): Promise<TextItem[]> {
  const items: TextItem[] = [];
  // getTextContent() は一部の Safari で失敗するため、ストリームを自分で読む
  const reader = page.streamTextContent().getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const item of value.items) {
      if (!('str' in item)) continue;
      items.push({ str: item.str, x: item.transform[4], y: item.transform[5], width: item.width, size: item.height });
    }
  }
  return items;
}

/** 描画命令から、文字ごとの幅（文字サイズを1とした比率）を集める */
async function collectWidths(page: PDFPageProxy, widths: Map<string, number>): Promise<void> {
  const { fnArray, argsArray } = await page.getOperatorList();
  fnArray.forEach((fn, i) => {
    if (fn !== OPS.showText) return;
    for (const glyph of argsArray[i][0]) {
      if (glyph && typeof glyph === 'object' && glyph.unicode && glyph.width > 0) {
        widths.set(normalizeText(glyph.unicode), glyph.width / 1000);
      }
    }
  });
}

/**
 * 空白の実際の幅（文字サイズを1とした比率）を測る。
 * 文字の配置で詰められていて、フォントの値と違うことがあるため、行の幅から逆算する。
 */
function measureSpace(pages: readonly PageText[], widths: ReadonlyMap<string, number>): number | null {
  const samples: number[] = [];
  for (const { items } of pages) {
    for (const item of items) {
      const chars = [...normalizeText(item.str)];
      const spaces = chars.filter((c) => c === ' ').length;
      if (spaces === 0 || spaces === chars.length || !chars.every((c) => c === ' ' || widths.has(c))) continue;
      const others = chars.reduce((sum, c) => sum + (c === ' ' ? 0 : widths.get(c)!), 0);
      samples.push((item.width / item.size - others) / spaces);
    }
  }
  if (samples.length === 0) return null;
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  return median > 0.1 && median < 0.6 ? median : null;
}

export async function extractPdf(
  data: Uint8Array,
  onProgress: (page: number, total: number) => void = () => {},
): Promise<{ pages: PageText[]; charWidth: CharWidth }> {
  const task = getDocument({ data, verbosity: 0 });
  try {
    const document = await task.promise;
    const pages: PageText[] = [];
    const widths = new Map<string, number>();
    for (let n = 1; n <= document.numPages; n++) {
      onProgress(n, document.numPages);
      const page = await document.getPage(n);
      pages.push({ page: n, width: page.view[2] - page.view[0], items: await readItems(page) });
      await collectWidths(page, widths);
      page.cleanup();
    }
    const space = measureSpace(pages, widths);
    if (space !== null) widths.set(' ', space);
    const charWidth: CharWidth = (ch, size) =>
      (widths.get(ch) ?? (ch === ' ' ? 0.28 : ch.charCodeAt(0) >= 0x2e80 ? 1 : 0.52)) * size;
    return { pages, charWidth };
  } finally {
    await task.destroy();
  }
}
