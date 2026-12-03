// IndexedDB（ブラウザ内のデータベース）への保存。
// 版を上げるときは onupgradeneeded に追加するだけにして、既存のデータは消さない。
import type { Word } from './model';

const DB_NAME = 'wortschatz';
const DB_VERSION = 1;
const STORE = 'words';

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      // 新しい版のアプリがデータベースを更新できるように、古い接続は閉じる
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

function finished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

export async function getAllWords(): Promise<Word[]> {
  const db = await open();
  const transaction = db.transaction(STORE, 'readonly');
  const request = transaction.objectStore(STORE).getAll();
  await finished(transaction);
  return request.result as Word[];
}

/** 保存されている最新の内容を書き換える。削除されていれば何もせず null を返す */
export async function updateWord(id: string, change: (word: Word) => Word): Promise<Word | null> {
  const db = await open();
  const transaction = db.transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  let result: Word | null = null;
  const request = store.get(id);
  request.onsuccess = () => {
    if (!request.result) return;
    result = change(request.result as Word);
    store.put(result);
  };
  await finished(transaction);
  return result;
}

export async function deleteWord(id: string): Promise<void> {
  const db = await open();
  const transaction = db.transaction(STORE, 'readwrite');
  transaction.objectStore(STORE).delete(id);
  await finished(transaction);
}

/** まとめて保存する。途中で失敗した場合は、どれも保存されない */
export async function putWords(words: readonly Word[]): Promise<void> {
  if (words.length === 0) return;
  const db = await open();
  const transaction = db.transaction(STORE, 'readwrite');
  for (const word of words) transaction.objectStore(STORE).put(word);
  await finished(transaction);
}
