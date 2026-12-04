// 接続問題（語の結びつき）。単語帳の欄に書かれていることだけから作り、AIは使わない
import type { Word } from './model';
import { CHOICE_COUNT, meaningsOverlap, shuffle, type Random } from './quiz';
import { emptyHistory, rotate, type History } from './rotation';

export type ConnectKind = 'preposition' | 'reflexive' | 'phrase';

export const CONNECT_KINDS: readonly { id: ConnectKind; label: string; ask: string }[] = [
  { id: 'preposition', label: '前置詞と格', ask: '空欄に入る前置詞と格を選んでください。' },
  { id: 'reflexive', label: 'sichの有無', ask: 'この動詞には、sich（再帰代名詞）を使う形がありますか？' },
  { id: 'phrase', label: '定型句', ask: '空欄に入る動詞を選んでください。' },
];

export const REFLEXIVE_YES = 'sich を使う形がある';
export const REFLEXIVE_NO = '通常は使わない';

export type ConnectQuestion = {
  kind: ConnectKind;
  word: Word;
  /** 問題の上に出すドイツ語。答えが分かってしまう場合は空文字 */
  title: string;
  /** 空欄を含む問題文（sichの有無では空文字） */
  prompt: string;
  /** 和訳の手がかり */
  hint: string;
  /** 正解にできる答え。2つ以上あるときは、どれか1つを選択肢に出す */
  answers: string[];
  /** 誤りの選択肢にしてはいけない答え（正解になり得るもの） */
  exclude: string[];
  /** 誤りの選択肢をこの中だけから選ぶ（場所を表す前置詞の問題） */
  pool?: string[];
  /** 前置詞のあとに来るもの（「物事」など）。問題文ではなく、選択肢に添えて出す */
  role?: string;
};

/** 画面に出す形の答え（「von ＋ 3格（物事）」） */
export const answerLabel = (question: ConnectQuestion, answer: string) =>
  question.role ? `${answer}（${question.role}）` : answer;

const noteLines = (word: Word) => (word.fields.note ?? '').normalize('NFC').split('\n');

/** 見出し語から sich を除いた形（「florpen / sich florpen」は「florpen」） */
export function verbName(word: Word): string {
  const forms = (word.fields.headword ?? '')
    .split('/')
    .map((f) => f.replace(/[（(]\s*sich\s*[）)]/gi, '').trim().replace(/^sich\s+/i, '').trim())
    .filter((f) => f !== '');
  return [...new Set(forms)].join(' / ');
}

/* ---------- 前置詞と格 ---------- */

const PREPOSITIONS = 'ab|an|auf|aus|bei|durch|für|gegen|hinter|in|mit|nach|neben|ohne|seit|über|um|unter|von|vor|zu|zwischen';
const ONE = `(?:${PREPOSITIONS})`;
// 「auf + 的（4格）」「in/an + 所（3格）」「von + 3格」
const PATTERN = new RegExp(
  `(?<![A-Za-zÄÖÜäöüß])(${ONE}(?:\\s*[/／]\\s*${ONE})*)\\s*[+＋]\\s*([^（）()。、+＋=＝\\n]*?)\\s*(?:[（(]\\s*([234])格\\s*[）)]|([234])格)`,
  'g',
);

// 「nach + 名前」（格が書かれていない）
const WITHOUT_CASE = new RegExp(`(?<![A-Za-zÄÖÜäöüß])(${ONE})\\s*[+＋](?![^（）()。、+＋=＝\\n]*?(?:[（(]\\s*[234]格|[234]格))`, 'g');

const combo = (preposition: string, grammaticalCase: string) => `${preposition} ＋ ${grammaticalCase}格`;

/** 補足の欄にない結びつきも誤りの選択肢にできるように、よくある組を持っておく */
const COMMON_COMBOS = [
  ['an', '3'], ['an', '4'], ['auf', '3'], ['auf', '4'], ['aus', '3'], ['bei', '3'], ['durch', '4'], ['für', '4'], ['gegen', '4'],
  ['in', '3'], ['in', '4'], ['mit', '3'], ['nach', '3'], ['über', '4'], ['um', '4'], ['von', '3'], ['vor', '3'], ['zu', '3'],
].map(([p, c]) => combo(p, c));

/* 単語帳にない組でも正しいドイツ語になることがあるので、誤りの選択肢にする組を絞る */

const PLACE = /場所|位置|行き先|移動先|地点|居住地|大学|店|勤務先/;
const DIRECTION = /行き先|移動先/;
/** 場所と動きで格が変わる前置詞 */
const TWO_WAY = ['an', 'auf', 'in', 'über', 'unter', 'vor', 'hinter', 'neben', 'zwischen'];
/** 場所を表さないので、場所の問題でも誤りと言える組 */
const NOT_PLACE = [combo('für', '4'), combo('mit', '3'), combo('ohne', '4'), combo('seit', '3')];

