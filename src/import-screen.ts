// 「取り込み」画面：PDFを選ぶ → 確認して直す → 重複を選ぶ → 登録する
import { getAllWords, putWords } from './db';
import { el } from './dom';
import { CATEGORIES, CATEGORY_LABEL, COLUMNS, type Category, type Entry, type FieldKey } from './model';
import { splitSources } from './pdf/join';
import { checkEntry, normalizeText, parsePages, type CategorySummary, type DraftEntry } from './pdf/parse';
import { applyPlan, planRegistration, type Plan } from './register';

type Row = DraftEntry & { id: number; excluded: boolean };

type Review = {
  fileName: string;
  rows: Row[];
  summary: CategorySummary[];
  warnings: string[];
  filter: 'all' | 'flagged' | Category;
  query: string;
};

type State =
  | { step: 'select'; error?: string; done?: string }
  | { step: 'loading'; message: string }
  | { step: 'review'; review: Review; error?: string }
  | { step: 'conflicts'; review: Review; plan: Plan; choices: (boolean | null)[]; error?: string }
  | { step: 'saving' };

let state: State = { step: 'select' };
const root = el('div');

function setState(next: State, toTop = true): void {
  state = next;
  draw();
  if (toTop && root.isConnected) window.scrollTo(0, 0);
}

export function importScreen(): Node[] {
  draw();
  return [root];
}

function draw(): void {
  switch (state.step) {
    case 'select':
      root.replaceChildren(...selectView(state));
      break;
    case 'loading':
      root.replaceChildren(card('読み取り中', el('p', { 'data-progress': '', role: 'status' }, [state.message])));
      break;
    case 'review':
      root.replaceChildren(...reviewView(state.review, state.error));
      break;
    case 'conflicts':
      root.replaceChildren(...conflictView(state));
      break;
    case 'saving':
      root.replaceChildren(card('登録中', el('p', { role: 'status' }, ['保存しています…'])));
      break;
  }
}

function card(title: string, ...children: Node[]): HTMLElement {
  return el('section', { class: 'card' }, [el('h2', {}, [title]), ...children]);
}

function button(label: string, onClick: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const node = el('button', { type: 'button', ...attrs }, [label]);
  node.addEventListener('click', onClick);
  return node;
}

const errorBox = (text: string) => el('p', { class: 'error', role: 'alert' }, [text]);

function selectView({ error, done }: Extract<State, { step: 'select' }>): Node[] {
  const input = el('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: '' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void readFile(file);
    input.value = '';
  });
  const views: Node[] = [];
  if (done) views.push(card('登録しました', el('p', {}, [done])));
  const section = card(
    'PDFから取り込む',
    el('p', {}, ['単語帳のPDFを選んでください。読み取りはこのスマホの中で行い、PDFは外部に送りません。']),
  );
  if (error) section.append(errorBox(error));
  section.append(button('PDFを追加', () => input.click(), { class: 'primary' }), input);
  views.push(section);
  return views;
}

async function readFile(file: File): Promise<void> {
  setState({ step: 'loading', message: 'PDFを開いています…' });
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    // PDF.js は大きいので、使うときに読み込む
    const { readPdf } = await import('./pdf/browser');
    const { pages, charWidth } = await readPdf(data, (page, total) => {
      const node = root.querySelector('[data-progress]');
      if (node) node.textContent = `${page} / ${total} ページを読み取っています…`;
    });
    const result = parsePages(pages, charWidth);
    if (!result.ok) {
      setState({ step: 'select', error: `登録できません。${result.reason}` });
      return;
    }
    setState({
      step: 'review',
      review: {
        fileName: file.name,
        rows: result.entries.map((e, id) => ({ ...e, id, excluded: false })),
        summary: result.summary,
        warnings: result.warnings,
        filter: 'all',
        query: '',
      },
    });
  } catch (error) {
    console.error(error);
    const name = (error as Error).name;
    const reason =
      name === 'PasswordException'
        ? 'パスワードで保護されたPDFは読み取れません。'
        : name === 'InvalidPDFException'
          ? 'PDFファイルとして読めませんでした。'
          : `読み取り中にエラーが起きました（${(error as Error).message}）。`;
    setState({ step: 'select', error: `登録できません。${reason}` });
  }
}

const isFlagged = (row: Row) => !row.excluded && row.warnings.length > 0;

function summaryTable(review: Review): HTMLElement {
  const rows = review.summary.map((s) => {
    const match = s.expected === null ? '見出しに記載なし' : s.expected === s.found ? '✔ 一致' : '✖ 不一致';
    return el('tr', s.expected !== null && s.expected !== s.found ? { class: 'bad' } : {}, [
      el('th', {}, [CATEGORY_LABEL[s.category]]),
      el('td', {}, [`${s.found}件`]),
      el('td', {}, [s.expected === null ? '－' : `${s.expected}件`]),
      el('td', {}, [match]),
    ]);
  });
  const total = review.summary.reduce((sum, s) => sum + s.found, 0);
  return el('table', { class: 'summary' }, [
    el('thead', {}, [el('tr', {}, ['区分', '読み取り', '見出し', '照合'].map((t) => el('th', {}, [t])))]),
    el('tbody', {}, rows),
    el('tfoot', {}, [el('tr', {}, [el('th', {}, ['計']), el('td', {}, [`${total}件`]), el('td'), el('td')])]),
  ]);
}

