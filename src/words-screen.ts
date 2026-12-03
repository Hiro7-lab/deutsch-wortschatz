// 「単語帳」画面：一覧（絞り込み・検索）、詳細、手動での追加・編集・削除
import { isBackupDue } from './backup';
import { conflictView } from './conflict-view';
import { deleteWord, getAllWords, putWords } from './db';
import { el } from './dom';
import { CATEGORIES, CATEGORY_LABEL, COLUMNS, type Category, type Entry, type FieldKey, type Word } from './model';
import { splitSources } from './pdf/join';
import { normalizeText } from './pdf/parse';
import { getPrefs } from './prefs';
import { applyPlan, entryKey, planRegistration } from './register';
import { allDates, allSources, emptyFilter, filterWords, localDate } from './search';
import { playButton } from './speech';
import { exampleTexts, headwordSpeech, pastSpeech, pluralSpeech } from './speech-text';
import { button, card, errorBox, showMessage } from './ui';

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
        return args[2] === 'edit' ? showForm(root, word) : showDetail(root, word);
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

  const sources = allSources(words);
  const dates = allDates(words);
  if (!sources.includes(filter.source)) filter.source = '';
  if (!dates.includes(filter.date)) filter.date = '';

  const list = el('div');
  const count = el('p', { class: 'muted', role: 'status' });
  const refresh = () => {
    const found = filterWords(words, filter);
    count.textContent = `${found.length}件を表示（登録 ${words.length}件）`;
    list.replaceChildren(...found.map(wordRow));
    if (found.length === 0) {
      list.append(
        el('p', {}, [
          filter.weakOnly && !words.some((w) => w.weak)
            ? '苦手の単語はまだありません。苦手の記録は、テスト（開発の段階4）で付きます。'
            : '条件に合う単語がありません。',
        ]),
      );
    }
  };

  const search = el('input', { type: 'search', placeholder: 'ドイツ語・日本語で検索', 'aria-label': '検索', autocapitalize: 'off', autocorrect: 'off' });
  search.value = filter.query;
  search.addEventListener('input', () => {
    filter.query = search.value;
    refresh();
  });

  const chips = el('div', { class: 'chips' });
  const drawChips = () =>
    chips.replaceChildren(
      ...(['all', ...CATEGORIES] as const).map((value) =>
        button(
          value === 'all' ? 'すべて' : CATEGORY_LABEL[value],
          () => {
            filter.category = value;
            drawChips();
            refresh();
          },
          { class: 'chip', 'aria-pressed': String(filter.category === value) },
        ),
      ),
      button(
        '苦手',
        () => {
          filter.weakOnly = !filter.weakOnly;
          drawChips();
          refresh();
        },
        { class: 'chip', 'aria-pressed': String(filter.weakOnly) },
      ),
    );

  const select = (label: string, values: string[], current: string, onChange: (value: string) => void) => {
    const node = el('select', { 'aria-label': label }, [
      el('option', { value: '' }, [`${label}：すべて`]),
      ...values.map((v) => el('option', { value: v }, [v])),
    ]);
    node.value = current;
    node.addEventListener('change', () => {
      onChange(node.value);
      refresh();
    });
    return node;
  };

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
    chips,
    el('div', { class: 'selects' }, [
      select('出典', sources, filter.source, (v) => (filter.source = v)),
      select('追加日', dates, filter.date, (v) => (filter.date = v)),
    ]),
    el('div', { class: 'list-head' }, [count, addLink()]),
    list,
  );
  drawChips();
  refresh();
  root.replaceChildren(...views);
  window.scrollTo(0, listScroll);
}

function wordRow(word: Word): HTMLElement {
  const link = el('a', { href: detailHref(word.id), class: 'word-link' }, [
    el('span', { class: 'tag' }, [CATEGORY_LABEL[word.category] + (word.weak ? '・苦手' : '')]),
    el('strong', { lang: 'de' }, [word.fields.headword ?? '']),
    el('span', {}, [word.fields.meaning ?? '']),
  ]);
  link.addEventListener('click', () => (listScroll = window.scrollY));
  const row = el('div', { class: 'word-row' }, [link]);
  const speech = headwordSpeech(word);
  if (speech) row.append(playButton(speech));
  return row;
}

/* ---------- 詳細 ---------- */

function showDetail(root: HTMLElement, word: Word): void {
  const headword = headwordSpeech(word);
  const headline = el('div', { class: 'headline' }, [el('h2', { lang: 'de' }, [word.fields.headword ?? ''])]);
  if (headword) headline.append(playButton(headword));

  const list = el('dl', { class: 'detail' });
  for (const column of COLUMNS[word.category]) {
    const value = column.key === 'source' ? word.sources.join(', ') : (word.fields[column.key] ?? '');
    const body = el('dd', {}, [el('span', value ? { class: 'value' } : { class: 'muted' }, [value || '（空欄）'])]);
    if (column.key === 'note') {
      const plural = pluralSpeech(word);
      if (plural) body.append(speechRow('複数形', plural));
      const examples = exampleTexts(word);
      if (examples.length > 0) {
        body.append(el('p', { class: 'muted' }, ['例文・語句（この欄のドイツ語）']), ...examples.map((t) => speechRow('', t)));
      }
    }
    if (column.key === 'past') {
      const past = pastSpeech(word);
      if (past) body.append(speechRow('過去形・過去分詞', past));
    }
    list.append(el('dt', {}, [column.name]), body);
  }
  list.append(el('dt', {}, ['追加日']), el('dd', {}, [localDate(word.addedAt)]));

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

  root.replaceChildren(
    backLink(),
    el('section', { class: 'card' }, [
      el('span', { class: 'tag' }, [CATEGORY_LABEL[word.category] + (word.weak ? '・苦手' : '')]),
      headline,
      list,
    ]),
    el('div', { class: 'actions' }, [
      el('a', { href: `${detailHref(word.id)}/edit`, class: 'button' }, ['編集する']),
      remove,
    ]),
  );
}

function speechRow(label: string, text: string): HTMLElement {
  return el('div', { class: 'speech-row' }, [
    playButton(text),
    el('span', {}, [...(label ? [el('span', { class: 'muted' }, [`${label}：`])] : []), el('span', { lang: 'de' }, [text])]),
  ]);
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
