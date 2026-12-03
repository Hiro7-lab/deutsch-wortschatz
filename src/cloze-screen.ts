// 「長文」画面：単語を選ぶ → 指示文をコピーしてAIに送る → 返答を貼り付ける → 解く → 答え合わせ
import {
  blankNumber,
  blanksOf,
  buildPrompt,
  findWord,
  fixPrompt,
  gradeBlank,
  isBlank,
  LEVELS,
  lineText,
  makeTargets,
  MAX_WORDS,
  MIN_WORDS,
  parseReply,
  sentences,
  shuffledTargets,
  wordResults,
  type BlankGrade,
  type Cloze,
  type Draft,
  type Level,
  type Mode,
  type Part,
  type Target,
} from './cloze';
import { deleteCloze, getAllClozes, getAllWords, putClozes, updateWord } from './db';
import { el } from './dom';
import { filterControls } from './filter-controls';
import { CATEGORY_LABEL, type Word } from './model';
import { applyAnswer, canAsk, pickQuestions, STREAK_TO_CLEAR } from './quiz';
import { emptyFilter, filterWords, localDate } from './search';
import { playButton, speak, stopSpeech } from './speech';
import { headwordSpeech } from './speech-text';
import { button, card, errorBox, showMessage } from './ui';
import { weakButton } from './weak-button';

const AI_WARNING = 'AIが作った文には誤りがあり得ます。気になる点は辞書などで確かめてください。';
const AUTO_PICK = 7;
const LETTERS = ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ö', 'Ü'];

const clozeHref = (id: string) => `#/cloze/id/${encodeURIComponent(id)}`;
const backLink = () => el('a', { href: '#/cloze', class: 'back' }, ['‹ 長文の一覧へ']);
const warning = () => el('p', { class: 'muted' }, [AI_WARNING]);

export function clozeScreen(args: string[]): Node[] {
  const root = el('div', {}, [el('p', { role: 'status' }, ['読み込み中…'])]);
  const show = async () => {
    if (args[0] === 'new') return showSelect(root, (await getAllWords()).filter(canAsk));
    if (args[0] === 'paste') return showPaste(root);
    const clozes = await getAllClozes();
    if (args[0] === 'id') {
      const cloze = clozes.find((c) => c.id === args[1]);
      if (!cloze) return root.replaceChildren(card('問題が見つかりません', backLink()));
      return showSolve(root, cloze, await getAllWords());
    }
    showHome(root, clozes);
  };
  void show().catch((error) => {
    console.error(error);
    root.replaceChildren(errorBox('データを読み込めませんでした。アプリを開き直してください。'));
  });
  return [root];
}

/* ---------- 作りかけの状態 ---------- */

// AIアプリに切り替えている間にこのアプリが閉じられても続けられるように、端末に保存する
const DRAFT_KEY = 'wortschatz-cloze-draft';

function getDraft(): Draft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Draft | null;
    return draft && LEVELS.includes(draft.level) && Array.isArray(draft.targets) && typeof draft.prompt === 'string' ? draft : null;
  } catch {
    return null;
  }
}

function setDraft(draft: Draft | null): void {
  if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  else localStorage.removeItem(DRAFT_KEY);
}

/** コピーする。できなければ false */
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

/* ---------- 一覧 ---------- */

