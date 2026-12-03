import { registerSW } from 'virtual:pwa-register';
import { el } from './dom';

let offlineReady = false;

export function offlineStatusText(): string {
  if (!('serviceWorker' in navigator)) return 'このブラウザは非対応です';
  return offlineReady || navigator.serviceWorker.controller ? '準備できています' : '準備中です';
}

function refreshStatus(): void {
  const node = document.querySelector('[data-offline]');
  if (node) node.textContent = offlineStatusText();
}

function showNotice(text: string, actionLabel: string, action: () => void): void {
  const box = document.getElementById('notice')!;
  const button = el('button', { type: 'button' }, [actionLabel]);
  button.addEventListener('click', () => {
    box.hidden = true;
    action();
  });
  box.replaceChildren(el('span', {}, [text]), button);
  box.hidden = false;
}

/** Service Worker（オフラインでも開けるようにする裏方のプログラム）を登録する */
export function initUpdates(): void {
  const updateSW = registerSW({
    onNeedRefresh() {
      showNotice('新しい版があります。', '更新する', () => void updateSW(true));
    },
    onOfflineReady() {
      offlineReady = true;
      refreshStatus();
      showNotice('オフラインでも開けるようになりました。', '閉じる', () => {});
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      // ホーム画面のアプリは開きっぱなしになりやすいので、戻ってきたときに更新を確認する
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          registration.update().catch(() => {});
        }
      });
    },
  });
  navigator.serviceWorker?.ready.then(refreshStatus);
}
