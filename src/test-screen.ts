// 「テスト」画面：出題範囲と形式を選ぶ → 1問ずつ答える → 結果
import { getAllWords, updateWord } from './db';
import { el } from './dom';
import { filterControls } from './filter-controls';
import { CATEGORY_LABEL, type Word } from './model';
import {
  applyAnswer,
  canAsk,
  gradeWritten,
  makeChoices,
  pickQuestions,
  STREAK_TO_CLEAR,
  type Format,
  type Grade,
} from './quiz';
import { emptyFilter, filterWords } from './search';
import { playButton } from './speech';
import { headwordSpeech } from './speech-text';
import { button, card, errorBox, showMessage } from './ui';
import { weakButton } from './weak-button';

const FORMATS: { id: Format; label: string; help: string }[] = [
  { id: 'choice', label: '8択', help: 'ドイツ語を見て、和訳を8つから選びます' },
  { id: 'self', label: '自己採点', help: 'ドイツ語を見て答えを表示し、「できた／できない」を自分で付けます' },
  { id: 'written', label: '記述式', help: '日本語を見て、ドイツ語を入力します（名詞は冠詞も）' },
];

const COUNTS = [10, 20, 0];

type Answered = {
  correct: boolean;
  note: string;
  /** 8択で選んだ和訳 */
  picked?: string;
  /** 記述式の採点結果と入力 */
  grade?: Grade;
  input?: string;
};

type Session = {
  format: Format;
  words: Word[];
  queue: Word[];
  index: number;
  results: boolean[];
  choices: string[];
  revealed: boolean;
  answered: Answered | null;
  busy: boolean;
  draft: string;
  /** 自己採点で、直前の問題について知らせる一言 */
  previous: string;
};

// 別の画面に移っても、選んだ内容と途中のテストは残す
const setup = { scope: emptyFilter(), count: 10, format: 'choice' as Format };
let session: Session | null = null;
let root = el('div');

export function testScreen(): Node[] {
  root = el('div');
  if (session) drawSession();
  else void showSetup();
  return [root];
}

/* ---------- 出題の設定 ---------- */

async function showSetup(): Promise<void> {
  const target = root;
  target.replaceChildren(el('p', { role: 'status' }, ['読み込み中…']));
  let words: Word[];
  try {
    words = (await getAllWords()).filter(canAsk);
  } catch (error) {
    console.error(error);
    target.replaceChildren(errorBox('データを読み込めませんでした。アプリを開き直してください。'));
    return;
  }
  if (words.length === 0) {
    target.replaceChildren(card('出題できる単語がありません', el('a', { href: '#/import', class: 'button' }, ['PDFから取り込む'])));
    return;
  }

  const total = el('p', { role: 'status' });
  const start = button('テストを始める', () => startSession(words, filterWords(words, setup.scope)), { class: 'primary' });
  const update = () => {
    const size = filterWords(words, setup.scope).length;
    const count = setup.count === 0 ? size : Math.min(size, setup.count);
    total.textContent = size === 0 ? '条件に合う単語がありません。' : `対象：${size}語 → ${count}問出します`;
    start.disabled = size === 0;
  };

  const choiceRow = <T>(items: { value: T; label: string }[], get: () => T, set: (value: T) => void) => {
    const row = el('div', { class: 'chips' });
    const draw = () =>
      row.replaceChildren(
        ...items.map((item) =>
          button(
            item.label,
            () => {
              set(item.value);
              draw();
              update();
            },
            { class: 'chip', 'aria-pressed': String(get() === item.value) },
          ),
        ),
      );
    draw();
    return row;
  };

  const help = el('p', { class: 'muted' });
  const drawHelp = () => (help.textContent = FORMATS.find((f) => f.id === setup.format)!.help);
  drawHelp();

  const scope = filterControls(words, setup.scope, update);
  update();
  target.replaceChildren(
    card('出題範囲', ...scope),
    card(
      '問題数',
      choiceRow(
        COUNTS.map((value) => ({ value, label: value === 0 ? '全部' : `${value}問` })),
        () => setup.count,
        (value) => (setup.count = value),
      ),
    ),
    card(
      '形式',
      choiceRow(
        FORMATS.map((f) => ({ value: f.id, label: f.label })),
        () => setup.format,
        (value) => {
          setup.format = value;
          drawHelp();
        },
      ),
      help,
    ),
    total,
    start,
    el('p', { class: 'muted' }, [
      `間違えた単語は「苦手」になり、優先して出します。8択と自己採点では${STREAK_TO_CLEAR}回続けて正解すると外れます。記述式では、正解したあとのボタンで外せます。`,
    ]),
  );
}

function startSession(words: Word[], pool: Word[]): void {
  const queue = pickQuestions(pool, setup.count);
  if (queue.length === 0) return;
  session = { format: setup.format, words, queue, index: 0, results: [], choices: [], revealed: false, answered: null, busy: false, draft: '', previous: '' };
  prepare(session);
  drawSession();
  window.scrollTo(0, 0);
}