/** 役割の書き方から、正解になり得る組 */
const ALSO_POSSIBLE: [RegExp, string[]][] = [
  [/相手/, [combo('mit', '3'), combo('gegen', '4'), combo('zu', '3')]],
  [/話題|事柄|内容|題材/, [combo('von', '3'), combo('über', '4')]],
  [/考える/, [combo('über', '4')]],
  [/勤務先/, [combo('für', '4')]],
  [/同居|作業|手段/, [combo('mit', '3')]],
  [/宛先/, [combo('zu', '3'), combo('nach', '3')]],
  [/尋ねる/, [combo('um', '4')]],
];

/** 場所の問題で誤りと言える組。場所の問題でなければ undefined */
function placePool(context: string, preposition: string, either: boolean): string[] | undefined {
  if (!PLACE.test(context)) return undefined;
  // 通り道（durch）や、場所と行き先の両方がある場合は、格の違いでは誤りと言えない
  if (either || preposition === 'durch') return NOT_PLACE;
  // 行き先なら3格の形が、いる場所なら4格の形が誤りになる
  const wrongCase = DIRECTION.test(context) || preposition === 'zu' || preposition === 'nach' ? '3' : '4';
  // 「über die Wiese」のような通り道の言い方は、いる場所の問題でも誤りと言えない
  return [...NOT_PLACE, ...TWO_WAY.map((p) => combo(p, wrongCase)).filter((c) => c !== combo('über', '4'))];
}

export function prepositionQuestions(word: Word): ConnectQuestion[] {
  if (word.category !== 'verb') return [];
  const found: Omit<ConnectQuestion, 'exclude'>[] = [];
  const valid = new Set<string>();
  for (const line of noteLines(word)) {
    for (const match of line.matchAll(PATTERN)) {
      const [whole, prepositions, role, inParens, bare] = match;
      const grammaticalCase = inParens ?? bare;
      const answers = prepositions.split(/\s*[/／]\s*/).map((p) => combo(p, grammaticalCase));
      let before = line.slice(0, match.index).split(/[。、]/).pop()!;
      let after = line.slice(match.index + whole.length).split(/[。、]/)[0];
      // 「…（3格）または行き先（4格）」の後ろの格も正解になり得る
      const other = after.match(/^\s*または[^。、]*?([234])格/);
      if (other) {
        for (const p of prepositions.split(/\s*[/／]\s*/)) valid.add(combo(p, other[1]));
        after = after.slice(other[0].length).replace(/^[）)]/, '');
      }
      // 「im Garten（in ＋ 3格）」のように、かっこの前に答えが見える場合は出さない
      if (/[（(]\s*$/.test(before)) {
        before = '';
        after = after.replace(/^\s*[）)]/, '');
      }
      const seen = answers.every((a) => valid.has(a));
      answers.forEach((a) => valid.add(a));
      if (seen) continue;
      if (/^[A-Za-zÄÖÜäöü]/.test(after)) after = ` ${after}`;
      const context = `${role}${after}`;
      for (const [pattern, combos] of ALSO_POSSIBLE) {
        if (pattern.test(context)) combos.filter((c) => !answers.includes(c)).forEach((c) => valid.add(c));
      }
      found.push({
        kind: 'preposition',
        word,
        title: word.fields.headword?.trim() ?? '',
        prompt: `${before}（　？　）${after}`.trim(),
        hint: word.fields.meaning ?? '',
        answers,
        role: role.trim(),
        pool: placePool(context, prepositions.split(/\s*[/／]\s*/)[0], Boolean(other)),
      });
    }
    // 「nach + 名前」のように格の書かれていない前置詞も、誤りにしない
    for (const match of line.matchAll(WITHOUT_CASE)) ['2', '3', '4'].forEach((c) => valid.add(combo(match[1], c)));
  }
  return found.map((q) => ({ ...q, exclude: [...valid] }));
}

/* ---------- sich の有無 ---------- */

/** 「再帰・格・前置詞・補足」の1行目（「あり…」「通常なし」）から作る */
export function reflexiveQuestion(word: Word): ConnectQuestion | null {
  if (word.category !== 'verb') return null;
  const first = noteLines(word)[0].trim();
  const answer = first.startsWith('あり') ? REFLEXIVE_YES : /^(通常)?なし/.test(first) ? REFLEXIVE_NO : '';
  const title = verbName(word);
  if (!answer || !title) return null;
  return { kind: 'reflexive', word, title, prompt: '', hint: word.fields.meaning ?? '', answers: [answer], exclude: [] };
}

/* ---------- 定型句（名詞と動詞） ---------- */

// 「Grumpf haben は「心配する」」「sich（3格） Quarz blorfen＝「休む」」
const PHRASE = /((?:sich[（(][34]格[）)]\s*)?(?:[A-Za-zÄÖÜäöüß]+[ \t]+){1,5})([a-zäöüß]+)[ \t]*(?:は|＝|=)[ \t]*「([^」]+)」/g;
const CAPITALIZED = /(?:^|[\s）)])[A-ZÄÖÜ][a-zäöüß]+\s/;

