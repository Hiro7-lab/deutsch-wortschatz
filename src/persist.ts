// データを自動で消さないようにブラウザへ依頼する（許可されるとは限らない）
export type PersistResult = 'granted' | 'denied' | 'unsupported';

let result: Promise<PersistResult> | null = null;

export function requestPersist(): Promise<PersistResult> {
  result ??= (async (): Promise<PersistResult> => {
    if (!navigator.storage?.persist) return 'unsupported';
    try {
      return (await navigator.storage.persist()) ? 'granted' : 'denied';
    } catch (error) {
      console.error(error);
      return 'denied';
    }
  })();
  return result;
}
