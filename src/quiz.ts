// 単語テストの出題と採点（画面や保存先には依存しない）。AIは使わず、単語帳の内容だけで作る
import type { Word } from './model';
import { emptyHistory, rotate, type History } from './rotation';
import { fold } from './search';
import { shuffle, type Random } from './shuffle';

export { shuffle, type Random };

/** choice：8択（独→日）、self：答えを見て自分で採点（独→日）、written：記述式（日→独） */
export type Format = 'choice' | 'self' | 'written';

export const CHOICE_COUNT = 8;
/** 8択と自己採点では、この回数続けて正解すると苦手が外れる */
export const STREAK_TO_CLEAR = 2;

export const canAsk = (word: Word) => Boolean(word.fields.headword?.trim() && word.fields.meaning?.trim());

/**
 * 出題する単語を選ぶ。苦手の単語を優先して先に出し、残りは出題の記録を見て、まだ出ていない単語から選ぶ。
 * count が 0 なら全部。history は、一巡を始め直すときに書き換える
 */
export function pickQuestions(pool: readonly Word[], count: number, history: History = emptyHistory(), random: Random = Math.random): Word[] {
  const usable = pool.filter(canAsk);
  const need = count === 0 ? usable.length : Math.min(count, usable.length);
  const weak = usable.filter((w) => w.weak);
  const others = usable.filter((w) => !w.weak);
  const id = (w: Word) => w.id;
  return [
    ...rotate(weak, Math.min(need, weak.length), id, history, random),
    ...rotate(others, Math.max(0, need - weak.length), id, history, random),
  ].slice(0, need);
}

/* ---------- 苦手の記録 ---------- */

function withoutWeak(word: Word): Word {
  const { weak: _weak, streak: _streak, ...rest } = word;
  return rest;
}

/** 手動で苦手にする・外す */
export const setWeak = (word: Word, weak: boolean): Word => (weak ? { ...word, weak: true, streak: 0 } : withoutWeak(word));

/** 答えた結果を記録する。記述式では自動で外さず、画面のボタンで外す */
export function applyAnswer(word: Word, correct: boolean, format: Format): Word {
  if (!correct) return { ...word, weak: true, streak: 0 };
  if (!word.weak) return word;
  const streak = (word.streak ?? 0) + 1;
  return format !== 'written' && streak >= STREAK_TO_CLEAR ? withoutWeak(word) : { ...word, streak };
}

/* ---------- 8択の誤答 ---------- */

const cleanMeaning = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

/** 和訳を言い方ごとに分ける。かっこ書きの注釈や「～」は比べない */
export function meaningParts(meaning: string): string[] {
  return cleanMeaning(meaning)
    .replace(/（[^）]*）|\([^)]*\)/g, '')
    .split(/[、，,；;／/]/)
    // 「～が得意」と「大得意」を比べられるように、「～」の直後の助詞は除く
    .map((p) => p.trim().replace(/^[～〜][がをにのでとへ](?=.)/, '').replace(/[～〜⋯…！!？?。\s]/g, ''))
    .filter((p) => p !== '');
}

// 「する」「ある」のようなひらがなだけの短い言い方は、一部に含まれても意味が重なるとはしない
const comparableInside = (part: string) => part.length >= 3 || (part.length === 2 && /[\p{Script=Han}\p{Script=Katakana}]/u.test(part));

/** 2つの和訳の意味が重なるか（文字の上で判定する） */
export function meaningsOverlap(a: string, b: string): boolean {
  if (cleanMeaning(a) === cleanMeaning(b)) return true;
  const partsB = meaningParts(b);
  return meaningParts(a).some((x) =>
    partsB.some((y) => {
      if (x === y) return true;
      const [short, long] = x.length < y.length ? [x, y] : [y, x];
      return comparableInside(short) && long.includes(short);
    }),
  );
}

