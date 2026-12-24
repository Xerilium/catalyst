/**
 * The acknowledgments on the PR list: a handled comment or action leaves one line on the row of its PR.
 * @req FR:reactor/sweep-driver/ack.row
 */
import { readJsonFile } from './atomic';
import { readFileSync } from 'node:fs';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';

export interface Ack { at: string; text: string }
export interface Acks {
  /** Keeps the ack of a PR, in place of any earlier one. */
  set(key: string, text: string): void;
  /** The owner saw it, or the next change began. */
  clear(key: string): void;
  get(key: string): Ack | undefined;
}

const MAX = 200;
/** An ack leaves the row an hour after the handled comment, so a finished action never stays. @req FR:reactor/sweep-driver/ack.row */
export const ACK_MS = 60 * 60_000;

export function createAcks({ file, now = () => new Date() }: { file?: string; now?: () => Date } = {}): Acks {
  const items = new Map<string, Ack>();
  if (file) {
    try {
      const x = readJsonFile(file) as { acks?: Record<string, Ack> };
      for (const [k, v] of Object.entries(x.acks ?? {})) if (v && typeof v.text === 'string' && typeof v.at === 'string') items.set(k.toLowerCase(), v);
    } catch { /* none yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, acks: Object.fromEntries(items) }); } catch { /* the next change saves again */ } } };
  return {
    set(key, text) {
      const k = key.toLowerCase();
      items.delete(k);
      items.set(k, { at: now().toISOString(), text });
      for (const old of [...items.keys()]) { if (items.size <= MAX) break; items.delete(old); }
      save();
    },
    clear(key) { if (items.delete(key.toLowerCase())) save(); },
    get: (key) => items.get(key.toLowerCase()),
  };
}

const shared = new Map<string, Acks>();
/** The one store of a host process, so the driver and the board read see the same acks. */
export function ackStore(env: NodeJS.ProcessEnv = process.env): Acks {
  const file = env.REACTOR_ACKS_FILE || reactorPath('acks.json');
  let s = shared.get(file);
  if (!s) { s = createAcks({ file }); shared.set(file, s); }
  return s;
}

/**
 * The list with each ack on its row. A row with a new action or comment pending loses its ack for good; a newer ack that the row has stays; an ack older than an hour is dropped.
 * @req FR:reactor/sweep-driver/ack.row
 */
export function withAcks(list: QueueList, acks: Acks, now: () => Date = () => new Date()): QueueList {
  let changed = false;
  const rows = list.rows.map((r) => {
    const key = `${r.repo}#${r.number}`;
    const a = acks.get(key);
    if (!a) return r;
    if (now().getTime() - Date.parse(a.at) > ACK_MS) { acks.clear(key); return r; }
    if (r.detail?.pending) { acks.clear(key); return r; }
    const have = r.detail?.ack;
    if (have && have.at >= a.at) return r;
    changed = true;
    return { ...r, detail: { ...(r.detail ?? {}), ack: a } as NonNullable<typeof r.detail> };
  });
  return changed ? { ...list, rows } : list;
}