/** 補足の欄にある定型句。最後の語が、単語帳の動詞のものだけを使う */
export function phraseQuestions(words: readonly Word[], all: readonly Word[] = words): ConnectQuestion[] {
  const verbs = new Map<string, Word>();
  for (const word of all) {
    if (word.category !== 'verb') continue;
    for (const name of verbName(word).split(' / ')) verbs.set(name, word);
  }
  const questions = new Map<string, ConnectQuestion>();
  for (const word of words) {
    if (word.category === 'other') continue;
    for (const match of (word.fields.note ?? '').normalize('NFC').matchAll(PHRASE)) {
      const [, before, verb, meaning] = match;
      const target = verbs.get(verb);
      if (!target || !CAPITALIZED.test(before)) continue;
      const lead = before.trim().replace(/\s+/g, ' ');
      const phrase = `${lead} ${verb}`;
      if (questions.has(phrase)) continue;
      // 同じ意味にもなる動詞（和訳が重なる動詞）は誤りにしない
      const similar = all
        .filter((w) => w.category === 'verb' && meaningsOverlap(w.fields.meaning ?? '', target.fields.meaning ?? ''))
        .map(verbName);
      questions.set(phrase, {
        kind: 'phrase',
        word,
        title: '',
        prompt: `${lead} （　？　）`,
        hint: meaning,
        answers: [verb],
        exclude: [verb, verbName(target), ...similar],
      });
    }
  }
  return [...questions.values()];
}

/** 定型句の空欄を埋めた形 */
export const filledPhrase = (question: ConnectQuestion) => question.prompt.replace('（　？　）', question.answers[0]);

/* ---------- 出題 ---------- */

/** pool の単語から作れる接続問題。all は単語帳の全部 */
export function connectQuestions(pool: readonly Word[], all: readonly Word[] = pool): ConnectQuestion[] {
  return [
    ...pool.flatMap(prepositionQuestions),
    ...pool.flatMap((w) => reflexiveQuestion(w) ?? []),
    ...phraseQuestions(pool, all),
  ];
}

/** 出題の記録で、1つの問題を見分ける名前 */
export const questionKey = (question: ConnectQuestion) => `${question.kind}:${question.word.id}:${question.prompt}`;

/** 1つの単語に問題が偏らないように、単語ごとに1問ずつ順に取って need 問まで並べる */
function spread(questions: readonly ConnectQuestion[], need: number, history: History, random: Random): ConnectQuestion[] {
  if (need <= 0) return [];
  const byWord = new Map<string, ConnectQuestion[]>();
  for (const q of questions) byWord.set(q.word.id, [...(byWord.get(q.word.id) ?? []), q]);
  const groups = rotate([...byWord.values()], Math.min(need, byWord.size), (g) => g[0].word.id, history, random)
    .slice(0, need)
    .map((group) => rotate(group, 1, questionKey, history, random));
  const result: ConnectQuestion[] = [];
  const rounds = Math.max(0, ...groups.map((g) => g.length));
  for (let round = 0; round < rounds; round++) {
    for (const group of groups) if (group[round]) result.push(group[round]);
  }
  return result.slice(0, need);
}

/** 苦手の単語の問題を先に出し、残りは出題の記録を見て、まだ出ていない単語から指定の数だけ選ぶ。count が 0 なら全部 */
export function pickConnect(
  questions: readonly ConnectQuestion[],
  count: number,
  history: History = emptyHistory(),
  random: Random = Math.random,
): ConnectQuestion[] {
  const need = count === 0 ? questions.length : Math.min(count, questions.length);
  const weak = spread(questions.filter((q) => q.word.weak), need, history, random);
  return [...weak, ...spread(questions.filter((q) => !q.word.weak), need - weak.length, history, random)];
}

/** 選択肢と、その中の正解 */
export function connectChoices(
  question: ConnectQuestion,
  all: readonly Word[],
  random: Random = Math.random,
): { answer: string; choices: string[] } {
  const answer = question.answers[Math.floor(random() * question.answers.length)];
  if (question.kind === 'reflexive') return { answer, choices: [REFLEXIVE_YES, REFLEXIVE_NO] };
  const candidates =
    question.kind === 'preposition'
      ? (question.pool ?? [...COMMON_COMBOS, ...all.flatMap(prepositionQuestions).flatMap((q) => q.answers)])
      : all.filter((w) => w.category === 'verb').map((w) => verbName(w).split(' / ')[0]);
  const wrong = shuffle(
    [...new Set(candidates)].filter((c) => c && !question.answers.includes(c) && !question.exclude.includes(c)),
    random,
  ).slice(0, CHOICE_COUNT - 1);
  // 正解だけが目立たないように、すべての選択肢に同じものを添える
  const label = (choice: string) => answerLabel(question, choice);
  return { answer: label(answer), choices: shuffle([answer, ...wrong], random).map(label) };
}