/** 8択の選択肢（和訳）。誤答は同じ区分から選び、正解と意味が重なるものを除く */
export function makeChoices(target: Word, words: readonly Word[], random: Random = Math.random): string[] {
  const correct = target.fields.meaning ?? '';
  const chosen = new Map<string, string>();
  for (const word of shuffle(words, random)) {
    if (chosen.size >= CHOICE_COUNT - 1) break;
    const meaning = word.fields.meaning ?? '';
    if (word.id === target.id || word.category !== target.category || !meaning.trim()) continue;
    if (!meaningsOverlap(correct, meaning)) chosen.set(cleanMeaning(meaning), meaning);
  }
  return shuffle([correct, ...chosen.values()], random);
}

/* ---------- 記述式の採点（日→独） ---------- */

const ARTICLE = /^(der|die|das)\s+/i;
const ARTICLES: Record<string, string> = { 男性: 'der', 女性: 'die', 中性: 'das' };
const ADJECTIVE_ENDINGS = ['', 'e', 'er', 'es', 'en', 'em'];

export function normalizeAnswer(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[‐‑]/g, '-')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .trim();
}

/** 正解にする書き方。先頭が代表の形 */
export function acceptedAnswers(word: Word): string[] {
  const head = normalizeAnswer(word.fields.headword ?? '');
  const parts = head.split(' / ');
  let answers = [head];
  if (parts.length > 1) {
    const reflexive = parts.some((a) => parts.includes(`sich ${a}`));
    // 「florpen / sich florpen」のような言い換えはどちらでもよい。そうでなければ、組み合わせた形にする
    if (reflexive || word.category === 'noun') answers.push(...parts);
    else answers.push(parts.join(' '), [...parts].reverse().join(' '));
  }
  // 「blank-」のような語幹だけの見出し語は、語尾を付けた形もよい
  if (head.endsWith('-')) answers = [head, ...ADJECTIVE_ENDINGS.map((e) => head.slice(0, -1) + e)];
  if (word.category === 'noun') {
    const article = ARTICLES[word.fields.gender?.trim() ?? ''];
    if (article) answers = answers.map((a) => (ARTICLE.test(a) ? a : `${article} ${a}`));
  }
  return [...new Set(answers)];
}

export type Grade = {
  correct: boolean;
  /** 合っていた形。不正解なら、出題した単語の代表の形 */
  answer: string;
  /** 補足の一言（なければ空文字） */
  note: string;
  /** 出題した単語と同じ和訳の、別の正解 */
  others: string[];
};

export function gradeWritten(input: string, target: Word, words: readonly Word[]): Grade {
  const meaning = cleanMeaning(target.fields.meaning ?? '');
  const same = words.filter(
    (w) => w.id !== target.id && w.category === target.category && cleanMeaning(w.fields.meaning ?? '') === meaning,
  );
  const answers = [target, ...same].flatMap(acceptedAnswers);
  const typed = normalizeAnswer(input);
  const lower = typed.toLowerCase();
  const main = acceptedAnswers(target)[0] ?? '';
  const others = same.map((w) => acceptedAnswers(w)[0]);
  const result = (correct: boolean, answer: string, note = ''): Grade => ({
    correct,
    answer,
    note,
    others: others.filter((o) => o !== answer),
  });

  const exact = answers.find((a) => a === typed);
  if (exact) return result(true, exact);
  const ignoringCase = answers.find((a) => a.toLowerCase() === lower);
  if (ignoringCase) return result(true, ignoringCase, '大文字と小文字の書き方に注意してください。');

  if (target.category === 'noun') {
    const noun = (a: string) => a.replace(ARTICLE, '').toLowerCase();
    if (answers.some((a) => ARTICLE.test(a) && noun(a) === lower)) return result(false, main, '冠詞（der / die / das）も必要です。');
    if (ARTICLE.test(typed) && answers.some((a) => ARTICLE.test(a) && noun(a) === noun(typed))) {
      return result(false, main, '冠詞が違います。');
    }
  }
  if (typed && answers.some((a) => fold(a) === fold(typed))) return result(false, main, 'ウムラウト（ä ö ü）や ß が違います。');
  return result(false, main);
}
