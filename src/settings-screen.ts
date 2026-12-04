// 「設定」画面のうち、発音・データの保存・バックアップ
import { applyRestore, backupFileName, makeBackup, newClozes, parseBackup, planRestore, type Backup } from './backup';
import type { Cloze } from './cloze';
import { conflictView } from './conflict-view';
import { getAllClozes, getAllWords, putClozes, putWords } from './db';
import { el } from './dom';
import type { Word } from './model';
import { requestPersist } from './persist';
import { BACKUP_DAY_CHOICES, getPrefs, RATE_MAX, RATE_MIN, setPrefs } from './prefs';
import type { Plan } from './register';
import { localDate } from './search';
import { germanVoices, NO_GERMAN_VOICE, speak, speechSupported, voicesLoaded, watchVoices } from './speech';
import { button, card, errorBox } from './ui';

export function settingsScreen(others: () => Node[]): Node[] {
  const root = el('div');
  const render = (done?: string) => {
    root.replaceChildren(speechSection(), backupSection(root, render, done), storageSection(), ...others());
  };
  render();
  return [root];
}

/* ---------- 発音 ---------- */

function speechSection(): HTMLElement {
  const body = el('div');
  const section = card('発音', body);
  if (!speechSupported()) {
    body.append(errorBox('このブラウザは読み上げに対応していません。'));
    return section;
  }
  let waited = false;
  const draw = () => {
    const voices = germanVoices();
    if (voices.length === 0) {
      body.replaceChildren(
        !voicesLoaded() && !waited
          ? el('p', { role: 'status' }, ['声の一覧を読み込んでいます…'])
          : errorBox(`${NO_GERMAN_VOICE}端末の設定でドイツ語の声を追加してから、アプリを開き直してください。`),
      );
      return;
    }
    const select = el('select', { 'aria-label': '声' }, [
      el('option', { value: '' }, ['自動（おすすめ）']),
      ...voices.map((v) => el('option', { value: v.voiceURI }, [`${v.name}（${v.lang}）`])),
    ]);
    const saved = getPrefs().voice;
    select.value = voices.some((v) => v.voiceURI === saved) ? saved : '';
    select.addEventListener('change', () => {
      setPrefs({ voice: select.value });
      speak('Guten Tag.');
    });

    const rateText = el('span', {}, [`速さ：${getPrefs().rate.toFixed(1)}倍`]);
    const rate = el('input', { type: 'range', min: String(RATE_MIN), max: String(RATE_MAX), step: '0.1', 'aria-label': '速さ' });
    rate.value = String(getPrefs().rate);
    rate.addEventListener('input', () => {
      setPrefs({ rate: Number(rate.value) });
      rateText.textContent = `速さ：${Number(rate.value).toFixed(1)}倍`;
    });

    const auto = el('div', { class: 'chips' });
    const drawAuto = () =>
      auto.replaceChildren(
        ...[true, false].map((value) =>
          button(
            value ? 'オン' : 'オフ',
            () => {
              setPrefs({ autoSpeak: value });
              drawAuto();
            },
            { class: 'chip', 'aria-pressed': String(getPrefs().autoSpeak === value) },
          ),
        ),
      );
    drawAuto();

    body.replaceChildren(
      el('label', { class: 'field' }, [el('span', {}, ['声（ドイツ語）']), select]),
      el('label', { class: 'field' }, [rateText, rate]),
      button('▶ 試しに聞く', () => speak('Guten Tag. Das ist ein Test.')),
      el('p', {}, ['自動で読み上げる']),
      auto,
      el('p', { class: 'muted' }, ['単語の個別ページと、単語の意味のテスト（8択・自己採点）の問題を開いたときに、見出し語を読み上げます。']),
    );
  };
  const stop = watchVoices(() => {
    if (section.isConnected) draw();
    else stop();
  });
  window.setTimeout(() => {
    waited = true;
    // 声がある場合は描き直さない（操作中の部品が入れ替わらないように）
    if (germanVoices().length === 0) draw();
  }, 5000);
  draw();
  return section;
}

/* ---------- バックアップ ---------- */

