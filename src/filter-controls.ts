// 区分・苦手・出典・追加日の絞り込み部品（単語帳の一覧と、テストの出題範囲で使う）
import { el } from './dom';
import { CATEGORIES, CATEGORY_LABEL, type Category, type Word } from './model';
import { allDates, allSources, groupValue, sourceGroups, type WordFilter } from './search';
import { button } from './ui';

type Options = {
  /** 区分の選び方。single：1つだけ（既定）、multi：複数、none：区分を出さない */
  categories?: 'single' | 'multi' | 'none';
};

export function filterControls(words: readonly Word[], filter: WordFilter, onChange: () => void, options: Options = {}): HTMLElement[] {
  const mode = options.categories ?? 'single';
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
  const choose = (category: Category) => {
    if (mode !== 'multi') return void (filter.categories = [category]);
    const next = CATEGORIES.filter((c) => filter.categories.includes(c) !== (c === category));
    // 全部選んだら「すべて」と同じ
    filter.categories = next.length === CATEGORIES.length ? [] : next;
  };
  const categoryChips = () =>
    mode === 'none'
      ? []
      : [
          chip('すべて', filter.categories.length === 0, () => (filter.categories = [])),
          ...CATEGORIES.map((c) => chip(CATEGORY_LABEL[c], filter.categories.includes(c), () => choose(c))),
        ];
  const drawChips = () =>
    chips.replaceChildren(...categoryChips(), chip('苦手', filter.weakOnly, () => (filter.weakOnly = !filter.weakOnly)));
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
