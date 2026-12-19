/**
 * One History entry for each collection, however many times the owner edits it.
 * @req FR:reactor/sweep-driver/config.history.collection
 */
import { parseCollections } from '@xerilium/catalyst-queue/policy';
import type { Note } from './types';

/** The settings that make a collection. */
export const COLLECTION_KEYS: ReadonlySet<string> = new Set(['queue.collections', 'queue.projects', 'queue.collection-icons']);

export interface ConfigChangeLike { key: string; from: string; to: string }

/** What a collection is in this session: new, edited, or gone. */
export type CollectionState = 'created' | 'updated' | 'deleted';

const names = (v: string | undefined) => new Map(parseCollections(v ?? '').map((c) => [c.name.toLowerCase(), c] as const));
const icons = (v: string | undefined) => new Map((v ?? '').split(/[;,]/).flatMap((e) => { const [k = '', i = ''] = e.split('='); return k.trim() ? [[k.trim().toLowerCase(), i.trim()] as const] : []; }));

/**
 * Turns the changes of the collection settings in one save into one note for each collection.
 * A collection that is new in this session says `created` until it is deleted, one the owner edits says `updated`, and `deleted` wins.
 * The detail of what changed stays in `items`, and the setting notes stay in History apart.
 */
export function collectionNotes(changes: ConfigChangeLike[], seen: Map<string, CollectionState>, display: Map<string, string> = new Map()): { notes: Omit<Note, 'at'>[]; rest: ConfigChangeLike[] } {
  const rest = changes.filter((c) => !COLLECTION_KEYS.has(c.key));
  const mine = changes.filter((c) => COLLECTION_KEYS.has(c.key));
  const touched = new Map<string, { name: string; change: 'created' | 'updated' | 'deleted'; items: string[] }>();
  const mark = (name: string, change: 'created' | 'updated' | 'deleted', item: string) => {
    const k = name.toLowerCase();
    // The icons setting keeps the name in lower case; the collections setting has the name as the owner wrote it.
    if (name !== k || !display.has(k)) display.set(k, name);
    name = display.get(k)!;
    const had = touched.get(k);
    touched.set(k, { name: had?.name ?? name, change: had?.change === 'created' && change === 'updated' ? 'created' : change, items: [...(had?.items ?? []), item] });
  };
  for (const c of mine) {
    if (c.key === 'queue.collection-icons') {
      const a = icons(c.from); const b = icons(c.to);
      for (const n of new Set([...a.keys(), ...b.keys()])) if (a.get(n) !== b.get(n)) mark(n, 'updated', `Icon ${b.get(n) ? `set to ${b.get(n)}` : 'cleared'}.`);
      continue;
    }
    const from = names(c.from); const to = names(c.to);
    for (const [k, v] of to) {
      const was = from.get(k);
      if (!was) mark(v.name, 'created', `Matches ${v.match.join(', ') || 'nothing'}.`);
      else if (was.match.join('|') !== v.match.join('|')) mark(v.name, 'updated', `Matches ${v.match.join(', ') || 'nothing'}, was ${was.match.join(', ') || 'nothing'}.`);
    }
    for (const [k, v] of from) if (!to.has(k)) mark(v.name, 'deleted', 'Deleted.');
  }
  const notes: Omit<Note, 'at'>[] = [];
  for (const [k, t] of touched) {
    const before = seen.get(k);
    // New in this session stays `created` through edits; a deletion wins. @req FR:reactor/sweep-driver/config.history.collection
    const state: CollectionState = t.change === 'deleted' ? 'deleted' : before === 'created' && t.change === 'updated' ? 'created' : t.change === 'created' ? 'created' : 'updated';
    if (state === 'deleted') seen.delete(k); else seen.set(k, state);
    notes.push({ key: `collection:${k}`, kind: 'config', text: `${t.name} collection ${state}`, by: 'owner', items: t.items });
  }
  return { notes, rest };
}
