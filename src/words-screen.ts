// 「単語帳」画面：一覧（絞り込み・検索）、詳細、手動での追加・編集・削除
import { isBackupDue } from './backup';
import { conflictView } from './conflict-view';
import { deleteWord, getAllWords, putWords } from './db';
import { el } from './dom';
import { filterControls } from './filter-controls';
import { CATEGORIES, CATEGORY_LABEL, COLUMNS, type Category, type Entry, type FieldKey, type Word } from './model';
import { splitSources } from './pdf/join';
import { normalizeText } from './pdf/parse';
import { getPrefs } from './prefs';
import { applyPlan, entryKey, planRegistration } from './register';
import { emptyFilter, filterWords, localDate } from './search';
import { playButton } from './speech';
import { headwordSpeech } from './speech-text';
import { button, card, errorBox, showMessage } from './ui';
import { weakButton } from './weak-button';
import { cardSections, cardTitle, type CardLine } from './word-card';

// 詳細から戻ったときに同じ状態にするため、絞り込みと表示位置を覚えておく
let filter = emptyFilter();
let listScroll = 0;

export function wordsScreen(args: string[]): Node[] {
  const root = el('div', {}, [el('p', { role: 'status' }, ['読み込み中…'])]);
  void getAllWords()
    .then((words) => {
      if (args[0] === 'new') return showForm(root, null);
      if (args[0] === 'id') {
        const word = words.find((w) => w.id === args[1]);
        if (!word) return root.replaceChildren(card('単語が見つかりません', backLink()));
        return args[2] === 'edit' ? showForm(root, word) : showDetail(root, word, words);
      }
      showList(root, words);
    })
    .catch((error) => {
      console.error(error);
      root.replaceChildren(errorBox('データを読み込めませんでした。アプリを開き直してください。'));
    });
  return [root];
}

const detailHref = (id: string) => `#/words/id/${encodeURIComponent(id)}`;

const backLink = () => el('a', { href: '#/words', class: 'back' }, ['‹ 一覧へ戻る']);

const addLink = () => el('a', { href: '#/words/new', class: 'button' }, ['＋ 手動で追加']);

/* ---------- 一覧 ---------- */

function showList(root: HTMLElement, words: Word[]): void {
  if (words.length === 0) {
    root.replaceChildren(
      card(
        'まだ単語がありません',
        el('p', {}, [el('a', { href: '#/import', class: 'button' }, ['PDFから取り込む'])]),
        el('p', {}, [addLink()]),
        el('p', { class: 'muted' }, ['バックアップがある場合は、「設定」タブから読み込めます。']),
      ),
    );
    return;
  }

  const list = el('div');
  const count = el('p', { class: 'muted', role: 'status' });
  const refresh = () => {
    const found = filterWords(words, filter);
    count.textContent = `${found.length}件を表示（登録 ${words.length}件）`;
    list.replaceChildren(...found.map((word) => wordRow(word, onWeakChange)));
    if (found.length === 0) {
      list.append(
        el('p', {}, [
          filter.weakOnly && !words.some((w) => w.weak)
            ? '苦手の単語はありません。テストで間違えるか、☆を押すと付きます。'
            : '条件に合う単語がありません。',
        ]),
      );
    }
  };

  const onWeakChange = (saved: Word) => {
    words[words.findIndex((w) => w.id === saved.id)] = saved;
    refresh();
  };

  const search = el('input', { type: 'search', placeholder: 'ドイツ語・日本語で検索', 'aria-label': '検索', autocapitalize: 'off', autocorrect: 'off' });
  search.value = filter.query;
  search.addEventListener('input', () => {
    filter.query = search.value;
    refresh();
  });

  const views: Node[] = [];
  if (isBackupDue(words, getPrefs(), Date.now())) {
    const last = getPrefs().lastBackupAt;
    views.push(
      card(
        '⚠ バックアップしてください',
        el('p', {}, [last ? `最後のバックアップは ${localDate(last)} です。` : 'まだ一度もバックアップしていません。']),
        el('p', {}, [el('a', { href: '#/settings', class: 'button' }, ['設定でバックアップする'])]),
      ),
    );
  }
  views.push(
    search,
    ...filterControls(words, filter, () => refresh()),
    el('div', { class: 'list-head' }, [count, addLink()]),
    list,
  );
  refresh();
  root.replaceChildren(...views);
  window.scrollTo(0, listScroll);
}

