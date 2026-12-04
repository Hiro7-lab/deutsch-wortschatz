// 「テスト」画面：テストの種類と出題範囲を選ぶ → 1問ずつ答える → 結果
import {
  answerLabel,
  CONNECT_KINDS,
  connectChoices,
  connectQuestions,
  filledPhrase,
  pickConnect,
  questionKey,
  type ConnectKind,
  type ConnectQuestion,
} from './connect';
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
  shuffle,
  STREAK_TO_CLEAR,
  type Format,
  type Grade,
} from './quiz';
import { loadHistory, markAsked, saveHistory, startRound, type History, type HistoryKind } from './rotation';
import { emptyFilter, filterWords } from './search';
import { playButton, speakAuto } from './speech';
import { germanOnly, headwordSpeech } from './speech-text';
import { button, card, errorBox, showMessage } from './ui';
import { weakButton } from './weak-button';
import { wordCardView } from './word-card-view';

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

type TestKind = 'meaning' | 'connect';

const TEST_KINDS: { id: TestKind; label: string; help: string }[] = [
  { id: 'meaning', label: '単語の意味', help: '単語の意味を答えます' },
  { id: 'connect', label: '接続問題', help: '動詞と前置詞、sich、定型句の結びつきを答えます' },
];

type Session = {
  format: Format;
  words: Word[];
  queue: Word[];
  /** 接続問題のときだけ。queue と同じ順に並ぶ */
  connect: ConnectQuestion[] | null;
  /** 選択式の正解 */
  answer: string;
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
const setup = {
  kind: 'meaning' as TestKind,
  scope: emptyFilter(),
  count: 10,
  format: 'choice' as Format,
  connect: CONNECT_KINDS.map((k) => k.id),
};
let session: Session | null = null;
let root = el('div');

export function testScreen(): Node[] {
  root = el('div');
  if (session) {
    drawSession();
    if (!session.answered) announce(session);
  } else void showSetup();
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

  drawSetup(words);
}

function drawSetup(words: Word[]): void {
  const connect = setup.kind === 'connect';
  // 接続問題の対象は問題の種類で決まるので、区分では絞らない
  const pool = () => filterWords(words, connect ? { ...setup.scope, categories: [] } : setup.scope);
  const questions = () => connectQuestions(pool(), words);
  const selected = () => questions().filter((q) => setup.connect.includes(q.kind));

  const total = el('p', { role: 'status' });
  const start = button('テストを始める', () => (connect ? startConnect(words, selected()) : startSession(words, pool())), {
    class: 'primary',
  });

  const kindRow = el('div', { class: 'chips' });
  const drawKinds = () => {
    const all = questions();
    kindRow.replaceChildren(
      ...CONNECT_KINDS.map((kind) =>
        button(
          `${kind.label}（${all.filter((q) => q.kind === kind.id).length}問）`,
          () => {
            setup.connect = CONNECT_KINDS.map((k) => k.id).filter((id: ConnectKind) => setup.connect.includes(id) !== (id === kind.id));
            update();
          },
          { class: 'chip', 'aria-pressed': String(setup.connect.includes(kind.id)) },
        ),
      ),
    );
  };

  const update = () => {
    if (connect) drawKinds();
    const size = connect ? selected().length : pool().length;
    const count = setup.count === 0 ? size : Math.min(size, setup.count);
    const unit = connect ? '問' : '語';
    total.textContent =
      connect && setup.connect.length === 0
        ? '出す問題を1つ以上選んでください。'
        : size === 0
          ? '条件に合う問題がありません。'
          : `対象：${size}${unit} → ${count}問出します`;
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

  const kindCard = card(
    'テストの種類',
    el(
      'div',
      { class: 'chips' },
      TEST_KINDS.map((k) =>
        button(
          k.label,
          () => {
            setup.kind = k.id;
            drawSetup(words);
          },
          { class: 'chip', 'aria-pressed': String(setup.kind === k.id) },
        ),
      ),
    ),
    el('p', { class: 'muted' }, [TEST_KINDS.find((k) => k.id === setup.kind)!.help]),
  );

  const scope = filterControls(words, setup.scope, () => update(), { categories: connect ? 'none' : 'multi' });
  update();
  root.replaceChildren(
    kindCard,
    card('出題範囲', ...(connect ? [] : [el('p', { class: 'muted' }, ['区分は複数選べます。'])]), ...scope),
    ...(connect ? [card('出す問題（複数選べます）', kindRow)] : []),
    card(
      '問題数',
      choiceRow(
        COUNTS.map((value) => ({ value, label: value === 0 ? '全部' : `${value}問` })),
        () => setup.count,
        (value) => (setup.count = value),
      ),
    ),
    ...(connect
      ? []
      : [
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
        ]),
    total,
    start,
    el('p', { class: 'muted' }, ['苦手の単語を先に出し、残りはまだ出していない単語から順に出します。']),
    el('p', { class: 'muted' }, [
      connect
        ? `接続問題は選択式です。単語帳の「補足」の欄に書かれていることを正解にします（AIは使いません）。定型句は、補足の欄に「Hunger haben は「おなかがすいている」」のような書き方がある場合だけ出ます。苦手の記録は8択と同じです。`
        : `間違えた単語は「苦手」になります。8択と自己採点では${STREAK_TO_CLEAR}回続けて正解すると外れます。記述式では、正解したあとのボタンで外せます。`,
    ]),
  );
}

function startSession(words: Word[], pool: Word[]): void {
  begin(setup.format, words, pickNew('meaning', (history) => pickQuestions(pool, setup.count, history)), null);
}

function startConnect(words: Word[], questions: ConnectQuestion[]): void {
  const picked = pickNew('connect', (history) => pickConnect(questions, setup.count, history));
  begin('choice', words, picked.map((q) => q.word), picked);
}

/** 出題の記録を見て選び、新しいテストの記録を始める */
function pickNew<T>(kind: HistoryKind, pick: (history: History) => T[]): T[] {
  const history = loadHistory(kind);
  const picked = pick(history);
  if (picked.length > 0) startRound(history);
  saveHistory(kind, history);
  return picked;
}

function begin(format: Format, words: Word[], queue: Word[], connect: ConnectQuestion[] | null): void {
  if (queue.length === 0) return;
  session = { format, words, queue, connect, answer: '', index: 0, results: [], choices: [], revealed: false, answered: null, busy: false, draft: '', previous: '' };
  show(session);
}

/** いまの番号の問題を用意して、画面に出す（全部終わっていれば結果） */
function show(s: Session): void {
  const asking = s.index < s.queue.length;
  if (asking) prepare(s);
  drawSession();
  window.scrollTo(0, 0);
  if (asking) announce(s);
}

/** 単語の意味の8択と自己採点では、問題の見出し語を読み上げる（記述式は答えが分かるので読まない。接続問題も読まない） */
function announce(s: Session): void {
  if (s.connect || s.format === 'written' || s.index >= s.queue.length) return;
  const speech = headwordSpeech(s.queue[s.index]);
  if (speech) speakAuto(speech);
}

function prepare(s: Session): void {
  s.revealed = false;
  s.answered = null;
  s.busy = false;
  s.draft = '';
  s.previous = '';
  const word = s.queue[s.index];
  if (s.connect) {
    ({ answer: s.answer, choices: s.choices } = connectChoices(s.connect[s.index], s.words));
    remember('connect', [word.id, questionKey(s.connect[s.index])]);
  } else {
    s.answer = word.fields.meaning ?? '';
    s.choices = s.format === 'choice' ? makeChoices(word, s.words) : [];
    remember('meaning', [word.id]);
  }
}

/** 画面に出した問題を記録する（途中でやめたら、出していない分は記録しない） */
function remember(kind: HistoryKind, keys: string[]): void {
  const history = loadHistory(kind);
  markAsked(history, keys);
  saveHistory(kind, history);
}

/** 保存し直した単語を、出題中の同じ単語すべてに反映する（接続問題では同じ単語が何度か出る） */
function replaceWord(s: Session, saved: Word): void {
  s.queue.forEach((w, i) => {
    if (w.id === saved.id) s.queue[i] = saved;
  });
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
    el('p', {}, [`${s.index + 1} / ${s.queue.length}問・${s.connect ? '接続問題' : FORMATS.find((f) => f.id === s.format)!.label}`]),
    quit,
  ]);

  const question = el('section', { class: 'card' }, [
    el('span', { class: 'tag' }, [CATEGORY_LABEL[word.category] + (word.weak ? '・苦手' : '')]),
  ]);
  if (s.connect) {
    question.append(...connectHeadline(s.connect[s.index]));
  } else if (s.format === 'written') {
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
  if (s.format === 'choice') views.push(...choiceView(s));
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

function connectHeadline(q: ConnectQuestion): Node[] {
  const nodes: Node[] = [];
  if (q.title) {
    const headline = el('div', { class: 'headline' }, [el('h2', { lang: 'de' }, [q.title])]);
    const speech = germanOnly(q.title);
    if (speech) headline.append(playButton(speech));
    nodes.push(headline);
  }
  if (q.prompt) nodes.push(el('p', { class: 'connect-prompt' }, [q.prompt]));
  nodes.push(el('p', {}, [`意味：${q.hint}`]), el('p', { class: 'muted' }, [CONNECT_KINDS.find((k) => k.id === q.kind)!.ask]));
  return nodes;
}

/** 接続問題の答えのあとに出す説明 */
function connectDetail(q: ConnectQuestion, answer: string): Node[] {
  const nodes: Node[] = [el('p', { class: 'muted' }, ['正解'])];
  if (q.kind === 'phrase') {
    const phrase = filledPhrase(q);
    const line = el('div', { class: 'headline' }, [el('h2', { lang: 'de' }, [phrase])]);
    const speech = germanOnly(phrase.replace(/[（(][^）)]*[）)]/g, ' '));
    if (speech) line.append(playButton(speech));
    nodes.push(line);
  } else {
    nodes.push(el('h2', {}, [answer]));
  }
  if (q.answers.length > 1) nodes.push(el('p', {}, [`どちらも使います：${q.answers.map((a) => answerLabel(q, a)).join('、')}`]));
  return nodes;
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
  replaceWord(s, after);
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
  show(s);
}

const redraw = (s: Session) => {
  if (session === s) drawSession();
};

function choiceView(s: Session): Node[] {
  const correct = s.answer;
  // 「わからない」は不正解として記録する。選んだ和訳がないことで区別する
  const gaveUp = s.answered !== null && s.answered.picked === undefined;
  const unknown = button('わからない', () => void record(s, false).then((done) => done && redraw(s)), {
    class: `answer unknown${gaveUp ? ' wrong' : ''}`,
  });
  unknown.disabled = s.answered !== null && !gaveUp;
  const list = el('div', { class: 'answers' }, [
    ...s.choices.map((choice) => {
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
    unknown,
  ]);
  const views: Node[] = [list];
  if (!s.connect && s.choices.length < 8) views.push(el('p', { class: 'muted' }, ['同じ区分に選べる単語が少ないため、選択肢が8つより少なくなっています。']));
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
  const view = wordCardView(word);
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
    view.node,
    el('div', { class: 'actions' }, [
      weakButton(word, (saved) => {
        replaceWord(s, saved);
        view.setWeak(Boolean(saved.weak));
      }),
    ]),
    // 単語のカードが長くても採点できるように、ボタンは画面の下に残す
    el('div', { class: 'next-bar pair' }, [
      button('× できない', () => grade(false), { class: 'answer wrong' }),
      button('○ できた', () => grade(true), { class: 'answer correct' }),
    ]),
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
  if (s.connect) box.append(...connectDetail(s.connect[s.index], s.answer));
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
    // 正解でも不正解でも、その単語の単語帳の内容を出す
    wordCardView(s.queue[s.index]).node,
    el('div', { class: 'actions' }, [
      weakButton(s.queue[s.index], (saved) => {
        replaceWord(s, saved);
        redraw(s);
      }),
      ...(s.connect ? [el('a', { href: `#/words/id/${encodeURIComponent(word.id)}`, class: 'button' }, ['単語帳のページを開く'])] : []),
    ]),
    el('div', { class: 'next-bar' }, [button(last ? '結果を見る' : '次へ', () => next(s), { class: 'primary' })]),
  ];
}

/* ---------- 結果 ---------- */

function drawResult(s: Session): void {
  const right = s.results.filter(Boolean).length;
  const wrong = s.queue.map((_, i) => i).filter((i) => !s.results[i]);
  const rows = wrong.map((i) => {
    const word = s.queue[i];
    const q = s.connect?.[i];
    const detail = !q
      ? (word.fields.meaning ?? '')
      : q.kind === 'phrase'
        ? `${filledPhrase(q)}：${q.hint}`
        : `${q.prompt || 'sich'} → ${q.answers.map((a) => answerLabel(q, a)).join('、')}`;
    const row = el('div', { class: 'word-row' }, [
      el('a', { href: `#/words/id/${encodeURIComponent(word.id)}`, class: 'word-link' }, [
        el('strong', { lang: 'de' }, [word.fields.headword ?? '']),
        el('span', {}, [detail]),
      ]),
      weakButton(word, (saved) => replaceWord(s, saved), true),
    ]);
    const speech = headwordSpeech(word);
    if (speech) row.append(playButton(speech));
    return row;
  });

  const actions = el('div', { class: 'actions' });
  if (wrong.length > 0) {
    actions.append(
      button(
        `${s.connect ? '間違えた問題' : '間違えた単語'}をもう一度（${wrong.length}問）`,
        () => {
          if (s.connect) {
            const again = shuffle(wrong);
            session = { ...s, queue: again.map((i) => s.queue[i]), connect: again.map((i) => s.connect![i]), index: 0, results: [] };
          } else {
            session = { ...s, queue: pickQuestions(wrong.map((i) => s.queue[i]), 0), index: 0, results: [] };
          }
          show(session);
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
    ...(wrong.length > 0 ? [el('p', {}, [s.connect ? '間違えた問題' : '間違えた単語']), ...rows] : [el('p', {}, ['全問正解です。'])]),
    actions,
  );
}
