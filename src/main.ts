import './style.css';
import { clozeScreen } from './cloze-screen';
import { initInstall, installSection } from './install';
import { initUpdates, offlineStatusText } from './pwa';
import { el } from './dom';
import { importScreen } from './import-screen';
import { requestPersist } from './persist';
import { settingsScreen } from './settings-screen';
import { stopSpeech, unlockSpeechOnTap } from './speech';
import { testScreen } from './test-screen';
import { wordsScreen } from './words-screen';

type Screen = {
  id: string;
  label: string;
  icon: string;
  title: string;
  /** args は「#/words/id/…」の画面名より後ろの部分 */
  render: (args: string[]) => Node[];
};

const screens: Screen[] = [
  { id: 'words', label: '単語帳', icon: '📒', title: '単語帳', render: wordsScreen },
  { id: 'import', label: '取り込み', icon: '📥', title: 'PDF取り込み', render: importScreen },
  {
    id: 'test',
    label: 'テスト',
    icon: '✅',
    title: '単語テスト',
    render: testScreen,
  },
  {
    id: 'cloze',
    label: '長文',
    icon: '📝',
    title: '長文の穴埋め',
    render: clozeScreen,
  },
  {
    id: 'settings',
    label: '設定',
    icon: '⚙️',
    title: '設定',
    render: () => settingsScreen(() => [installSection(), appInfoSection()]),
  },
];

function appInfoSection(): HTMLElement {
  const built = new Date(__BUILD_TIME__).toLocaleString('ja-JP');
  return el('section', { class: 'card' }, [
    el('h2', {}, ['このアプリ']),
    el('dl', {}, [
      el('dt', {}, ['版（ビルド日時）']),
      el('dd', {}, [built]),
      el('dt', {}, ['オフライン対応']),
      el('dd', { 'data-offline': '' }, [offlineStatusText()]),
    ]),
  ]);
}

const screenEl = document.getElementById('screen')!;
const titleEl = document.getElementById('title')!;
const tabsEl = document.getElementById('tabs')!;
const netEl = document.getElementById('net')!;

function currentRoute(): { screen: Screen; args: string[] } {
  const [id, ...args] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  return { screen: screens.find((s) => s.id === id) ?? screens[0], args };
}

function render(): void {
  const { screen: active, args } = currentRoute();
  titleEl.textContent = active.title;
  screenEl.replaceChildren(...active.render(args));
  tabsEl.replaceChildren(
    ...screens.map((s) =>
      el(
        'a',
        {
          href: `#/${s.id}`,
          class: 'tab',
          ...(s === active ? { 'aria-current': 'page' } : {}),
        },
        [el('span', { class: 'tab-icon', 'aria-hidden': 'true' }, [s.icon]), s.label],
      ),
    ),
  );
}

function updateNetworkBadge(): void {
  netEl.hidden = navigator.onLine;
}

window.addEventListener('hashchange', () => {
  stopSpeech();
  render();
  window.scrollTo(0, 0);
});
window.addEventListener('online', updateNetworkBadge);
window.addEventListener('offline', updateNetworkBadge);

void requestPersist();
initInstall(render);
initUpdates();
unlockSpeechOnTap();
updateNetworkBadge();
render();
