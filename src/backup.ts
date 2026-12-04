// 全データの書き出し・読み込み（画面や保存先には依存しない）
import { copyCloze, isCloze, type Cloze } from './cloze';
import { CATEGORIES, COLUMNS, type Category, type FieldKey, type Fields, type Word } from './model';
import { cleanPrefs, type Prefs } from './prefs';
import { applyPlan, entryKey, planRegistration, type Plan, type RegistrationResult } from './register';

const APP = 'deutsch-wortschatz';
const FORMAT = 1;

export type Backup = {
  app: typeof APP;
  format: number;
  exportedAt: string;
  words: Word[];
  /** 長文の穴埋め問題（この欄がない古いファイルは、0件として読む） */
  clozes: Cloze[];
  settings: Partial<Pick<Prefs, 'voice' | 'rate' | 'autoSpeak' | 'backupDays'>>;
};

/** 書き出す中身。ここに挙げたものだけを入れる */
export function makeBackup(words: readonly Word[], prefs: Prefs, now: string, clozes: readonly Cloze[] = []): Backup {
  return {
    app: APP,
    format: FORMAT,
    exportedAt: now,
    words: words.map(copyWord),
    clozes: clozes.map(copyCloze),
    settings: { voice: prefs.voice, rate: prefs.rate, autoSpeak: prefs.autoSpeak, backupDays: prefs.backupDays },
  };
}

function copyWord(word: Word): Word {
  const fields: Fields = {};
  for (const column of COLUMNS[word.category]) {
    if (column.key === 'source') continue;
    const value = word.fields[column.key];
    if (value !== undefined) fields[column.key as FieldKey] = value;
  }
  return {
    id: word.id,
    category: word.category,
    fields,
    sources: [...word.sources],
    addedAt: word.addedAt,
    updatedAt: word.updatedAt,
    ...(word.weak ? { weak: true, ...(typeof word.streak === 'number' && word.streak > 0 ? { streak: word.streak } : {}) } : {}),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDate = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function isWord(v: unknown): v is Word {
  return (
    isObject(v) &&
    typeof v.id === 'string' &&
    v.id !== '' &&
    CATEGORIES.includes(v.category as Category) &&
    isObject(v.fields) &&
    Object.values(v.fields).every((f) => typeof f === 'string') &&
    typeof v.fields.headword === 'string' &&
    v.fields.headword.trim() !== '' &&
    Array.isArray(v.sources) &&
    v.sources.every((s) => typeof s === 'string') &&
    isDate(v.addedAt) &&
    isDate(v.updatedAt)
  );
}

export type ParsedBackup = { ok: true; backup: Backup } | { ok: false; reason: string };

export function parseBackup(text: string): ParsedBackup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'JSONとして読めないファイルです。' };
  }
  if (!isObject(data) || data.app !== APP) return { ok: false, reason: 'このアプリで書き出したファイルではありません。' };
  if (data.format !== FORMAT) return { ok: false, reason: '新しい版で書き出したファイルです。アプリを更新してから読み込んでください。' };
  if (!isDate(data.exportedAt) || !Array.isArray(data.words)) return { ok: false, reason: 'ファイルの内容が壊れています。' };
  const broken = data.words.findIndex((w) => !isWord(w));
  if (broken >= 0) return { ok: false, reason: `ファイルの${broken + 1}件目の単語が壊れています。` };
  const clozes = data.clozes ?? [];
  if (!Array.isArray(clozes) || !clozes.every(isCloze)) return { ok: false, reason: 'ファイルの長文問題が壊れています。' };
  const { voice, rate, autoSpeak, backupDays } = cleanPrefs(data.settings);
  return {
    ok: true,
    backup: {
      app: APP,
      format: FORMAT,
      exportedAt: data.exportedAt as string,
      words: (data.words as Word[]).map(copyWord),
      clozes: clozes.map(copyCloze),
      settings: JSON.parse(JSON.stringify({ voice, rate, autoSpeak, backupDays })),
    },
  };
}

/** 読み込みは追加方式。今あるデータは消さない */
export const planRestore = (existing: readonly Word[], backup: Backup): Plan => planRegistration(existing, backup.words);

/** この端末にない長文問題。同じIDの問題は、今の内容を残す */
export function newClozes(existing: readonly Cloze[], backup: Backup): Cloze[] {
  const ids = new Set(existing.map((c) => c.id));
  return backup.clozes.filter((c) => !ids.has(c.id));
}

export function applyRestore(
  existing: readonly Word[],
  backup: Backup,
  plan: Plan,
  choices: readonly boolean[],
  now: string,
  newId: () => string,
): RegistrationResult {
  const result = applyPlan(plan, choices, now, newId);
  const saved = new Map(existing.map((w) => [entryKey(w), w]));
  const usedIds = new Set(existing.map((w) => w.id));
  const changed = new Map(result.words.map((w) => [entryKey(w), w]));
  for (const incoming of backup.words) {
    const key = entryKey(incoming);
    const current = saved.get(key);
    let word = changed.get(key);
    if (!current && word) {
      // この端末にない単語は、追加日などもバックアップのまま戻す
      const id = usedIds.has(incoming.id) ? word.id : incoming.id;
      usedIds.add(id);
      word = { ...word, id, addedAt: incoming.addedAt, updatedAt: incoming.updatedAt };
      if (incoming.weak) word.weak = true;
      changed.set(key, word);
    } else if (current && incoming.weak && !current.weak) {
      // 苦手の記録は、どちらかに付いていれば残す
      if (!word) {
        word = { ...current };
        result.updated++;
        result.unchanged--;
      }
      changed.set(key, { ...word, weak: true });
    }
  }
  return { ...result, words: [...changed.values()] };
}

const DAY = 24 * 60 * 60 * 1000;

/** バックアップを促すべきか。一度も書き出していなければ、最初の単語を登録した日から数える */
export function isBackupDue(words: readonly Word[], prefs: Prefs, now: number): boolean {
  if (prefs.backupDays === 0 || words.length === 0) return false;
  const since = prefs.lastBackupAt
    ? Date.parse(prefs.lastBackupAt)
    : Math.min(...words.map((w) => Date.parse(w.addedAt)));
  return now - since >= prefs.backupDays * DAY;
}

export function backupFileName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `wortschatz-backup-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.json`;
}
