// 「単語帳」画面。段階2では登録件数だけを表示する
import { getAllWords } from './db';
import { el } from './dom';
import { CATEGORIES, CATEGORY_LABEL } from './model';

export function wordsScreen(): Node[] {
  const body = el('div', {}, [el('p', {}, ['読み込み中…'])]);
  void getAllWords()
    .then((words) => {
      if (words.length === 0) {
        body.replaceChildren(
          el('p', {}, ['まだ単語がありません。']),
          el('p', {}, [el('a', { href: '#/import' }, ['PDFから取り込む'])]),
        );
        return;
      }
      body.replaceChildren(
        el('p', {}, [`登録済み：${words.length}件`]),
        el('ul', {}, CATEGORIES.map((c) => el('li', {}, [`${CATEGORY_LABEL[c]}：${words.filter((w) => w.category === c).length}件`]))),
      );
    })
    .catch((error) => {
      console.error(error);
      body.replaceChildren(el('p', { class: 'error' }, ['データを読み込めませんでした。']));
    });
  return [
    el('section', { class: 'card' }, [
      el('h2', {}, ['登録した単語']),
      body,
      el('p', { class: 'muted' }, ['一覧・検索・発音は段階3で追加します。']),
    ]),
  ];
}