function reviewView(review: Review, error?: string): Node[] {
  const list = el('div');
  // 一覧が長いので、登録ボタンは上と下の両方に置く
  const registerButtons = [0, 1].map(() => button('', () => void startRegistration(review), { class: 'primary' }));
  const flaggedText = el('p');

  const refreshCounts = () => {
    const count = review.rows.filter((r) => !r.excluded).length;
    const flagged = review.rows.filter(isFlagged).length;
    for (const node of registerButtons) {
      node.textContent = `${count}件を登録する`;
      node.disabled = count === 0;
    }
    flaggedText.textContent = flagged === 0 ? '要確認の行はありません。' : `⚠ 要確認の行：${flagged}件`;
  };

  const refreshList = () => {
    const query = review.query.trim().toLowerCase();
    const rows = review.rows.filter((row) => {
      if (review.filter === 'flagged' && !isFlagged(row)) return false;
      if (review.filter !== 'all' && review.filter !== 'flagged' && row.category !== review.filter) return false;
      return query === '' || [...Object.values(row.fields), ...row.sources].join('\n').toLowerCase().includes(query);
    });
    // 要確認の行を先頭に出す
    rows.sort((a, b) => Number(isFlagged(b)) - Number(isFlagged(a)) || a.id - b.id);
    list.replaceChildren(
      el('p', { class: 'muted' }, [`${rows.length}件を表示中。行をタップすると全部の列を確認・編集できます。`]),
      ...rows.map((row) => rowView(row, refreshCounts)),
    );
  };

  const filters: [Review['filter'], string][] = [
    ['all', 'すべて'],
    ['flagged', '要確認'],
    ...CATEGORIES.map((c): [Category, string] => [c, CATEGORY_LABEL[c]]),
  ];
  const chips = el('div', { class: 'chips' });
  const drawChips = () =>
    chips.replaceChildren(
      ...filters.map(([value, label]) =>
        button(
          label,
          () => {
            review.filter = value;
            drawChips();
            refreshList();
          },
          { class: 'chip', 'aria-pressed': String(review.filter === value) },
        ),
      ),
    );

  const search = el('input', { type: 'search', placeholder: 'ドイツ語・日本語・出典で検索', 'aria-label': '検索' });
  search.value = review.query;
  search.addEventListener('input', () => {
    review.query = search.value;
    refreshList();
  });

  const discard = button('登録せずに破棄する', () => {
    if (confirm('読み取った内容を破棄しますか？')) setState({ step: 'select' });
  });

  const top = card('読み取り結果の確認', el('p', { class: 'muted' }, [review.fileName]), summaryTable(review), flaggedText);
  for (const warning of review.warnings) top.append(errorBox(warning));
  if (error) top.append(errorBox(error));
  top.append(registerButtons[0]);

  drawChips();
  refreshCounts();
  refreshList();
  return [top, chips, search, list, el('div', { class: 'actions' }, [registerButtons[1], discard])];
}

function rowView(row: Row, onChange: () => void): HTMLElement {
  const details = el('details', { class: 'row' });
  const summary = el('summary');
  const drawSummary = () => {
    summary.replaceChildren(
      el('span', { class: 'tag' }, [CATEGORY_LABEL[row.category]]),
      el('strong', { lang: 'de' }, [row.fields.headword || '（見出しなし）']),
      el('span', {}, [row.fields.meaning ?? '']),
    );
    details.classList.toggle('flagged', isFlagged(row));
    details.classList.toggle('excluded', row.excluded);
    if (isFlagged(row)) summary.append(el('span', { class: 'warn' }, [`⚠ ${row.warnings.join(' ／ ')}`]));
    if (row.excluded) summary.append(el('span', { class: 'warn' }, ['登録しない']));
  };
  drawSummary();
  details.append(summary);
  // 220件分の入力欄を一度に作ると重いので、開いたときに作る
  details.addEventListener('toggle', () => {
    if (details.open && details.children.length === 1) details.append(editor(row, () => (drawSummary(), onChange())));
  });
  return details;
}