function wordRow(word: Word, onWeakChange: (word: Word) => void): HTMLElement {
  const link = el('a', { href: detailHref(word.id), class: 'word-link' }, [
    el('span', { class: 'tag' }, [CATEGORY_LABEL[word.category] + (word.weak ? '・苦手' : '')]),
    el('strong', { lang: 'de' }, [word.fields.headword ?? '']),
    el('span', {}, [word.fields.meaning ?? '']),
  ]);
  link.addEventListener('click', () => (listScroll = window.scrollY));
  const row = el('div', { class: 'word-row' }, [link, weakButton(word, onWeakChange, true)]);
  const speech = headwordSpeech(word);
  if (speech) row.append(playButton(speech));
  return row;
}

/* ---------- 詳細 ---------- */

function showDetail(root: HTMLElement, word: Word, words: Word[]): void {
  const speech = headwordSpeech(word);
  const headline = el('div', { class: 'headline' }, [el('h2', { lang: 'de' }, [cardTitle(word)])]);
  if (speech) headline.append(playButton(speech, ''));

  const list = el('dl', { class: 'detail' });
  for (const section of cardSections(word)) {
    list.append(el('dt', {}, [section.label]), el('dd', {}, section.lines.map(cardLine)));
  }

  // 「前」「次」は、一覧の表示（絞り込み・検索）どおりの順。その中にない単語なら、全部の順
  let order = filterWords(words, filter);
  if (!order.some((w) => w.id === word.id)) order = filterWords(words, emptyFilter());
  const at = order.findIndex((w) => w.id === word.id);

  const remove = button(
    'この単語を削除',
    () => {
      if (!confirm(`「${word.fields.headword}」を削除しますか？元に戻せません。`)) return;
      void deleteWord(word.id)
        .then(() => {
          showMessage('削除しました。');
          location.hash = '#/words';
        })
        .catch((error) => {
          console.error(error);
          showMessage('削除できませんでした。');
        });
    },
    { class: 'danger' },
  );

  const weakTag = el('span', { class: 'tag' }, ['苦手']);
  weakTag.hidden = !word.weak;
  const head = el('div', { class: 'word-card-head' }, [
    el('span', { class: 'word-card-category' }, [CATEGORY_LABEL[word.category]]),
    weakTag,
    el('nav', { 'aria-label': '単語の移動' }, [stepLink('← 前', order[at - 1]), stepLink('次 →', order[at + 1])]),
  ]);

  root.replaceChildren(
    backLink(),
    el('section', { class: 'card word-card' }, [head, headline, list]),
    el('div', { class: 'actions' }, [
      weakButton(word, (saved) => (weakTag.hidden = !saved.weak)),
      el('a', { href: `${detailHref(word.id)}/edit`, class: 'button' }, ['編集する']),
      remove,
    ]),
  );
}

/** 前後の単語へのリンク。端では押せない表示にする */
function stepLink(label: string, target: Word | undefined): HTMLElement {
  if (!target) return el('span', { class: 'step', 'aria-disabled': 'true' }, [label]);
  const href = detailHref(target.id);
  const link = el('a', { class: 'step', href }, [label]);
  // 何語も移っても、iPhoneの「戻る」で1語ずつ戻らずに済むように、履歴を増やさない
  link.addEventListener('click', (event) => {
    event.preventDefault();
    location.replace(href);
  });
  return link;
}

function cardLine(line: CardLine): HTMLElement {
  const text = el('span', { class: 'value', ...(line.german ? { lang: 'de' } : {}) }, [line.text]);
  return el('div', { class: 'card-line' }, [text, ...(line.speech ? [playButton(line.speech, '')] : [])]);
}

