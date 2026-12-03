// ブラウザで PDF.js を使うための設定。解析の裏方（worker）もアプリ内に含め、外部から読み込まない
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { extractPdf, setWorkerSource } from './extract';

setWorkerSource(workerUrl);

export const readPdf = extractPdf;