function prepare(s: Session): void {
  s.revealed = false;
  s.answered = null;
  s.busy = false;
  s.draft = '';
  s.previous = '';
  s.choices = s.format === 'choice' ? makeChoices(s.queue[s.index], s.words) : [];
}

/* ---------- 出題 ---------- */

function drawSession(): void {
  const s = session!;
  if (s.index >= s.queue.length) return drawResult(s);
  const word = s.queue[s.index];

  const quit = button('やめる', () => {
    if (!confirm('テストをやめますか？ここまでの結果は記録されています。')) return;
    session = null;
    void showSetup();
  });
  const head = el('div', { class: 'list-head' }, [
    el('p', {}, [`${s.index + 1} / ${s.queue.length}問・${FORMATS.find((f) => f.id === s.format)!.label}`]),
    quit,
  ]);

  const question = el('section', { class: 'card' }, [
    el('span', { class: 'tag' }, [CATEGORY_LABEL[word.category] + (word.weak ? '・苦手' : '')]),
  ]);
  if (s.format === 'written') {
    question.append(
      el('div', { class: 'headline' }, [el('h2', {}, [word.fields.meaning ?? ''])]),
      el('p', { class: 'muted' }, [
        word.category === 'noun' ? '冠詞（der / die / das）を付けて、単数形を入力してください。' : 'ドイツ語（原形・見出し語の形）を入力してください。',
      ]),
    );
  } else {
    question.append(germanHeadline(word));
  }

  const views: Node[] = [head, question];
  if (s.previous) views.splice(1, 0, el('p', { class: 'muted', role: 'status' }, [s.previous]));
  if (s.format === 'choice') views.push(...choiceView(s, word));
  else if (s.format === 'self') views.push(...selfView(s, word));
  else views.push(...writtenView(s, word));
  if (s.answered) views.push(...afterAnswer(s, word));
  root.replaceChildren(...views);
}

function germanHeadline(word: Word): HTMLElement {
  const headline = el('div', { class: 'headline' }, [el('h2', { lang: 'de' }, [word.fields.headword ?? ''])]);
  const speech = headwordSpeech(word);
  if (speech) headline.append(playButton(speech));
  return headline;
}

/** 答えを記録して、画面を描き直す */
async function record(s: Session, correct: boolean, extra: Partial<Answered> = {}): Promise<boolean> {
  if (s.busy || s.answered) return false;
  s.busy = true;
  const before = s.queue[s.index];
  let after = before;
  try {
    after = (await updateWord(before.id, (saved) => applyAnswer(saved, correct, s.format))) ?? before;
  } catch (error) {
    console.error(error);
    showMessage('苦手の記録を保存できませんでした。');
  }
  s.queue[s.index] = after;
  s.results[s.index] = correct;
  let note = '';
  if (!correct) note = '苦手に記録しました。';
  else if (before.weak && !after.weak) note = `${STREAK_TO_CLEAR}回続けて正解したので、苦手を外しました。`;
  else if (after.weak) {
    note =
      s.format === 'written'
        ? '苦手の単語に正解しました。外す場合は、下の「苦手を外す」を押してください。'
        : `苦手：あと${STREAK_TO_CLEAR - (after.streak ?? 0)}回続けて正解すると外れます。`;
  }
  s.answered = { correct, note, ...extra };
  s.busy = false;
  return true;
}

function next(s: Session): void {
  s.index++;
  if (s.index < s.queue.length) prepare(s);
  drawSession();
  window.scrollTo(0, 0);
}

const redraw = (s: Session) => {
  if (session === s) drawSession();
};

function choiceView(s: Session, word: Word): Node[] {
  const correct = word.fields.meaning ?? '';
  const list = el(
    'div',
    { class: 'answers' },
    s.choices.map((choice) => {
      let mark = '';
      let state = '';
      if (s.answered) {
        if (choice === correct) [mark, state] = ['○ ', ' correct'];
        else if (choice === s.answered.picked) [mark, state] = ['× ', ' wrong'];
      }
      const node = button(
        mark + choice,
        () => void record(s, choice === correct, { picked: choice }).then((done) => done && redraw(s)),
        { class: `answer${state}` },
      );
      node.disabled = s.answered !== null && state === '';
      return node;
    }),
  );
  const views: Node[] = [list];
  if (s.choices.length < 8) views.push(el('p', { class: 'muted' }, ['同じ区分に選べる単語が少ないため、選択肢が8つより少なくなっています。']));
  return views;
}

function selfView(s: Session, word: Word): Node[] {
  if (!s.revealed) {
    return [
      button(
        '答えを表示',
        () => {
          s.revealed = true;
          drawSession();
        },
        { class: 'primary' },
      ),
    ];
  }
  // 自分で採点したら、そのまま次の問題へ進む
  const grade = (correct: boolean) =>
    void record(s, correct).then((done) => {
      if (!done || session !== s) return;
      const note = s.answered!.note;
      next(s);
      // お知らせが画面を隠さないように、次の問題の上に出す
      if (note && s.index < s.queue.length) {
        s.previous = `前の問題 ${word.fields.headword}：${note}`;
        drawSession();
      }
    });
  return [
    el('section', { class: 'card' }, [el('p', { class: 'answer-text' }, [word.fields.meaning ?? ''])]),
    el('div', { class: 'pair' }, [
      button('× できない', () => grade(false), { class: 'answer wrong' }),
      button('○ できた', () => grade(true), { class: 'answer correct' }),
    ]),
    el('div', { class: 'actions' }, [weakButton(word, (saved) => (s.queue[s.index] = saved))]),
  ];
}

