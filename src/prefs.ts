// 設定の保存（この端末内だけ）。単語データは IndexedDB、ここは小さな設定だけ
export type Prefs = {
  /** 読み上げの声（voiceURI）。空文字は自動 */
  voice: string;
  rate: number;
  /** 単語の画面と、テストの問題を開いたときに自動で読み上げる */
  autoSpeak: boolean;
  /** この日数バックアップがなければ知らせる。0は知らせない */
  backupDays: number;
  /** 最後に書き出した日時。空文字はまだ一度もない */
  lastBackupAt: string;
};

export const DEFAULT_PREFS: Prefs = { voice: '', rate: 0.9, autoSpeak: true, backupDays: 7, lastBackupAt: '' };

export const RATE_MIN = 0.5;
export const RATE_MAX = 1.5;
export const BACKUP_DAY_CHOICES = [1, 7, 14, 30, 0];

const KEY = 'wortschatz-prefs';

/** 保存されていた値のうち、正しいものだけを採用する */
export function cleanPrefs(value: unknown): Partial<Prefs> {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const result: Partial<Prefs> = {};
  if (typeof v.voice === 'string') result.voice = v.voice;
  if (typeof v.rate === 'number' && v.rate >= RATE_MIN && v.rate <= RATE_MAX) result.rate = v.rate;
  if (typeof v.autoSpeak === 'boolean') result.autoSpeak = v.autoSpeak;
  if (typeof v.backupDays === 'number' &&BACKUP_DAY_CHOICES.includes(v.backupDays)) result.backupDays = v.backupDays;
  if (typeof v.lastBackupAt === 'string') result.lastBackupAt = v.lastBackupAt;
  return result;
}

export function getPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...cleanPrefs(JSON.parse(localStorage.getItem(KEY) ?? '{}')) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function setPrefs(change: Partial<Prefs>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...getPrefs(), ...change }));
  } catch (error) {
    console.error(error);
  }
}