/* ---------- 追加・編集 ---------- */

function showForm(root: HTMLElement, original: Word | null): void {
  let category: Category = original?.category ?? 'noun';
  // 区分を切り替えても入力が消えないように、列の値をまとめて持つ
  const values: Partial<Record<FieldKey | 'source', string>> = {
    ...original?.fields,
    source: original?.sources.join(', ') ?? '',
  };
  const back = original ? detailHref(original.id) : '#/words';

  const draw = (error?: string) => {
    const form = el('div', { class: 'editor' });
    for (const column of COLUMNS[category]) {
      const value = values[column.key] ?? '';
      const required = column.key === 'headword' || column.key === 'meaning';
      const area = el('textarea', {
        rows: String(Math.max(1, value.split('\n').length, Math.ceil(value.length / 22))),
        autocapitalize: 'off',
        autocorrect: 'off',
        spellcheck: 'false',
      });
      area.value = value;
      area.addEventListener('input', () => (values[column.key] = area.value));
      const hint = column.key === 'source' ? '（複数は「,」で区切る）' : required ? '（必須）' : '';
      form.append(el('label', {}, [el('span', {}, [column.name + hint]), area]));
    }

    const children: Node[] = [];
    if (!original) {
      children.push(
        el(
          'div',
          { class: 'chips' },
          CATEGORIES.map((c) =>
            button(
              CATEGORY_LABEL[c],
              () => {
                category = c;
                draw();
              },
              { class: 'chip', 'aria-pressed': String(category === c) },
            ),
          ),
        ),
      );
    }
    children.push(form);
    if (error) children.push(errorBox(error));
    children.push(
      el('div', { class: 'actions' }, [
        button('保存する', () => void submit(), { class: 'primary' }),
        el('a', { href: back, class: 'button' }, ['やめる']),
      ]),
    );
    root.replaceChildren(card(original ? `${CATEGORY_LABEL[category]}を編集` : '単語を追加', ...children));
  };

  const entry = (): Entry => ({
    category,
    fields: Object.fromEntries(
      COLUMNS[category]
        .filter((c) => c.key !== 'source')
        .map((c) => [c.key, normalizeText(values[c.key] ?? '').trim()]),
    ),
    sources: splitSources(values.source ?? ''),
  });

  const submit = async () => {
    const next = entry();
    if (!next.fields.headword || !next.fields.meaning) {
      const names = COLUMNS[category].filter((c) => c.key === 'headword' || c.key === 'meaning').map((c) => c.name);
      return draw(`${names.join('と')}を入力してください。`);
    }
    try {
      const words = await getAllWords();
      const now = new Date().toISOString();
      if (original) {
        if (words.some((w) => w.id !== original.id && entryKey(w) === entryKey(next))) {
          return draw('同じ区分・原形（見出し語）の単語が別にあるため、保存できません。');
        }
        await putWords([{ ...original, fields: next.fields, sources: next.sources, updatedAt: now }]);
        showMessage('保存しました。');
        location.hash = detailHref(original.id);
        return;
      }
      const plan = planRegistration(words, [next]);
      const register = async (choices: boolean[]) => {
        const result = applyPlan(plan, choices, now, () => crypto.randomUUID());
        await putWords(result.words);
        const existing = words.find((w) => entryKey(w) === entryKey(next));
        showMessage(
          result.added > 0
            ? '追加しました。'
            : result.updated > 0
              ? '同じ単語があったので、1件にまとめました。'
              : '同じ単語がすでにあるため、変更はありません。',
        );
        location.hash = detailHref(existing?.id ?? result.words[0].id);
      };
      if (plan.conflicts.length > 0) {
        root.replaceChildren(conflictView(plan.conflicts, (c) => void register(c).catch(fail), '入力に戻る', () => draw()));
        window.scrollTo(0, 0);
      } else await register([]);
    } catch (error) {
      fail(error);
    }
  };

  const fail = (error: unknown) => {
    console.error(error);
    draw(`保存できませんでした（${(error as Error).message}）。`);
  };

  draw();
}