function backupSection(root: HTMLElement, render: (done?: string) => void, done?: string): HTMLElement {
  const last = getPrefs().lastBackupAt;
  const status = el('p', {}, [`最後の書き出し：${last ? localDate(last) : 'まだありません'}`]);
  const message = el('div');
  if (done) message.append(el('p', { role: 'status', class: 'success' }, [done]));
  const fail = (text: string) => message.replaceChildren(errorBox(text));

  // 共有画面はタップした直後でないと開けないので、データは先に読み込んでおく
  let data: Data | null = null;
  const exportButton = button('バックアップを書き出す', () => data && exportBackup(data, render, fail), { class: 'primary' });
  exportButton.disabled = true;
  void Promise.all([getAllWords(), getAllClozes()])
    .then(([words, clozes]) => {
      data = { words, clozes };
      exportButton.disabled = words.length + clozes.length === 0;
      exportButton.textContent = `バックアップを書き出す（${countText(words.length, clozes.length)}）`;
    })
    .catch((error) => {
      console.error(error);
      fail('データを読み込めませんでした。');
    });

  const input = el('input', { type: 'file', accept: 'application/json,.json', hidden: '' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) void importBackup(file, root, render).catch((error) => {
      console.error(error);
      fail(`読み込めませんでした（${(error as Error).message}）。`);
    });
  });

  const days = el(
    'select',
    { 'aria-label': 'バックアップのお知らせ' },
    BACKUP_DAY_CHOICES.map((d) => el('option', { value: String(d) }, [d === 0 ? '知らせない' : `${d}日間なければ知らせる`])),
  );
  days.value = String(getPrefs().backupDays);
  days.addEventListener('change', () => setPrefs({ backupDays: Number(days.value) }));

  return card(
    'バックアップ',
    status,
    el('p', { class: 'muted' }, ['単語、長文の問題、設定を1つのファイル（JSON形式）にします。']),
    exportButton,
    el('div', { class: 'actions' }, [button('バックアップを読み込む', () => input.click())]),
    input,
    el('p', { class: 'muted' }, ['読み込んでも今のデータは消えません。ファイルにある単語と問題を追加します。']),
    message,
    el('label', { class: 'field' }, [el('span', {}, ['お知らせ（単語帳の画面に出ます）']), days]),
  );
}

type Data = { words: Word[]; clozes: Cloze[] };

const countText = (words: number, clozes: number) => (clozes === 0 ? `${words}件` : `単語${words}件・長文${clozes}件`);

function exportBackup({ words, clozes }: Data, render: (done?: string) => void, fail: (text: string) => void): void {
  const now = new Date();
  const text = JSON.stringify(makeBackup(words, getPrefs(), now.toISOString(), clozes), null, 1);
  const file = new File([text], backupFileName(now), { type: 'application/json' });
  const finish = (how: string) => {
    setPrefs({ lastBackupAt: now.toISOString() });
    render(`${countText(words.length, clozes.length)}を書き出しました。${how}`);
  };
  const download = () => {
    const url = URL.createObjectURL(file);
    el('a', { href: url, download: file.name }).click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    finish(`ダウンロードしたファイル：${file.name}`);
  };
  // iPhoneでは共有画面から「ファイルに保存」する
  if (navigator.canShare?.({ files: [file] })) {
    navigator.share({ files: [file] }).then(
      () => finish(`ファイル名：${file.name}`),
      (error: Error) => {
        if (error.name === 'AbortError') fail('書き出しを中止しました。');
        else {
          console.error(error);
          download();
        }
      },
    );
  } else download();
}

async function importBackup(file: File, root: HTMLElement, render: (done?: string) => void): Promise<void> {
  const parsed = parseBackup(await file.text());
  if (!parsed.ok) throw new Error(parsed.reason);
  const { backup } = parsed;
  const question = `${localDate(backup.exportedAt)} のバックアップ（${countText(backup.words.length, backup.clozes.length)}）を読み込みます。今のデータは消さずに追加します。よろしいですか？`;
  if (!confirm(question)) return;
  const existing = await getAllWords();
  const plan = planRestore(existing, backup);
  if (plan.conflicts.length === 0) return restore(existing, backup, plan, [], render);
  root.replaceChildren(
    conflictView(
      plan.conflicts,
      (choices) =>
        void restore(existing, backup, plan, choices, render).catch((error) => {
          console.error(error);
          alert(`保存できませんでした（${(error as Error).message}）。`);
        }),
      '読み込みをやめる',
      () => render(),
    ),
  );
  window.scrollTo(0, 0);
}

async function restore(
  existing: Word[],
  backup: Backup,
  plan: Plan,
  choices: boolean[],
  render: (done?: string) => void,
): Promise<void> {
  const result = applyRestore(existing, backup, plan, choices, new Date().toISOString(), () => crypto.randomUUID());
  await putWords(result.words);
  const clozes = newClozes(await getAllClozes(), backup);
  await putClozes(clozes);
  setPrefs({ ...backup.settings, ...(existing.length === 0 ? { lastBackupAt: backup.exportedAt } : {}) });
  const added = backup.clozes.length > 0 ? `長文の問題は ${clozes.length}件を追加しました。` : '';
  render(`読み込みました。追加 ${result.added}件、更新 ${result.updated}件、変更なし ${result.unchanged}件。${added}`);
}

/* ---------- データの保存 ---------- */

function storageSection(): HTMLElement {
  const state = el('dd', { role: 'status' }, ['確認中…']);
  void requestPersist().then((result) => {
    state.textContent = {
      granted: '許可されました',
      denied: '許可されませんでした',
      unsupported: 'このブラウザは対応していません',
    }[result];
  });
  return card(
    'データの保存',
    el('dl', {}, [el('dt', {}, ['データを自動で消さない設定（ブラウザへの依頼の結果）']), state]),
    el('p', { class: 'muted' }, ['単語はこの端末の中に保存します。許可されても消えない保証はないので、ときどきバックアップしてください。']),
  );
}
