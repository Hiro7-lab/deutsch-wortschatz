// 解析処理の自動テスト。単語はすべて架空のもの
import { describe, expect, it } from 'vitest';
import { COLUMNS, type Category } from '../src/model';
import { normalizeText, parsePages, type PageText, type TextItem } from '../src/pdf/parse';

const SIZE = 10;
/** テスト用の文字幅：全角は文字サイズと同じ、半角はその半分 */
const charWidth = (ch: string, size: number) => (ch.charCodeAt(0) >= 0x2e80 ? size : size / 2);
const widthOf = (s: string) => [...s].reduce((sum, c) => sum + charWidth(c, SIZE), 0);
const item = (str: string, x: number, y: number): TextItem => ({ str, x, y, width: widthOf(str), size: SIZE });

const X: Record<Category, number[]> = {
  noun: [40, 158, 258, 393, 443, 580],
  verb: [40, 116, 192, 274, 369, 478, 548, 640],
  other: [40, 148, 266, 370, 480, 628],
};

/** rows は項目の配列。項目は列ごとの行の配列 */
function page(category: Category, rows: string[][][], options: { n?: number; count?: number; x?: number[] } = {}): PageText {
  const x = options.x ?? X[category];
  const items: TextItem[] = [
    item('架空の単語帳', 34, 557),
    item(`見出し（続き） ｜ ${options.count ?? rows.length}項目`, 34, 505),
    ...COLUMNS[category].map((c, i) => item(c.name, x[i], 475)),
    item(String(options.n ?? 1), 784, 20),
  ];
  let y = 453;
  for (const row of rows) {
    const height = Math.max(...row.map((cell) => cell.length), 1);
    row.forEach((cell, column) => {
      cell.forEach((text, line) => {
        if (text !== '') items.push(item(text, x[column], y - line * 13));
      });
    });
    y -= (height - 1) * 13 + 24;
  }
  return { page: options.n ?? 1, width: 842, items };
}

const noun = (headword: string, extra: Partial<Record<'source' | 'marker' | 'meaning' | 'note', string[]>> = {}) => [
  extra.source ?? ['1/1'],
  extra.marker ?? [headword],
  [`der ${headword}`],
  ['男性'],
  extra.meaning ?? ['架空のもの'],
  extra.note ?? [`die ${headword}e`],
];

