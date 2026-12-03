// 登録の計画を立てる（保存はしない）。同じ「区分＋原形（見出し語）」は1件にまとめ、出典を足す
import { COLUMNS, type Entry, type Word } from './model';

const clean = (s: string | undefined) => (s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

export function entryKey(entry: Entry): string {
  return `${entry.category}|${clean(entry.fields.headword)}`;
}

/** 出典以外で内容が違う列の名前 */
export function differingColumns(a: Entry, b: Entry): string[] {
  return COLUMNS[a.category]
    .filter((c) => c.key !== 'source' && clean(a.fields[c.key as 'note']) !== clean(b.fields[c.key as 'note']))
    .map((c) => c.name);
}

const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];

export type Conflict = {
  key: string;
  /** 今ある内容（登録済み、または同じPDFで先に出たもの） */
  current: Entry;
  incoming: Entry;
  columns: string[];
};

export type Plan = {
  /** 内容が衝突しない項目。キーごとに1件 */
  items: Map<string, { entry: Entry; existing: Word | null }>;
  conflicts: Conflict[];
};

export function planRegistration(existing: readonly Word[], drafts: readonly Entry[]): Plan {
  const saved = new Map(existing.map((w) => [entryKey(w), w]));
  const items: Plan['items'] = new Map();
  const conflicts: Conflict[] = [];

  for (const draft of drafts) {
    const key = entryKey(draft);
    let item = items.get(key);
    if (!item) {
      const word = saved.get(key) ?? null;
      const base: Entry = word ?? draft;
      item = { entry: { category: base.category, fields: base.fields, sources: [...base.sources] }, existing: word };
      items.set(key, item);
    }
    item.entry.sources = union(item.entry.sources, draft.sources);
    // どちらを残すか選んでもらうのは和訳が違う場合だけ。ほかの列だけが違う場合は今の内容を残す
    if (clean(item.entry.fields.meaning) !== clean(draft.fields.meaning)) {
      const incoming = { category: draft.category, fields: draft.fields, sources: draft.sources };
      const same = conflicts.some((c) => c.key === key && differingColumns(c.incoming, incoming).length === 0);
      if (!same) conflicts.push({ key, current: item.entry, incoming, columns: differingColumns(item.entry, draft) });
    }
  }
  return { items, conflicts };
}

export type RegistrationResult = { words: Word[]; added: number; updated: number; unchanged: number };

/** choices[i] が true なら conflicts[i] の新しい内容を採用する。出典はどちらの場合もまとめる */
export function applyPlan(
  plan: Plan,
  choices: readonly boolean[],
  now: string,
  newId: () => string,
): RegistrationResult {
  const result: RegistrationResult = { words: [], added: 0, updated: 0, unchanged: 0 };
  for (const [key, { entry, existing }] of plan.items) {
    let fields = entry.fields;
    plan.conflicts.forEach((conflict, i) => {
      if (conflict.key === key && choices[i]) fields = conflict.incoming.fields;
    });
    if (!existing) {
      result.words.push({ ...entry, fields, id: newId(), addedAt: now, updatedAt: now });
      result.added++;
    } else if (fields !== existing.fields || entry.sources.length !== existing.sources.length) {
      result.words.push({ ...existing, fields, sources: entry.sources, updatedAt: now });
      result.updated++;
    } else {
      result.unchanged++;
    }
  }
  return result;
}
