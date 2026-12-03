import { el } from './dom';

/** Android の Chrome などが出す「インストール可能」の通知（標準の型定義にはない） */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;

export function initInstall(onChange: () => void): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    onChange();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    onChange();
  });
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function installSection(): HTMLElement {
  const section = el('section', { class: 'card' }, [el('h2', {}, ['ホーム画面に追加'])]);

  if (isStandalone()) {
    section.append(el('p', {}, ['✔ ホーム画面のアプリとして開いています。']));
    return section;
  }

  if (deferredPrompt) {
    const button = el('button', { type: 'button', class: 'primary' }, ['ホーム画面に追加する']);
    button.addEventListener('click', async () => {
      const prompt = deferredPrompt;
      if (!prompt) return;
      deferredPrompt = null;
      button.disabled = true;
      await prompt.prompt();
    });
    section.append(button);
  }

  section.append(
    el('h3', {}, ['iPhone（Safari）']),
    el('ol', {}, [
      el('li', {}, ['ページメニューのボタン（…など）から「共有」をタップ（共有ボタンが見えていれば直接タップ）']),
      el('li', {}, ['一覧をスクロールして「ホーム画面に追加」をタップ']),
      el('li', {}, ['「Webアプリとして開く」をオンにする']),
      el('li', {}, ['「追加」をタップ']),
    ]),
    el('h3', {}, ['Android（Chrome）']),
    el('ol', {}, [
      el('li', {}, ['右上の「⋮」をタップ']),
      el('li', {}, ['「ホーム画面に追加」または「アプリをインストール」をタップ']),
      el('li', {}, ['画面の案内に従って追加']),
    ]),
  );
  return section;
}