function parse(pages: PageText[]) {
  const result = parsePages(pages, charWidth);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

describe('区分と項目の分け方', () => {
  it('列名で区分を判定し、行の間隔で項目を分け、見出しの項目数を読む', () => {
    const result = parse([
      page('noun', [noun('Blumpf'), noun('Zorbel')], { n: 1, count: 3 }),
      page('noun', [noun('Quarn')], { n: 2, count: 3 }),
      page('other', [[['2/1'], ['plink'], ['plink'], ['副詞'], ['ぷりんと'], ['']]], { n: 3 }),
    ]);
    expect(result.summary).toEqual([
      { category: 'noun', found: 3, expected: 3 },
      { category: 'other', found: 1, expected: 1 },
    ]);
    expect(result.entries.map((e) => e.fields.headword)).toEqual(['der Blumpf', 'der Zorbel', 'der Quarn', 'plink']);
    expect(result.entries.every((e) => e.warnings.length === 0)).toBe(true);
  });

  it('列の位置は見出し行から取得する（座標が違っても読める）', () => {
    const x = X.noun.map((v) => v + 7);
    const [entry] = parse([page('noun', [noun('Blumpf')], { x })]).entries;
    expect(entry.fields).toMatchObject({ marker: 'Blumpf', gender: '男性', meaning: '架空のもの' });
  });

  it('見出しの項目数と違う場合は、件数の差が分かる', () => {
    expect(parse([page('noun', [noun('Blumpf')], { count: 5 })]).summary[0]).toMatchObject({ found: 1, expected: 5 });
  });

  it('規則動詞の現在形が空欄でも要確認にしない', () => {
    const [entry] = parse([
      page('verb', [[['1/1'], ['florpt'], ['florpen'], ['ふろる'], ['florpte', 'geflorpt'], ['規則', '非分離'], [''], ['通常なし']]]),
    ]).entries;
    expect(entry.fields.present).toBe('');
    expect(entry.warnings).toEqual([]);
  });

  it('和訳が空欄の項目は要確認にする', () => {
    const [entry] = parse([page('noun', [noun('Blumpf', { meaning: [''] })])]).entries;
    expect(entry.warnings).toContain('和訳が空欄です');
  });
});

describe('折り返しの結合', () => {
  const marker = (lines: string[], note?: string[]) => parse([page('noun', [noun('Blumpf', { marker: lines, note })])]).entries[0];

  it('日本語同士は空白を入れない', () => {
    const [entry] = parse([page('noun', [noun('Blumpf', { meaning: ['とても長い架空の説明が', 'ここで折り返す'] })])]).entries;
    expect(entry.fields.meaning).toBe('とても長い架空の説明がここで折り返す');
  });

  it('1文字だけ次の行に落ちた単語はつなぐ', () => {
    // マーカーの列の幅は 258-158-12=88（半角17文字まで）
    const entry = marker(['Flonkerwaschbirne', 'n']);
    expect(entry.fields.marker).toBe('Flonkerwaschbirnen');
    expect(entry.warnings).toEqual([]);
  });

  it('同じ項目の別の欄に出てくる単語は、途中の折り返しと分かる', () => {
    const entry = marker(['Flonkerwaschkirsc', 'hen'], ['die Flonkerwaschkirschen']);
    expect(entry.fields.marker).toBe('Flonkerwaschkirschen');
    expect(entry.warnings).toEqual([]);
  });

  it('次の行の文字がまだ入る位置の折り返しは、語の間', () => {
    expect(marker(['zorb', 'klant']).fields.marker).toBe('zorb klant');
  });

  it('両方の語が別の場所に出てくれば、語の間と分かる', () => {
    const entry = marker(['vorn so snarfelte', 'quibbel'], ['snarfelte und quibbel sind da']);
    expect(entry.fields.marker).toBe('vorn so snarfelte quibbel');
    expect(entry.warnings).toEqual([]);
  });

  it('手がかりがない場合は推定して、要確認の印を付ける', () => {
    const entry = marker(['Gnarfelquitschbor', 'dumpel']);
    expect(entry.fields.marker).toBe('Gnarfelquitschbordumpel');
    expect(entry.warnings.join()).toContain('推定');
  });

  it('空白で始まる行（左端からずれている）は、空白を入れる', () => {
    const p = page('noun', [noun('Blumpf', { note: ['架空の説明は'] })]);
    p.items.push(item('zorb', 582.5, 440));
    expect(parse([p]).entries[0].fields.note).toBe('架空の説明は zorb');
  });

  it('動詞の過去形・過去分詞と現在形は、改行を残す', () => {
    const [entry] = parse([
      page('verb', [
        [
          ['1/1'],
          ['wegflorpt'],
          ['wegflorpen'],
          ['去る'],
          ['florpte weg', 'weggeflorpt'],
          ['不規則', '分離（weg‑）'],
          ['ich florpelte', 'weg', 'du florpst weg'],
          ['通常なし', '架空の補足'],
        ],
      ]),
    ]).entries;
    expect(entry.fields.past).toBe('florpte weg\nweggeflorpt');
    expect(entry.fields.kind).toBe('不規則\n分離（weg‑）');
    expect(entry.fields.present).toBe('ich florpelte weg\ndu florpst weg');
    expect(entry.fields.note).toBe('通常なし\n架空の補足');
  });
});

describe('出典', () => {
  const sources = (lines: string[]) => parse([page('noun', [noun('Blumpf', { source: lines })])]).entries[0].sources;

  it('途中で折れた番号をつなぎ、カンマで分ける', () => {
    expect(sources(['12/3(', '4)'])).toEqual(['12/3(4)']);
    expect(sources(['12/3(4), 56/10', '0'])).toEqual(['12/3(4)', '56/100']);
  });

  it('日本語が続く出典は空白を入れ、次の出典と区別する', () => {
    expect(sources(['11/2, 33/4', '選択肢1, 55/6'])).toEqual(['11/2', '33/4 選択肢1', '55/6']);
  });
});

describe('読み取れないPDF', () => {
  it('文字情報がない', () => {
    const result = parsePages([{ page: 1, width: 842, items: [] }], charWidth);
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.reason).toContain('文字情報がない');
  });

  it('列名が一致しない', () => {
    const p = page('noun', [noun('Blumpf')]);
    p.items = p.items.map((i) => (i.str === '和訳' ? { ...i, str: '意味' } : i));
    const result = parsePages([p], charWidth);
    expect(!result.ok && result.reason).toContain('列名が一致しません');
  });

  it('見出し行がない', () => {
    const result = parsePages([{ page: 1, width: 842, items: [item('ただの文章', 40, 400)] }], charWidth);
    expect(result.ok).toBe(false);
  });
});

describe('文字の統一', () => {
  it('互換漢字と部首文字を標準の漢字にし、全角記号は変えない', () => {
    expect(normalizeText('分離（女）～＋')).toBe('分離（女）～＋');
    expect(normalizeText('⼀')).toBe('一');
  });
});
