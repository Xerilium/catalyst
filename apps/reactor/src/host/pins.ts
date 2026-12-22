/**
 * Pinned PRs: kept in a file, so they survive a restart. A pinned PR shows only in the Pinned group; its real group stays in `detail.pinnedFrom`.
 * Pinning is no AI and no GitHub call, and the sweep ignores it.
 * @req FR:reactor/actions/pin
 * @req FR:reactor/actions/pin.keep
 * @req FR:reactor/queue/groups.pinned
 * @req FR:reactor/queue/groups.pinned.gone
 */
import { existsSync, readFileSync } from 'node:fs';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';

interface Pin { key: string; at: string; /** The last row the board showed, for a PR that later merged or closed. */ row?: QueueRow }

export interface Pins {
  list(): Pin[];
  has(key: string): boolean;
  /** Pins or unpins; a pin that exists keeps its time. */
  set(key: string, on: boolean): void;
  /** Learns the row of each pinned PR from a board read, and keeps it when it changed. */
  remember(list: QueueList): void;
}

const lc = (k: string) => k.toLowerCase();
const keyOf = (r: Pick<QueueRow, 'repo' | 'number'>) => `${r.repo}#${r.number}`;
const MAX = 200;

export function createPins({ file, now = () => new Date() }: { file?: string; now?: () => Date } = {}): Pins {
  const items = new Map<string, Pin>();
  if (file && existsSync(file)) {
    try {
      const x = JSON.parse(readFileSync(file, 'utf8')) as { pins?: Pin[] };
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
    remember(list) {
      let dirty = false;
      for (const r of list.rows) {
        const p = items.get(lc(keyOf(r)));
        if (!p) continue;
        if (JSON.stringify(p.row) !== JSON.stringify(r)) { p.row = r; dirty = true; }
      }
      if (dirty) save();
    },
  };
}

/** Moves each pinned PR into the Pinned group, newest pin first, and keeps the last known row of one that left the board. */
export function withPins(list: QueueList, pins: Pick<Pins, 'list'>): QueueList {
  const pinned = pins.list();
  if (!pinned.length) return list;
  const onBoard = new Map(list.rows.map((r) => [lc(keyOf(r)), r]));
  const top: QueueRow[] = [];
  const taken = new Set<string>();
  for (const p of pinned) {
    const live = onBoard.get(lc(p.key));
    const r = live ?? p.row;
    if (!r) continue;
    taken.add(lc(p.key));
    top.push({ ...r, group: 'pinned', detail: { ...(r.detail ?? {}), pinned: true, ...(r.group && r.group !== 'pinned' ? { pinnedFrom: r.group } : {}), pinnedAt: p.at, ...(live ? {} : { pinnedGone: true }) } as NonNullable<QueueRow['detail']> });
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
