// 単語1件のカード（単語帳の単語の画面と、テストの答えの下で使う）
import { el } from './dom';
import { CATEGORY_LABEL, type Word } from './model';
import { playButton } from './speech';
import { headwordSpeech } from './speech-text';
import { cardSections, cardTitle, type CardLine } from './word-card';

/** tools は区分名の右に置くもの。setWeak で「苦手」の表示を切り替える */
export function wordCardView(word: Word, ...tools: Node[]): { node: HTMLElement; setWeak: (weak: boolean) => void } {
  const weakTag = el('span', { class: 'tag' }, ['苦手']);
  weakTag.hidden = !word.weak;
  const head = el('div', { class: 'word-card-head' }, [
    el('span', { class: 'word-card-category' }, [CATEGORY_LABEL[word.category]]),
    weakTag,
    ...tools,
  ]);

  const speech = headwordSpeech(word);
  const headline = el('div', { class: 'headline' }, [el('h2', { lang: 'de' }, [cardTitle(word)])]);
  if (speech) headline.append(playButton(speech, ''));

  const list = el('dl', { class: 'detail' });
  for (const section of cardSections(word)) {
    list.append(el('dt', {}, [section.label]), el('dd', {}, section.lines.map(cardLine)));
  }

  return { node: el('section', { class: 'card word-card' }, [head, headline, list]), setWeak: (weak) => (weakTag.hidden = !weak) };
}

function cardLine(line: CardLine): HTMLElement {
  const text = el('span', { class: 'value', ...(line.german ? { lang: 'de' } : {}) }, [line.text]);
  return el('div', { class: 'card-line' }, [text, ...(line.speech ? [playButton(line.speech, '')] : [])]);
}
