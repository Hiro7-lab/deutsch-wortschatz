// 長文の穴埋め（画面や保存先には依存しない）。AIに送る指示文を作り、貼り付けられた返答を確かめて問題にする。
// このアプリはAIと通信しない。指示文のコピーと返答の貼り付けは、利用者が行う
import { CATEGORIES, CATEGORY_LABEL, COLUMNS, type Category, type Word } from './model';
import { normalizeAnswer, shuffle, type Random } from './quiz';
import { entryKey } from './register';
import { fold } from './search';

export const LEVELS = ['A1', 'A2', 'B1'] as const;
export type Level = (typeof LEVELS)[number];

export const MIN_WORDS = 5;
export const MAX_WORDS = 10;

const LENGTH: Record<Level, string> = { A1: '60〜90語', A2: '90〜130語', B1: '130〜180語' };

/** 問題で使う単語。単語帳を編集・削除しても問題が解けるように、写しを持つ */
export type Target = {
  /** 指示文の中で単語を指すID */
  key: string;
  wordId: string;
  category: Category;
  headword: string;
  meaning: string;
};

export type Blank = { target: string; form: string };
export type Part = string | Blank;

/** 指示文を作ってから、返答を貼り付けるまでの状態 */
export type Draft = { level: Level; targets: Target[]; prompt: string };

export type Cloze = {
  id: string;
  createdAt: string;
  level: Level;
  targets: Target[];
  /** 本文。文字列と空欄が順に並ぶ */
  parts: Part[];
  translation: string;
  /** 最後に答え合わせをした結果（空欄の数） */
  result?: { at: string; correct: number; total: number };
};

export const isBlank = (part: Part): part is Blank => typeof part !== 'string';
export const blanksOf = (parts: readonly Part[]): Blank[] => parts.filter(isBlank);

/* ---------- 指示文 ---------- */