function editor(row: Row, onChange: () => void): HTMLElement {
  const form = el('div', { class: 'editor' }, [el('p', { class: 'muted' }, [`PDFの${row.page}ページ`])]);
  for (const column of COLUMNS[row.category]) {
    const value = column.key === 'source' ? row.sources.join(', ') : (row.fields[column.key] ?? '');
    const area = el('textarea', {
      rows: String(Math.max(1, value.split('\n').length, Math.ceil(value.length / 22))),
      autocapitalize: 'off',
      autocorrect: 'off',
      spellcheck: 'false',
    });
    area.value = value;
    area.addEventListener('input', () => {
      if (column.key === 'source') row.sources = splitSources(area.value);
      else row.fields[column.key as FieldKey] = normalizeText(area.value);
      row.warnings = checkEntry(row);
      onChange();
    });
    form.append(el('label', {}, [el('span', {}, [column.name]), area]));
  }
  const confirmButton = button('確認済みにする（⚠を消す）', () => {
    row.warnings = [];
    onChange();
  });
  const excludeButton = button(row.excluded ? '登録する行に戻す' : 'この行は登録しない', () => {
    row.excluded = !row.excluded;
    excludeButton.textContent = row.excluded ? '登録する行に戻す' : 'この行は登録しない';
    onChange();
  });
  form.append(el('div', { class: 'actions' }, [confirmButton, excludeButton]));
  return form;
}

function selectedEntries(review: Review): Entry[] {
  return review.rows
    .filter((r) => !r.excluded)
    .map((r) => ({
      category: r.category,
      fields: Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, v.trim()])),
      sources: r.sources,
    }));
}

async function startRegistration(review: Review): Promise<void> {
  const entries = selectedEntries(review);
  const missing = entries.filter((e) => !e.fields.headword).length;
  if (missing > 0) {
    setState({ step: 'review', review, error: `原形（見出し語）が空欄の行が${missing}件あります。直すか、登録しない行にしてください。` });
    return;
  }
  const flagged = review.rows.filter(isFlagged).length;
  if (flagged > 0 && !confirm(`要確認の行が${flagged}件残っています。このまま登録しますか？`)) return;
  try {
    const plan = planRegistration(await getAllWords(), entries);
    if (plan.conflicts.length > 0) {
      setState({ step: 'conflicts', review, plan, choices: plan.conflicts.map(() => null) });
    } else await save(review, plan, []);
  } catch (error) {
    console.error(error);
    setState({ step: 'review', review, error: `保存できませんでした（${(error as Error).message}）。` });
  }
}

async function save(review: Review, plan: Plan, choices: boolean[]): Promise<void> {
  setState({ step: 'saving' });
  try {
    const result = applyPlan(plan, choices, new Date().toISOString(), () => crypto.randomUUID());
    await putWords(result.words);
    setState({
      step: 'select',
      done: `新しい単語 ${result.added}件、更新（出典の追加など） ${result.updated}件、変更なし ${result.unchanged}件。`,
    });
  } catch (error) {
    console.error(error);
    setState({ step: 'review', review, error: `保存できませんでした（${(error as Error).message}）。` });
  }
}

function conflictView(current: Extract<State, { step: 'conflicts' }>): Node[] {
  const { review, plan, choices, error } = current;
  const intro = card(
    `内容が違う単語：${plan.conflicts.length}件`,
    el('p', {}, ['同じ区分・原形（見出し語）で内容が違います。どちらを残すか選んでください。出典はどちらを選んでもまとめます。']),
    el('div', { class: 'actions' }, [
      button('すべて「今の内容」にする', () => setState({ ...current, choices: choices.map(() => false) }, false)),
      button('すべて「新しい内容」にする', () => setState({ ...current, choices: choices.map(() => true) }, false)),
    ]),
  );
  if (error) intro.append(errorBox(error));

  const cards = plan.conflicts.map((conflict, i) => {
    const option = (useNew: boolean, label: string, entry: Entry) => {
      const radio = el('input', { type: 'radio', name: `conflict-${i}` });
      radio.checked = choices[i] === useNew;
      radio.addEventListener('change', () => {
        choices[i] = useNew;
      });
      const lines = COLUMNS[entry.category]
        .filter((c) => conflict.columns.includes(c.name))
        .map((c) => el('span', { class: 'value' }, [`${c.name}：${entry.fields[c.key as FieldKey] || '（空欄）'}`]));
      return el('label', { class: 'choice' }, [radio, el('span', {}, [el('strong', {}, [label]), ...lines])]);
    };
    return card(
      `${CATEGORY_LABEL[conflict.current.category]}：${conflict.current.fields.headword}`,
      option(false, '今の内容を残す', conflict.current),
      option(true, '新しい内容にする', conflict.incoming),
    );
  });

  const register = button(
    '選んだ内容で登録する',
    () => {
      const rest = choices.filter((c) => c === null).length;
      if (rest > 0) setState({ ...current, error: `まだ選んでいない単語が${rest}件あります。` });
      else void save(review, plan, choices as boolean[]);
    },
    { class: 'primary' },
  );
  const back = button('確認画面に戻る', () => setState({ step: 'review', review }));
  return [intro, ...cards, el('div', { class: 'actions' }, [register, back])];
}
