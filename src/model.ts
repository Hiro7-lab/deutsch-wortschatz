export type Category = 'noun' | 'verb' | 'other';

export type FieldKey =
  | 'marker'
  | 'headword'
  | 'gender'
  | 'meaning'
  | 'note'
  | 'past'
  | 'kind'
  | 'present'
  | 'pos';

export type ColumnKey = 'source' | FieldKey;

export type Column = { key: ColumnKey; name: string };

export const CATEGORIES: readonly Category[] = ['noun', 'verb', 'other'];

export const CATEGORY_LABEL: Record<Category, string> = {
  noun: '名詞',
  verb: '動詞',
  other: 'その他',
};

/** 区分ごとの列（PDFの見出し行の列名と同じ。左から順） */
export const COLUMNS: Record<Category, readonly Column[]> = {
  noun: [
    { key: 'source', name: '出典' },
    { key: 'marker', name: 'マーカーの形' },
    { key: 'headword', name: '原形（単数）' },
    { key: 'gender', name: '性' },
    { key: 'meaning', name: '和訳' },
    { key: 'note', name: '複数形・補足' },
  ],
  verb: [
    { key: 'source', name: '出典' },
    { key: 'marker', name: 'マーカーの形' },
    { key: 'headword', name: '原形' },
    { key: 'meaning', name: '和訳' },
    { key: 'past', name: '過去形・過去分詞' },
    { key: 'kind', name: '種類・分離' },
    { key: 'present', name: '現在形' },
    { key: 'note', name: '再帰・格・前置詞・補足' },
  ],
  other: [
    { key: 'source', name: '出典' },
    { key: 'marker', name: 'マーカーの形' },
    { key: 'headword', name: '見出し語' },
    { key: 'pos', name: '品詞・支配格' },
    { key: 'meaning', name: '和訳' },
    { key: 'note', name: '用法・補足' },
  ],
};

export type Fields = Partial<Record<FieldKey, string>>;

export type Entry = {
  category: Category;
  fields: Fields;
  sources: string[];
};

export type Word = Entry & {
  id: string;
  addedAt: string;
  updatedAt: string;
  /** 苦手。テストで間違えるか、手動で付ける */
  weak?: boolean;
  /** 苦手の単語に、続けて正解した回数 */
  streak?: number;
};
