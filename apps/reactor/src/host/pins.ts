/**
 * Pinned PRs: kept in a file, so they survive a restart. A pinned PR shows only in the Pinned group; its real group stays in `detail.pinnedFrom`.
 * Pinning is no AI and no GitHub call, and the sweep ignores it.
 * @req FR:reactor/actions/pin
 * @req FR:reactor/actions/pin.keep
 * @req FR:reactor/queue/groups.pinned
 * @req FR:reactor/queue/groups.pinned.gone
 */
import { readJsonFile } from './atomic';
import { existsSync, readFileSync } from 'node:fs';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';

interface Pin { key: string; at: string }

export interface Pins {
  list(): Pin[];
  has(key: string): boolean;
  /** Pins or unpins; a pin that exists keeps its time. */
  set(key: string, on: boolean): void;
  /** Unpins each PR that the pinned read of the list answers as merged or closed, when the list is newer than the pin. Answers the keys it unpinned. */
  prune(list: QueueList): string[];
}

const lc = (k: string) => k.toLowerCase();
const keyOf = (r: Pick<QueueRow, 'repo' | 'number'>) => `${r.repo}#${r.number}`;
const MAX = 200;

export function createPins({ file, now = () => new Date() }: { file?: string; now?: () => Date } = {}): Pins {
  const items = new Map<string, Pin>();
  if (file && existsSync(file)) {
    try {
      const x = readJsonFile(file) as { pins?: Pin[] };
      for (const p of x.pins ?? []) if (p && typeof p.key === 'string' && /^[^/\s#]+\/[^/\s#]+#\d+$/.test(p.key) && typeof p.at === 'string') items.set(lc(p.key), p);
    } catch { /* no file yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, pins: [...items.values()] }); } catch { /* the next change saves again */ } } };
  return {
    list: () => [...items.values()].sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key)),
    has: (key) => items.has(lc(key)),
    set(key, on) {
      if (on) { if (!items.has(lc(key)) && items.size < MAX) items.set(lc(key), { key, at: now().toISOString() }); else return; } else if (!items.delete(lc(key))) return;
      save();
    },
    prune(list) {
      if (list.stale || !list.pinStates) return [];
      const at = Date.parse(list.at);
      const states = new Map(Object.entries(list.pinStates).map(([k, v]) => [lc(k), v]));
      const gone = [...items.values()].filter((p) => at > Date.parse(p.at) && ['merged', 'closed'].includes(states.get(lc(p.key)) ?? ''));
      for (const p of gone) items.delete(lc(p.key));
      if (gone.length) save();
      return gone.map((p) => p.key);
    },
  };
}

/** Moves each pinned PR that is on the board into the Pinned group, newest pin first. */
export function withPins(list: QueueList, pins: Pick<Pins, 'list'>): QueueList {
  const pinned = pins.list();
  if (!pinned.length) return list;
  const onBoard = new Map(list.rows.map((r) => [lc(keyOf(r)), r]));
  const top: QueueRow[] = [];
  const taken = new Set<string>();
  for (const p of pinned) {
    const live = onBoard.get(lc(p.key));
    const r = live;
    if (!r) continue;
    taken.add(lc(p.key));
    top.push({ ...r, group: 'pinned', detail: { ...(r.detail ?? {}), pinned: true, ...(r.group && r.group !== 'pinned' ? { pinnedFrom: r.group } : {}), pinnedAt: p.at, needsMe: undefined, ...(r.group === 'snoozed' && !r.detail?.pinnedHidden ? { pinnedHidden: 'snoozed' } : {}) } as NonNullable<QueueRow['detail']> });
  }
  return { ...list, rows: [...top, ...list.rows.filter((r) => !taken.has(lc(keyOf(r))))] };
}

const shared = new Map<string, Pins>();
/** The one store of a host process. */
export function pinStore(env: NodeJS.ProcessEnv = process.env): Pins {
  const file = env.REACTOR_PINS_FILE || reactorPath('pins.json');
  let s = shared.get(file);
  if (!s) { s = createPins({ file }); shared.set(file, s); }
  return s;
}
