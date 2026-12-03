// 苦手を手動で付ける・外すボタン
import { updateWord } from './db';
import type { Word } from './model';
import { setWeak } from './quiz';
import { button, showMessage } from './ui';

/** compact は一覧用の★だけの表示 */
export function weakButton(initial: Word, onChange: (word: Word) => void, compact = false): HTMLButtonElement {
  let word = initial;
  const node = button('', () => {
    const weak = !word.weak;
    node.disabled = true;
    void updateWord(word.id, (saved) => setWeak(saved, weak))
      .then((saved) => {
        if (!saved) return showMessage('この単語は削除されています。');
        word = saved;
        draw();
        onChange(saved);
      })
      .catch((error) => {
        console.error(error);
        showMessage('保存できませんでした。');
      })
      .finally(() => (node.disabled = false));
  });
  const draw = () => {
    const action = word.weak ? '苦手を外す' : '苦手にする';
    node.textContent = compact ? (word.weak ? '★' : '☆') : `${word.weak ? '★' : '☆'} ${action}`;
    node.setAttribute('aria-label', `${word.fields.headword}を${action}`);
    node.setAttribute('aria-pressed', String(Boolean(word.weak)));
    node.className = compact ? 'weak compact' : 'weak';
  };
  draw();
  return node;
}