function showHome(root: HTMLElement, clozes: Cloze[]): void {
  const views: Node[] = [
    card(
      '長文の穴埋め',
      el('p', {}, [`単語帳から${MIN_WORDS}〜${MAX_WORDS}語を選び、AIにドイツ語の文章を作ってもらって、穴埋め問題にします。`]),
      el('a', { href: '#/cloze/new', class: 'button primary-link' }, ['＋ 新しい問題を作る']),
      warning(),
    ),
  ];
  const draft = getDraft();
  if (draft) {
    views.push(
      card(
        '作りかけの問題',
        el('p', { lang: 'de' }, [draft.targets.map((t) => t.headword).join('、')]),
        el('div', { class: 'actions' }, [
          el('a', { href: '#/cloze/paste', class: 'button' }, ['AIの返答を貼り付ける']),
          button('この作りかけをやめる', () => {
            if (!confirm('作りかけの問題をやめますか？')) return;
            setDraft(null);
            showHome(root, clozes);
          }),
        ]),
      ),
    );
  }
  if (clozes.length > 0) {
    views.push(el('p', {}, [`保存した問題（${clozes.length}件）`]));
    const sorted = [...clozes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    views.push(
      ...sorted.map((cloze) => {
        const score = cloze.result ? `前回 ${cloze.result.total}か所中${cloze.result.correct}か所正解` : '未回答';
        return el('div', { class: 'word-row' }, [
          el('a', { href: clozeHref(cloze.id), class: 'word-link' }, [
            el('span', { class: 'tag' }, [`${localDate(cloze.createdAt)}・${cloze.level}・${score}`]),
            el('span', { lang: 'de' }, [cloze.targets.map((t) => t.headword).join('、')]),
          ]),
        ]);
      }),
    );
  }
  root.replaceChildren(...views);
}

/* ---------- 単語を選ぶ ---------- */

// 別の画面に移っても、選んだ内容は残す
const choice = { filter: emptyFilter(), ids: new Set<string>(), level: 'A2' as Level };

function showSelect(root: HTMLElement, words: Word[]): void {
  if (words.length < MIN_WORDS) {
    root.replaceChildren(
      backLink(),
      card('単語が足りません', el('p', {}, [`和訳のある単語が${MIN_WORDS}語以上必要です。`]), el('a', { href: '#/import', class: 'button' }, ['PDFから取り込む'])),
    );
    return;
  }
  const known = new Set(words.map((w) => w.id));
  for (const id of choice.ids) if (!known.has(id)) choice.ids.delete(id);

  const levels = el('div', { class: 'chips' });
  const drawLevels = () =>
    levels.replaceChildren(
      ...LEVELS.map((level) =>
        button(
          level,
          () => {
            choice.level = level;
            drawLevels();
          },
          { class: 'chip', 'aria-pressed': String(choice.level === level) },
        ),
      ),
    );
  drawLevels();

  const list = el('div');
  const found = el('p', { class: 'muted', role: 'status' });
  const selected = el('p', { class: 'selected', lang: 'de' });
  const count = el('strong', { role: 'status' });
  const create = button('指示文を作る', () => createDraft(words), { class: 'primary' });

  const drawBar = () => {
    const chosen = words.filter((w) => choice.ids.has(w.id));
    count.textContent = `選択中 ${chosen.length}語（${MIN_WORDS}〜${MAX_WORDS}語）`;
    selected.textContent = chosen.map((w) => w.fields.headword).join('、');
    create.disabled = chosen.length < MIN_WORDS || chosen.length > MAX_WORDS;
  };

  const row = (word: Word) => {
    const box = el('input', { type: 'checkbox' });
    box.checked = choice.ids.has(word.id);
    box.addEventListener('change', () => {
      if (!box.checked) choice.ids.delete(word.id);
      else if (choice.ids.size >= MAX_WORDS) {
        box.checked = false;
        showMessage(`選べるのは${MAX_WORDS}語までです。`);
      } else choice.ids.add(word.id);
      drawBar();
    });
    return el('label', { class: 'pick' }, [
      box,
      el('span', {}, [
        el('span', { class: 'tag' }, [CATEGORY_LABEL[word.category] + (word.weak ? '・苦手' : '')]),
        el('strong', { lang: 'de' }, [word.fields.headword ?? '']),
        el('span', {}, [word.fields.meaning ?? '']),
      ]),
    ]);
  };

  const refresh = () => {
    const matches = filterWords(words, choice.filter);
    found.textContent = `${matches.length}件を表示`;
    list.replaceChildren(...matches.map(row));
    drawBar();
  };

  const search = el('input', { type: 'search', placeholder: 'ドイツ語・日本語で検索', 'aria-label': '検索', autocapitalize: 'off', autocorrect: 'off' });
  search.value = choice.filter.query;
  search.addEventListener('input', () => {
    choice.filter.query = search.value;
    refresh();
  });

  const auto = button(`おまかせで${AUTO_PICK}語選ぶ（苦手を優先）`, () => {
    const picked = pickQuestions(filterWords(words, choice.filter), AUTO_PICK);
    if (picked.length < MIN_WORDS) return showMessage(`今の条件に合う単語が${MIN_WORDS}語未満です。`);
    choice.ids = new Set(picked.map((w) => w.id));
    refresh();
  });
  const clear = button('選択を解除', () => {
    choice.ids.clear();
    refresh();
  });

  const filters = filterControls(words, choice.filter, refresh);
  refresh();
  root.replaceChildren(
    backLink(),
    card('難易度', levels),
    card('使う単語を選ぶ', search, ...filters, el('div', { class: 'actions' }, [auto, clear])),
    found,
    list,
    el('div', { class: 'next-bar pick-bar' }, [count, selected, create]),
  );
}

function createDraft(words: Word[]): void {
  if (getDraft() && !confirm('作りかけの問題があります。新しい内容に置き換えますか？')) return;
  const targets = makeTargets(words.filter((w) => choice.ids.has(w.id)));
  setDraft({ level: choice.level, targets, prompt: buildPrompt(choice.level, targets, words) });
  location.hash = '#/cloze/paste';
}

/* ---------- 指示文のコピーと、返答の貼り付け ---------- */

// 貼り付けた返答は、画面を切り替えても残す
let pasted = '';

function showPaste(root: HTMLElement): void {
  const draft = getDraft();
  if (!draft) {
    root.replaceChildren(backLink(), card('作りかけの問題がありません', el('a', { href: '#/cloze/new', class: 'button' }, ['単語を選ぶ'])));
    return;
  }

  const preview = el('textarea', { rows: '12', readonly: '', 'aria-label': '指示文' });
  preview.value = draft.prompt;
  const details = el('details', { class: 'prompt' }, [el('summary', {}, ['指示文の中身を見る']), preview]);
  const copied = el('p', { role: 'status' });
  const copyPrompt = button(
    '指示文をコピー',
    () =>
      void copy(draft.prompt).then((ok) => {
        if (ok) copied.textContent = '✓ コピーしました。';
        else {
          details.open = true;
          preview.select();
          copied.textContent = '自動でコピーできませんでした。下の指示文を長押しして、すべて選んでコピーしてください。';
        }
      }),
    { class: 'primary' },
  );

  const reply = el('textarea', { rows: '8', 'aria-label': 'AIの返答', placeholder: 'ここにAIの返答を貼り付けます', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  reply.value = pasted;
  reply.addEventListener('input', () => (pasted = reply.value));
  const paste = button('クリップボードから貼り付ける', () => {
    const manual = () => showMessage('貼り付けられませんでした。入力欄を長押しして「ペースト」を選んでください。');
    if (!navigator.clipboard?.readText) return manual();
    navigator.clipboard.readText().then(
      (text) => {
        if (!text) return manual();
        reply.value = pasted = text;
      },
      manual,
    );
  });

  const problems = el('div');
  const make = button('問題にする', () => {
    problems.replaceChildren();
    const parsed = parseReply(reply.value, draft.targets);
    if (!parsed.ok) {
      problems.replaceChildren(
        el('div', { class: 'error', role: 'alert' }, [
          el('p', {}, ['この返答は問題にできませんでした。']),
          el('ul', {}, parsed.errors.map((e) => el('li', {}, [e]))),
        ]),
        el('p', {}, ['下の文をコピーしてAIの同じ会話に送り、新しい返答を貼り付けてください。']),
        button('作り直しを頼む文をコピー', () => {
          void copy(fixPrompt(parsed.errors)).then((ok) => {
            if (!ok) return showMessage('コピーできませんでした。');
            showMessage('コピーしました。AIの会話に貼り付けて送ってください。');
            reply.value = pasted = '';
          });
        }),
      );
      problems.scrollIntoView({ block: 'nearest' });
      return;
    }
    const cloze: Cloze = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      level: draft.level,
      targets: draft.targets,
      parts: parsed.parts,
      translation: parsed.translation,
    };
    make.disabled = true;
    putClozes([cloze]).then(
      () => {
        setDraft(null);
        pasted = '';
        choice.ids.clear();
        location.hash = clozeHref(cloze.id);
      },
      (error: Error) => {
        console.error(error);
        make.disabled = false;
        showMessage('保存できませんでした。');
      },
    );
  }, { class: 'primary' });

  root.replaceChildren(
    backLink(),
    card(
      '① 指示文をコピーする',
      el('p', { class: 'muted' }, [`難易度 ${draft.level}・${draft.targets.length}語`]),
      el('p', { lang: 'de' }, [draft.targets.map((t) => t.headword).join('、')]),
      el('p', { class: 'notice-text' }, [
        '指示文（選んだ単語の内容を含みます）は、貼り付けた先のAIサービスに送られます。AIサービス（特に無料のもの）では、送った内容がサービスの改善に使われたり、担当者に読まれたりすることがあります。個人情報は書き足さないでください。',
      ]),
      copyPrompt,
      copied,
      details,
    ),
    card(
      '② AIに作ってもらう',
      el('ol', {}, [
        el('li', {}, ['AIアプリ（Geminiアプリなど）を開く']),
        el('li', {}, ['新しい会話の入力欄に貼り付けて送る']),
        el('li', {}, ['返答の枠（コードブロック）の「コピー」を押す']),
        el('li', {}, ['このアプリに戻る']),
      ]),
    ),
    card('③ 返答を貼り付ける', el('div', { class: 'actions' }, [paste]), reply, el('div', { class: 'actions' }, [make]), problems),
    warning(),
  );
}

/* ---------- 解く ---------- */

type Graded = { grades: BlankGrade[]; answers: string[]; notes: Map<string, string> };

type Attempt = {
  /** 空欄ごとの答え。方式ごとに分けて持つ */
  select: string[];
  type: string[];
  /** 選択肢と原形の一覧の順番 */
  order: Target[];
  active: number;
  mode: Mode;
  graded: Graded | null;
};

// 途中の答えは、画面を切り替えても残す
const attempts = new Map<string, Attempt>();
let preferredMode: Mode = 'select';

function newAttempt(cloze: Cloze): Attempt {
  const empty = () => blanksOf(cloze.parts).map(() => '');
  return { select: empty(), type: empty(), order: shuffledTargets(cloze.targets), active: 0, mode: preferredMode, graded: null };
}

function showSolve(root: HTMLElement, cloze: Cloze, words: Word[]): void {
  const attempt = attempts.get(cloze.id) ?? newAttempt(cloze);
  attempts.set(cloze.id, attempt);
  const redraw = () => showSolve(root, cloze, words);

  const remove = button(
    'この問題を削除',
    () => {
      if (!confirm('この問題を削除しますか？単語帳の単語は消えません。')) return;
      deleteCloze(cloze.id).then(
        () => {
          attempts.delete(cloze.id);
          location.hash = '#/cloze';
        },
        (error: Error) => {
          console.error(error);
          showMessage('削除できませんでした。');
        },
      );
    },
    { class: 'danger' },
  );

  if (attempt.graded) return showGraded(root, cloze, words, attempt.graded, remove, redraw);

  const blanks = blanksOf(cloze.parts);
  const modes = el(
    'div',
    { class: 'chips' },
    (['select', 'type'] as const).map((mode) =>
      button(
        mode === 'select' ? '単語を選ぶ' : '語形を入力',
        () => {
          attempt.mode = preferredMode = mode;
          redraw();
        },
        { class: 'chip', 'aria-pressed': String(attempt.mode === mode) },
      ),
    ),
  );

  const submit = button('答え合わせ', () => void grade(cloze, attempt, submit).then((done) => {
    if (!done || !root.isConnected) return;
    void getAllWords().then((latest) => {
      words = latest;
      redraw();
      window.scrollTo(0, 0);
    });
  }), { class: 'primary' });

  const body = attempt.mode === 'select' ? selectBody(cloze, attempt) : typeBody(cloze, attempt);
  root.replaceChildren(
    backLink(),
    el('p', { class: 'muted' }, [`難易度 ${cloze.level}・空欄 ${blanks.length}か所`]),
    modes,
    warning(),
    ...body,
    el('div', { class: 'actions' }, [submit, remove]),
  );
}

/** 本文を1文ずつ並べ、空欄の部分は gap で作る */
function textCard(cloze: Cloze, gap: (index: number) => Node): { node: HTMLElement; lines: HTMLElement[] } {
  const blanks = blanksOf(cloze.parts);
  const lines = sentences(cloze.parts).map((line) =>
    el(
      'p',
      { class: 'line', lang: 'de' },
      line.map((part: Part) => (isBlank(part) ? gap(blanks.indexOf(part)) : part)),
    ),
  );
  return { node: el('section', { class: 'card text' }, lines), lines };
}

function selectBody(cloze: Cloze, attempt: Attempt): Node[] {
  const answers = attempt.select;
  const gaps: HTMLButtonElement[] = [];
  const headword = (key: string) => cloze.targets.find((t) => t.key === key)?.headword ?? '';
  const draw = () =>
    gaps.forEach((node, i) => {
      node.textContent = `${blankNumber(i)} ${answers[i] ? headword(answers[i]) : '＿＿'}`;
      node.setAttribute('aria-pressed', String(attempt.active === i));
    });
  const text = textCard(cloze, (index) => {
    const node = button('', () => {
      attempt.active = index;
      draw();
    }, { class: 'gap' });
    gaps[index] = node;
    return node;
  });

  /** 入れたら、次の空いている空欄に移る */
  const put = (key: string) => {
    answers[attempt.active] = key;
    if (key) {
      for (let step = 1; step < answers.length; step++) {
        const next = (attempt.active + step) % answers.length;
        if (!answers[next]) {
          attempt.active = next;
          break;
        }
      }
    }
    draw();
    gaps[attempt.active].scrollIntoView({ block: 'nearest' });
  };

  const bank = el('div', { class: 'next-bar bank' }, [
    el('div', { class: 'chips' }, [
      ...attempt.order.map((t) => button(t.headword, () => put(t.key), { class: 'chip', lang: 'de' })),
      button('消す', () => put(''), { class: 'chip' }),
    ]),
  ]);
  draw();
  return [el('p', { class: 'muted' }, ['空欄をタップしてから、下の単語を選びます。同じ単語を2回選ぶこともできます。']), text.node, bank];
}

function typeBody(cloze: Cloze, attempt: Attempt): Node[] {
  const answers = attempt.type;
  const inputs: HTMLInputElement[] = [];
  let focused: HTMLInputElement | null = null;

  const letters = el(
    'div',
    { class: 'letters' },
    LETTERS.map((letter) => {
      const key = button(letter, () => {
        if (!focused) return;
        focused.setRangeText(letter, focused.selectionStart ?? focused.value.length, focused.selectionEnd ?? focused.value.length, 'end');
        focused.dispatchEvent(new Event('input'));
        focused.focus();
      });
      // ボタンを押してもキーボードが閉じないようにする
      key.addEventListener('mousedown', (event) => event.preventDefault());
      return key;
    }),
  );

  const text = textCard(cloze, (index) => {
    const input = el('input', {
      type: 'text',
      class: 'gap',
      lang: 'de',
      'aria-label': `空欄${index + 1}`,
      autocapitalize: 'off',
      autocorrect: 'off',
      autocomplete: 'off',
      spellcheck: 'false',
      enterkeyhint: 'next',
    });
    const fit = () => (input.style.width = `${Math.max(7, input.value.length + 3)}ch`);
    input.value = answers[index];
    fit();
    input.addEventListener('input', () => {
      answers[index] = input.value;
      fit();
    });
    input.addEventListener('focus', () => {
      focused = input;
      // キーボードに隠れないように、入力中の文のすぐ下に出す
      input.closest('p')!.after(letters);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      if (inputs[index + 1]) inputs[index + 1].focus();
      else input.blur();
    });
    inputs[index] = input;
    return el('span', { class: 'gap-box' }, [el('span', { class: 'gap-number' }, [blankNumber(index)]), input]);
  });

  return [
    card('使う単語（原形）', el('p', { lang: 'de' }, [attempt.order.map((t) => t.headword).join('、')])),
    el('p', { class: 'muted' }, ['本文に合う形で入力してください。分かれる動詞は、空欄が2つになります。']),
    text.node,
  ];
}

/** 答え合わせをして、苦手を記録する */
async function grade(cloze: Cloze, attempt: Attempt, submit: HTMLButtonElement): Promise<boolean> {
  const blanks = blanksOf(cloze.parts);
  const answers = [...attempt[attempt.mode]];
  const empty = answers.filter((a) => a.trim() === '').length;
  if (empty > 0 && !confirm(`答えていない空欄が${empty}か所あります。このまま答え合わせしますか？`)) return false;
  submit.disabled = true;
  const grades = blanks.map((blank, i) => gradeBlank(attempt.mode, answers[i], blank, cloze.targets));

  const notes = new Map<string, string>();
  try {
    const words = await getAllWords();
    for (const { target, correct } of wordResults(blanks, grades, cloze.targets)) {
      const word = findWord(target, words);
      if (!word) {
        notes.set(target.key, '単語帳にないため、苦手には記録しません。');
        continue;
      }
      const after = await updateWord(word.id, (saved) => applyAnswer(saved, correct, 'choice'));
      if (!correct) notes.set(target.key, '苦手に記録しました。');
      else if (word.weak && !after?.weak) notes.set(target.key, `${STREAK_TO_CLEAR}回続けて正解したので、苦手を外しました。`);
      else if (after?.weak) notes.set(target.key, `苦手：あと${STREAK_TO_CLEAR - (after.streak ?? 0)}回続けて正解すると外れます。`);
    }
    const result = { at: new Date().toISOString(), correct: grades.filter((g) => g.correct).length, total: grades.length };
    cloze.result = result;
    await putClozes([cloze]);
  } catch (error) {
    console.error(error);
    showMessage('結果を保存できませんでした。');
  }
  attempt.graded = { grades, answers, notes };
  return true;
}

/* ---------- 答え合わせ ---------- */

function showGraded(root: HTMLElement, cloze: Cloze, words: Word[], graded: Graded, remove: HTMLButtonElement, redraw: () => void): void {
  const blanks = blanksOf(cloze.parts);
  const { grades, answers, notes } = graded;
  const attempt = attempts.get(cloze.id)!;
  const right = grades.filter((g) => g.correct).length;
  const all = right === grades.length;
  const shown = (answer: string) => (attempt.mode === 'select' ? (cloze.targets.find((t) => t.key === answer)?.headword ?? '') : answer.trim());

  const text = textCard(cloze, (index) =>
    el('span', { class: `filled ${grades[index].correct ? 'correct' : 'wrong'}` }, [
      `${blankNumber(index)}${grades[index].correct ? '○' : '×'} ${blanks[index].form}`,
    ]),
  );
  const playing = el('p', { class: 'muted', role: 'status' });
  const fullText = sentences(cloze.parts).map(lineText).join('\n');
  const speech = el('div', { class: 'pair read-all' }, [
    button('▶ 全文を読み上げる', () => speak(fullText, (status) => (playing.textContent = status))),
    button('■ 停止', () => stopSpeech()),
  ]);
  text.node.prepend(el('h2', {}, ['本文（正解を入れた形）']));
  text.node.append(speech, playing);

  const cards = wordResults(blanks, grades, cloze.targets).map(({ target, indexes, correct }) => {
    const word = findWord(target, words);
    const headline = el('div', { class: 'headline' }, [el('h2', { lang: 'de' }, [`${correct ? '○' : '×'} ${target.headword}`])]);
    const reading = word ? headwordSpeech(word) : '';
    if (reading) headline.append(playButton(reading));
    const box = el('section', { class: `card verdict ${correct ? 'correct' : 'wrong'}` }, [
      el('span', { class: 'tag' }, ['原形']),
      headline,
      el('p', {}, [`意味：${target.meaning}`]),
      ...indexes.flatMap((i) => {
        const lines = [el('p', {}, [`${blankNumber(i)} ${grades[i].correct ? '○' : '×'} 正解：`, el('strong', { lang: 'de' }, [blanks[i].form])])];
        if (!grades[i].correct) lines.push(el('p', { class: 'muted' }, [`あなたの答え：${shown(answers[i]) || '（なし）'}`]));
        if (grades[i].note) lines.push(el('p', { class: 'muted' }, [grades[i].note]));
        return lines;
      }),
    ]);
    const note = notes.get(target.key);
    if (note) box.append(el('p', {}, [note]));
    if (word) {
      box.append(
        weakButton(word, (saved) => {
          words[words.findIndex((w) => w.id === saved.id)] = saved;
        }),
      );
    }
    return box;
  });

  root.replaceChildren(
    backLink(),
    el('section', { class: `card verdict ${all ? 'correct' : 'wrong'}`, role: 'status' }, [
      el('p', { class: 'score' }, [`${grades.length}か所中 ${right}か所正解`]),
    ]),
    text.node,
    card('全文の日本語訳', el('p', { class: 'translation' }, [cloze.translation])),
    warning(),
    ...cards,
    el('div', { class: 'actions' }, [
      button(
        'もう一度解く',
        () => {
          stopSpeech();
          attempts.set(cloze.id, newAttempt(cloze));
          redraw();
          window.scrollTo(0, 0);
        },
        { class: 'primary' },
      ),
      remove,
    ]),
  );
}
