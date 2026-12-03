// 単語帳の欄から、読み上げるドイツ語だけを取り出す（日本語の補足や記号は読まない）
import type { Entry } from './model';

const LATIN = 'A-Za-zÀ-ÖØ-öø-ÿẞ';

/** 読み上げ用に整える。日本語や記号は除き、区切りは「,」（短い間）にする */
export function germanOnly(text: string): string {
  return (
    text
      .replace(/[‐‑]/g, '-')
      // ドイツ語の文字・数字・文の記号以外は区切りとみなす
      .replace(new RegExp(`[^${LATIN}0-9'’ ,.!?\\-]+`, 'g'), ',')
      // 「blank-」「-chen」のような、語の端のハイフンは読まない
      .replace(new RegExp(`(?<![${LATIN}])-|-(?![${LATIN}])`, 'g'), '')
      .replace(/\s+/g, ' ')
      .replace(/( ?,)+ ?/g, ', ')
      .replace(/([.!?]),/g, '$1')
      .replace(/^[ ,.!?]+|[ ,]+$/g, '')
  );
}

const ARTICLES: Record<string, string> = { 男性: 'der', 女性: 'die', 中性: 'das' };

/** 見出し語。名詞は冠詞を付けて読む */
export function headwordSpeech(entry: Entry): string {
  const text = germanOnly(entry.fields.headword ?? '');
  if (entry.category !== 'noun' || text === '' || /^(der|die|das)\s/i.test(text)) return text;
  const article = ARTICLES[entry.fields.gender?.trim() ?? ''];
  return article ? `${article} ${text}` : text;
}

const PLURAL = new RegExp(`^\\s*(die\\s+[${LATIN}\\-‐‑]+)`);

/** 名詞の複数形。「複数形・補足」の先頭が「die ○○」の場合だけ */
export function pluralSpeech(entry: Entry): string {
  if (entry.category !== 'noun') return '';
  return germanOnly(entry.fields.note?.match(PLURAL)?.[1] ?? '');
}

/** 動詞の過去形・過去分詞 */
export function pastSpeech(entry: Entry): string {
  return entry.category === 'verb' ? germanOnly(entry.fields.past ?? '') : '';
}

const RUN = new RegExp(`[${LATIN}][${LATIN}0-9'’\\-‐‑ ,.!?]*`, 'g');
const WORD = new RegExp(`[${LATIN}]`);

/** 補足の欄に書かれた、ドイツ語の例文や語句（2語以上のもの） */
export function exampleTexts(entry: Entry): string[] {
  let note = entry.fields.note ?? '';
  if (pluralSpeech(entry) !== '') note = note.replace(PLURAL, '');
  const examples: string[] = [];
  for (const match of note.matchAll(RUN)) {
    let run = match[0];
    // 「um 3格」の数字のように、日本語の一部になっている数字は除く
    if (note[match.index + run.length] === '格') run = run.replace(/\d+$/, '');
    const text = germanOnly(run);
    if (text.split(' ').filter((w) => WORD.test(w)).length >= 2) examples.push(text);
  }
  return [...new Set(examples)];
}
