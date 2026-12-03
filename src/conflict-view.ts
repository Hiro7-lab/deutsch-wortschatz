// 和訳が違う重複を、どちらを残すか選んでもらう画面（PDF取り込み・手動追加・バックアップ読み込みで使う）
import { el } from './dom';
import { CATEGORY_LABEL, COLUMNS, type Entry, type FieldKey } from './model';
import type { Conflict } from './register';
import { button, card, errorBox } from './ui';

let groups = 0;

export function conflictView(
  conflicts: readonly Conflict[],
  onRegister: (choices: boolean[]) => void,
  backLabel: string,
  onBack: () => void,
): HTMLElement {
  const root = el('div');
  const choices: (boolean | null)[] = conflicts.map(() => null);
  const group = ++groups;

  const draw = (error?: string) => {
    const chooseAll = (useNew: boolean) => {
      choices.fill(useNew);
      draw();
    };
    const intro = card(
      `和訳が違う単語：${conflicts.length}件`,
      el('p', {}, [
        '同じ区分・原形（見出し語）で和訳が違います。どちらを残すか選んでください。ほかの列も選んだほうの内容になり、出典はどちらでもまとめます。',
      ]),
      el('div', { class: 'actions' }, [
        button('すべて「今の内容」にする', () => chooseAll(false)),
        button('すべて「新しい内容」にする', () => chooseAll(true)),
      ]),
    );

    const cards = conflicts.map((conflict, i) => {
      const option = (useNew: boolean, label: string, entry: Entry) => {
        const radio = el('input', { type: 'radio', name: `conflict-${group}-${i}` });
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
        if (rest > 0) {
          draw(`まだ選んでいない単語が${rest}件あります。`);
          window.scrollTo(0, 0);
        } else onRegister(choices as boolean[]);
      },
      { class: 'primary' },
    );
    if (error) intro.append(errorBox(error));
    root.replaceChildren(intro, ...cards, el('div', { class: 'actions' }, [register, button(backLabel, onBack)]));
  };

  draw();
  return root;
}