// 読み違えやすい文字（i l o 0 1）は使わない
const KEY_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** 単語のIDは問題ごとに作り直す。別の問題の返答を貼り付けたときに気付けるようにするため */
export function makeTargets(words: readonly Word[], random: Random = Math.random): Target[] {
  const used = new Set<string>();
  return words.map((word) => {
    let key = '';
    while (key === '' || used.has(key)) {
      key = 'w' + Array.from({ length: 3 }, () => KEY_LETTERS[Math.floor(random() * KEY_LETTERS.length)]).join('');
    }
    used.add(key);
    return { key, wordId: word.id, category: word.category, headword: word.fields.headword ?? '', meaning: word.fields.meaning ?? '' };
  });
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// 返答に指示文そのものが貼られたことを見分けるための見出し
const FORMAT_HEADING = '【返答の形】';

/** AIに送る指示文。入れるのは、条件の説明と、選んだ単語の内容（出典とマーカーの形を除く）だけ */
export function buildPrompt(level: Level, targets: readonly Target[], words: readonly Word[]): string {
  const list = targets.map((target, i) => {
    const word = words.find((w) => w.id === target.wordId)!;
    const details = COLUMNS[word.category]
      .filter((c) => c.key !== 'source' && c.key !== 'marker')
      .flatMap((c) => {
        const value = oneLine(word.fields[c.key as 'note'] ?? '');
        return value ? [`${c.name}: ${value}`] : [];
      });
    return `${i + 1}. ID: ${target.key} ／ 区分: ${CATEGORY_LABEL[word.category]} ／ ${details.join(' ／ ')}`;
  });
  return [
    '【ドイツ語の穴埋め問題の作成依頼】',
    `下の「使う単語」をすべて使って、CEFR ${level} レベルの学習者向けのドイツ語の文章を作ってください。`,
    '',
    '【条件】',
    `- ひとまとまりの話にする。長さは${LENGTH[level]}程度。1文ごとに改行する。`,
    '- 使う単語は、それぞれ1回ずつ使う。文に合わせて活用・格変化させてよい。',
    '- 使う単語が本文に現れる部分を {{ }} で囲む。それ以外は {{ }} で囲まない。',
    '- 分離動詞が本文で2か所に分かれる場合は、2か所をそれぞれ {{ }} で囲み、同じIDで2件にする。分かれない場合（不定詞や過去分詞など）は、まとめて1件にする。',
    '- 名詞は名詞の部分だけを囲み、冠詞は囲まない。再帰代名詞（mich、sich など）も囲まない。',
    '- 全文の自然な日本語訳を付ける。訳には {{ }} を付けない。',
    '',
    FORMAT_HEADING,
    '次の形のJSONだけを、コードブロック1つで返してください。ほかの説明は書かないでください。',
    '{',
    '  "text": "本文。空欄にする部分は {{本文で使う形}} と書く",',
    '  "blanks": [{ "id": "単語のID", "form": "{{ }} の中と同じ形" }],',
    '  "translation": "全文の日本語訳"',
    '}',
    'blanks は、本文の {{ }} と同じ数を、現れる順に並べてください。',
    '',
    '【使う単語】',
    ...list,
  ].join('\n');
}

/** 返答に誤りがあったときに、同じ会話でAIに作り直しを頼む文 */
export function fixPrompt(errors: readonly string[]): string {
  return [
    '前の返答には次の問題がありました。',
    ...errors.map((e) => `- ${e}`),
    '最初の依頼の条件と返答の形を守って、JSON全体をコードブロック1つで作り直してください。',
  ].join('\n');
}

/* ---------- 返答の確認 ---------- */

export type Parsed = { ok: true; parts: Part[]; translation: string } | { ok: false; errors: string[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** 文字列の中に改行がそのまま入っていると読めないので、書き方を直す */
function escapeNewlines(json: string): string {
  let inside = false;
  let result = '';
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (inside && c === '\\') {
      result += c + (json[++i] ?? '');
      continue;
    }
    if (c === '"') inside = !inside;
    if (inside && c === '\n') result += '\\n';
    else if (inside && (c === '\r' || c === '\t')) result += ' ';
    else result += c;
  }
  return result;
}

function readJson(reply: string): unknown {
  const blocks = [...reply.matchAll(/```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
  const source = blocks.find((b) => b.includes('{')) ?? reply;
  const body = source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1);
  for (const candidate of [body, escapeNewlines(body)]) {
    try {
      return JSON.parse(candidate);
    } catch {
      // 次の形を試す
    }
  }
  return undefined;
}

const cleanForm = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

/** 返答を読み、単語IDが存在する・語形が本文にある・空欄数が一致する、などを確かめる */
export function parseReply(reply: string, targets: readonly Target[]): Parsed {
  const fail = (...errors: string[]): Parsed => ({ ok: false, errors });
  if (reply.trim() === '') return fail('AIの返答が空です。');
  if (reply.includes(FORMAT_HEADING)) return fail('指示文が貼り付けられています。AIに送ったあと、AIの返答をコピーして貼り付けてください。');
  const data = readJson(reply);
  if (!isObject(data)) return fail('JSON（決まった形のデータ）が見つからないか、形が崩れています。');
  const { text, blanks, translation } = data;
  if (!isText(text)) return fail('本文（text）がありません。');
  if (!isText(translation)) return fail('日本語訳（translation）がありません。');
  if (!Array.isArray(blanks) || !blanks.every((b) => isObject(b) && isText(b.id) && isText(b.form))) {
    return fail('空欄の一覧（blanks）の形が違います。');
  }
  const list = blanks as { id: string; form: string }[];

  // split の結果は、偶数番目が地の文、奇数番目が {{ }} の中身
  const pieces = text.normalize('NFC').trim().split(/\{\{([^{}]*)\}\}/);
  const forms = pieces.filter((_, i) => i % 2 === 1).map(cleanForm);
  if (pieces.some((p, i) => i % 2 === 0 && /\{\{|\}\}/.test(p)) || forms.includes('')) return fail('本文の {{ }} の形が崩れています。');

  const errors: string[] = [];
  if (forms.length === 0) errors.push('本文に空欄（{{ }}）がありません。');
  if (forms.length !== list.length) errors.push(`空欄の数が合いません（本文の {{ }} は${forms.length}か所、blanks は${list.length}件）。`);

  const unknown = [...new Set(list.map((b) => b.id.trim()).filter((id) => !targets.some((t) => t.key === id)))];
  if (unknown.length > 0) errors.push(`今回の単語にないIDがあります（${unknown.join('、')}）。`);

  const rest = [...list];
  const matched: Blank[] = [];
  const missing: string[] = [];
  for (const form of forms) {
    const index = rest.findIndex((b) => cleanForm(b.form) === form);
    if (index < 0) missing.push(form);
    else matched.push({ target: rest.splice(index, 1)[0].id.trim(), form });
  }
  missing.push(...rest.map((b) => cleanForm(b.form)));
  if (missing.length > 0) errors.push(`本文の {{ }} の中と、blanks の語形が一致しません（${[...new Set(missing)].join('、')}）。`);

  const unused = targets.filter((t) => !list.some((b) => b.id.trim() === t.key));
  if (unused.length > 0) errors.push(`使われていない単語があります（${unused.map((t) => `${t.key} ${t.headword}`).join('、')}）。`);

  if (errors.length > 0) return fail(...errors);
  const parts: Part[] = pieces.map((piece, i) => (i % 2 === 1 ? matched[(i - 1) / 2] : piece)).filter((p) => p !== '');
  return { ok: true, parts, translation: translation.normalize('NFC').trim() };
}

/* ---------- 表示 ---------- */

// 改行と、文の終わり（. ! ? の後の空白と大文字）で区切る。「z. B.」や「3. Mai」のような点では区切らない
const SENTENCE_BREAK = /\s*\n\s*|(?<!(?:^|[\s(])\p{L}\.)(?<!\d\.)(?<=[.!?…][“”"«»]?)\s+(?=[\p{Lu}„»«"“])/gu;

/** 本文を1文ずつの行に分ける */
export function sentences(parts: readonly Part[]): Part[][] {
  const full = parts.map((p) => (isBlank(p) ? p.form : p)).join('');
  const breaks = [...full.matchAll(SENTENCE_BREAK)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
  const lines: Part[][] = [[]];
  let offset = 0;
  for (const part of parts) {
    const length = (isBlank(part) ? part.form : part).length;
    const end = offset + length;
    if (isBlank(part)) lines.at(-1)!.push(part);
    else {
      let start = offset;
      for (const cut of breaks) {
        if (cut.to <= offset || cut.from >= end) continue;
        if (cut.from > start) lines.at(-1)!.push(full.slice(start, cut.from));
        // 区切りが次の部品にまたがる場合は、区切りの始まりがある部品で行を改める
        if (cut.from >= offset) lines.push([]);
        start = Math.min(cut.to, end);
      }
      if (end > start) lines.at(-1)!.push(full.slice(start, end));
    }
    offset = end;
  }
  return lines.filter((line) => line.length > 0);
}

export const lineText = (line: readonly Part[]) => line.map((p) => (isBlank(p) ? p.form : p)).join('');

/** 空欄の番号（①②…） */
export const blankNumber = (index: number) => (index < 20 ? String.fromCodePoint(0x2460 + index) : `(${index + 1})`);

/** 単語の選択肢や原形の一覧は、本文の順番が分からないように混ぜる */
export const shuffledTargets = (targets: readonly Target[], random: Random = Math.random) => shuffle(targets, random);

/* ---------- 答え合わせ ---------- */

/** select：単語の選択肢から選ぶ、type：語形を入力する */
export type Mode = 'select' | 'type';

export type BlankGrade = { correct: boolean; note: string };

/** answer は、select では単語のID、type では入力した語形 */
export function gradeBlank(mode: Mode, answer: string, blank: Blank, targets: readonly Target[]): BlankGrade {
  const result = (correct: boolean, note = ''): BlankGrade => ({ correct, note });
  if (mode === 'select') {
    const headword = (key: string) => targets.find((t) => t.key === key)?.headword;
    return result(answer === blank.target || (answer !== '' && headword(answer) === headword(blank.target)));
  }
  const typed = normalizeAnswer(answer);
  const form = normalizeAnswer(blank.form);
  if (typed === form) return result(true);
  if (typed.toLowerCase() === form.toLowerCase()) return result(true, '大文字と小文字の書き方に注意してください。');
  if (typed !== '' && fold(typed) === fold(form)) return result(false, 'ウムラウト（ä ö ü）や ß が違います。');
  return result(false);
}

/** 単語ごとの正誤。空欄が2つある単語は、両方合って正解 */
export function wordResults(blanks: readonly Blank[], grades: readonly BlankGrade[], targets: readonly Target[]) {
  return targets
    .map((target) => {
      const indexes = blanks.flatMap((b, i) => (b.target === target.key ? [i] : []));
      return { target, indexes, correct: indexes.every((i) => grades[i].correct) };
    })
    .filter((r) => r.indexes.length > 0)
    .sort((a, b) => a.indexes[0] - b.indexes[0]);
}

/** 問題の単語が、今の単語帳のどれにあたるか。別の端末で読み込んだ場合は、区分と原形で探す */
export function findWord(target: Target, words: readonly Word[]): Word | undefined {
  const key = entryKey({ category: target.category, fields: { headword: target.headword }, sources: [] });
  return words.find((w) => w.id === target.wordId) ?? words.find((w) => entryKey(w) === key);
}

/* ---------- 保存データの確認（バックアップ用） ---------- */

const isDate = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function isTarget(v: unknown): v is Target {
  return (
    isObject(v) &&
    isText(v.key) &&
    typeof v.wordId === 'string' &&
    CATEGORIES.includes(v.category as Category) &&
    isText(v.headword) &&
    typeof v.meaning === 'string'
  );
}

export function isCloze(v: unknown): v is Cloze {
  if (!isObject(v) || !isText(v.id) || !isDate(v.createdAt) || !LEVELS.includes(v.level as Level)) return false;
  if (!Array.isArray(v.targets) || !v.targets.every(isTarget) || typeof v.translation !== 'string') return false;
  const keys = new Set((v.targets as Target[]).map((t) => t.key));
  return (
    Array.isArray(v.parts) &&
    v.parts.every((p) => typeof p === 'string' || (isObject(p) && isText(p.form) && keys.has(p.target as string))) &&
    v.parts.some((p) => typeof p !== 'string')
  );
}

/** 決まった項目だけを写す */
export function copyCloze(cloze: Cloze): Cloze {
  const { result } = cloze;
  return {
    id: cloze.id,
    createdAt: cloze.createdAt,
    level: cloze.level,
    targets: cloze.targets.map((t) => ({ key: t.key, wordId: t.wordId, category: t.category, headword: t.headword, meaning: t.meaning })),
    parts: cloze.parts.map((p) => (isBlank(p) ? { target: p.target, form: p.form } : p)),
    translation: cloze.translation,
    ...(result && isDate(result.at) && Number.isFinite(result.correct) && Number.isFinite(result.total)
      ? { result: { at: result.at, correct: result.correct, total: result.total } }
      : {}),
  };
}
