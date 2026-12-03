// 区分・苦手・出典・追加日の絞り込み部品（単語帳の一覧と、テストの出題範囲で使う）
import { el } from './dom';
import { CATEGORIES, CATEGORY_LABEL, type Word } from './model';
import { allDates, allSources, groupValue, sourceGroups, type WordFilter } from './search';
import { button } from './ui';

export function filterControls(words: readonly Word[], filter: WordFilter, onChange: () => void): HTMLElement[] {
  const groups = sourceGroups(words);
  const sources = allSources(words);
  const dates = allDates(words);
  // 削除などで選べなくなった条件は外す
  if (!sources.includes(filter.source) && !groups.some((g) => groupValue(g.group) === filter.source)) filter.source = '';
  if (!dates.includes(filter.date)) filter.date = '';

  const chips = el('div', { class: 'chips' });
  const chip = (label: string, pressed: boolean, onClick: () => void) =>
    button(
      label,
      () => {
        onClick();
        drawChips();
        onChange();
      },
      { class: 'chip', 'aria-pressed': String(pressed) },
    );
  const drawChips = () =>
    chips.replaceChildren(
      ...(['all', ...CATEGORIES] as const).map((value) =>
        chip(value === 'all' ? 'すべて' : CATEGORY_LABEL[value], filter.category === value, () => (filter.category = value)),
      ),
      chip('苦手', filter.weakOnly, () => (filter.weakOnly = !filter.weakOnly)),
    );
  drawChips();

  const option = (value: string, label = value) => el('option', { value }, [label]);
  const select = (label: string, children: HTMLElement[], current: string, set: (value: string) => void) => {
    const node = el('select', { 'aria-label': label }, [option('', `${label}：すべて`), ...children]);
    node.value = current;
    node.addEventListener('change', () => {
      set(node.value);
      onChange();
    });
    return node;
  };

  const sourceOptions: HTMLElement[] = [];
  if (groups.length > 0) {
    sourceOptions.push(
      el(
        'optgroup',
        { label: '「/」の前の数字でまとめる' },
        groups.map((g) => option(groupValue(g.group), `${g.group} まとめて（${g.count}語）`)),
      ),
    );
  }
  sourceOptions.push(el('optgroup', { label: '1つずつ' }, sources.map((s) => option(s))));

  return [
    chips,
    el('div', { class: 'selects' }, [
      select('出典', sourceOptions, filter.source, (v) => (filter.source = v)),
      select('追加日', dates.map((d) => option(d)), filter.date, (v) => (filter.date = v)),
    ]),
  ];
}
