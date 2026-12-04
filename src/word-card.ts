// 単語1件の画面に並べる欄。単語帳の欄にある内容だけを、区分ごとの順に並べ替える
import type { FieldKey, Word } from './model';
import { localDate } from './search';
import { exampleTexts, pastSpeech, pluralSpeech } from './speech-text';

export type CardLine = {
  text: string;
  /** 再生ボタンで読み上げる文 */
  speech?: string;
  german?: boolean;
};

export type CardSection = { label: string; lines: CardLine[] };

const ARTICLE = /^(der|die|das)\s+(?=\S)/i;
const GENDER_ARTICLE: Record<string, string> = { 男性: 'der', 女性: 'die', 中性: 'das' };

/** 大きく出す見出し語。名詞の冠詞は「性／複数形」の欄に出すので外す */
export function cardTitle(word: Word): string {
  const headword = word.fields.headword ?? '';
  return word.category === 'noun' ? headword.replace(ARTICLE, '') : headword;
}

/** 「複数形・補足」を、先頭の複数形と残りの補足に分ける */
export function splitNounNote(word: Word): { plural: string; rest: string } {
  const note = (word.fields.note ?? '').trim();
  // 複数形のすぐ後ろが区切りの場合だけ分ける。それ以外は、補足を削らずに全部残す
  const match = note.match(/^(die\s+[A-Za-zÀ-ÖØ-öø-ÿẞ\-‐‑]+)[ \t　]*(?:[／/。、;；\n]\s*|$)/);
  if (match) return { plural: match[1], rest: note.slice(match[0].length).trim() };
  return { plural: pluralSpeech(word), rest: note };
}

/** 複数の行に分かれた値を「・」で1行にする */
const joined = (text: string) => text.split('\n').map((t) => t.trim()).filter(Boolean).join('・');

const section = (label: string, text: string, extra: Omit<CardLine, 'text'> = {}): CardSection => ({
  label,
  lines: text.trim() ? [{ text: text.trim(), ...extra }] : [],
});

function genderAndPlural(word: Word, plural: string): CardSection {
  const gender = word.fields.gender?.trim() ?? '';
  const article = (word.fields.headword ?? '').match(ARTICLE)?.[1] ?? GENDER_ARTICLE[gender] ?? gender;
  const speech = pluralSpeech(word);
  return section('性／複数形', [article, plural].filter(Boolean).join('・'), { german: true, ...(speech ? { speech } : {}) });
}

/** 中身のある欄だけを返す。最後は必ず「出典／追加日」 */
export function cardSections(word: Word): CardSection[] {
  const field = (key: FieldKey) => word.fields[key] ?? '';
  const sections: CardSection[] = [];
  if (word.category === 'noun') {
    const { plural, rest } = splitNounNote(word);
    sections.push(genderAndPlural(word, plural), section('和訳', field('meaning')), section('補足', rest));
  } else if (word.category === 'verb') {
    const past = pastSpeech(word);
    sections.push(
      section('過去形／過去分詞', joined(field('past')), { german: true, ...(past ? { speech: past } : {}) }),
      section('和訳', field('meaning')),
      section('規則・分離', joined(field('kind'))),
      section('現在形', field('present'), { german: true }),
      section('再帰・格・前置詞・補足', field('note')),
    );
  } else {
    sections.push(section('品詞・支配格', field('pos')), section('和訳', field('meaning')), section('用法・補足', field('note')));
  }
  sections.push({ label: '例文・語句', lines: exampleTexts(word).map((text) => ({ text, speech: text, german: true })) });
  sections.push(section('出典／追加日', `${word.sources.join(', ') || '（出典なし）'} ／ ${localDate(word.addedAt)}`));
  return sections.filter((s) => s.lines.length > 0);
}