function writtenView(s: Session, word: Word): Node[] {
  if (s.answered) return [];
  const input = el('input', {
    type: 'text',
    lang: 'de',
    'aria-label': 'ドイツ語の答え',
    autocapitalize: 'off',
    autocorrect: 'off',
    autocomplete: 'off',
    spellcheck: 'false',
    enterkeyhint: 'done',
  });
  input.value = s.draft;
  input.addEventListener('input', () => (s.draft = input.value));

  const letters = el(
    'div',
    { class: 'letters' },
    ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ö', 'Ü'].map((letter) => {
      const key = button(letter, () => {
        input.setRangeText(letter, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, 'end');
        s.draft = input.value;
        input.focus();
      });
      // ボタンを押してもキーボードが閉じないようにする
      key.addEventListener('mousedown', (event) => event.preventDefault());
      return key;
    }),
  );

  const answer = (text: string) => {
    const grade = gradeWritten(text, word, s.words);
    void record(s, grade.correct, { grade, input: text.trim() }).then((done) => {
      if (!done) return;
      redraw(s);
      window.scrollTo(0, 0);
    });
  };
  const form = el('form', { class: 'written' }, [
    input,
    letters,
    el('button', { type: 'submit', class: 'primary' }, ['答え合わせ']),
    button('わからない', () => answer('')),
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (input.value.trim() === '') return showMessage('答えを入力するか、「わからない」を押してください。');
    input.blur();
    answer(input.value);
  });
  return [form];
}

function afterAnswer(s: Session, word: Word): Node[] {
  const { correct, note, grade, input } = s.answered!;
  const box = el('section', { class: `card verdict ${correct ? 'correct' : 'wrong'}`, role: 'status' }, [
    el('h2', {}, [correct ? '○ 正解' : '× 不正解']),
  ]);
  if (grade) {
    const speech = headwordSpeech({ ...word, fields: { ...word.fields, headword: grade.answer } });
    const line = el('div', { class: 'headline' }, [el('h2', { lang: 'de' }, [grade.answer])]);
    if (speech) line.append(playButton(speech));
    box.append(el('p', { class: 'muted' }, ['正解']), line, el('p', {}, [`あなたの答え：${input || '（なし）'}`]));
    if (grade.note) box.append(el('p', {}, [grade.note]));
    if (grade.others.length > 0) box.append(el('p', { class: 'muted' }, [`同じ和訳の単語：${grade.others.join('、')}`]));
  }
  if (note) box.append(el('p', {}, [note]));

  const last = s.index + 1 >= s.queue.length;
  return [
    box,
    el('div', { class: 'actions' }, [
      weakButton(s.queue[s.index], (saved) => {
        s.queue[s.index] = saved;
        redraw(s);
      }),
    ]),
    el('div', { class: 'next-bar' }, [button(last ? '結果を見る' : '次へ', () => next(s), { class: 'primary' })]),
  ];
}

/* ---------- 結果 ---------- */

function drawResult(s: Session): void {
  const right = s.results.filter(Boolean).length;
  const wrong = s.queue.filter((_, i) => !s.results[i]);
  const rows = wrong.map((word) => {
    const row = el('div', { class: 'word-row' }, [
      el('a', { href: `#/words/id/${encodeURIComponent(word.id)}`, class: 'word-link' }, [
        el('strong', { lang: 'de' }, [word.fields.headword ?? '']),
        el('span', {}, [word.fields.meaning ?? '']),
      ]),
      weakButton(word, (saved) => (s.queue[s.queue.findIndex((w) => w.id === saved.id)] = saved), true),
    ]);
    const speech = headwordSpeech(word);
    if (speech) row.append(playButton(speech));
    return row;
  });

  const actions = el('div', { class: 'actions' });
  if (wrong.length > 0) {
    actions.append(
      button(
        `間違えた単語をもう一度（${wrong.length}問）`,
        () => {
          const queue = pickQuestions(s.queue.filter((_, i) => !s.results[i]), 0);
          session = { ...s, queue, index: 0, results: [] };
          prepare(session);
          drawSession();
          window.scrollTo(0, 0);
        },
        { class: 'primary' },
      ),
    );
  }
  actions.append(
    button('出題の設定に戻る', () => {
      session = null;
      void showSetup();
      window.scrollTo(0, 0);
    }),
  );

  root.replaceChildren(
    card('結果', el('p', { class: 'score' }, [`${s.queue.length}問中 ${right}問正解`])),
    ...(wrong.length > 0 ? [el('p', {}, ['間違えた単語']), ...rows] : [el('p', {}, ['全問正解です。'])]),
    actions,
  );
}
