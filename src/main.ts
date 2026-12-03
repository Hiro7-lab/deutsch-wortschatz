import './style.css';
import { initInstall, installSection } from './install';
import { initUpdates, offlineStatusText } from './pwa';
import { el } from './dom';

type Screen = {
  id: string;
  label: string;
  icon: string;
  title: string;
  render: () => Node[];
};

const comingSoon = (stage: number, text: string) => () => [
  el('section', { class: 'card' }, [
    el('h2', {}, ['準備中']),
    el('p', {}, [text]),
    el('p', { class: 'muted' }, [`開発の段階${stage}で追加します。`]),
  ]),
];

const screens: Screen[] = [
  {
    id: 'words',
    label: '単語帳',
    icon: '📒',
    title: '単語帳',
    render: comingSoon(3, '登録した単語の一覧・検索・発音をここに表示します。'),
  },
  {
    id: 'import',
    label: '取り込み',
    icon: '📥',
    title: 'PDF取り込み',
    render: comingSoon(2, 'PDFから単語を取り込み、確認してから登録します。'),
  },
  {
    id: 'test',
    label: 'テスト',
    icon: '✅',
    title: '単語テスト',
    render: comingSoon(4, 'ドイツ語から日本語を答えるテストです。'),
  },
  {
    id: 'cloze',
    label: '長文',
    icon: '📝',
    title: '長文の穴埋め',
    render: comingSoon(5, '選んだ単語を使った長文の穴埋め問題です。'),
  },
  {
    id: 'settings',
    label: '設定',
    icon: '⚙️',
    title: '設定',
    render: () => [installSection(), appInfoSection()],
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

function currentScreen(): Screen {
  const id = location.hash.replace(/^#\/?/, '');
  return screens.find((s) => s.id === id) ?? screens[0];
}

function render(): void {
  const active = currentScreen();
  titleEl.textContent = active.title;
  screenEl.replaceChildren(...active.render());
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

window.addEventListener('hashchange', render);
window.addEventListener('online', updateNetworkBadge);
window.addEventListener('offline', updateNetworkBadge);

initInstall(render);
initUpdates();
updateNetworkBadge();
render();
