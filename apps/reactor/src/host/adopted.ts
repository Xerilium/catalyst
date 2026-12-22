/**
 * The PRs of others the owner took on or handed off. A file keeps them, so they survive a restart; the owner's click is the only writer.
 * An adopted PR counts as the owner's own; a handed-off PR shows Assign back.
 * @req FR:reactor/queue/rows.adopted
 * @req FR:reactor/actions/assign
 */
import { existsSync, readFileSync } from 'node:fs';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';

export interface Adopted {
  /** Keys of PRs by others that count as the owner's own. */
  adopted(): string[];
  /** Keys of PRs the owner handed off. */
  handedOff(): string[];
  adopt(key: string, on: boolean): void;
  handOff(key: string, on: boolean): void;
}

const lc = (k: string) => k.toLowerCase();
const KEY = /^[^/\s#]+\/[^/\s#]+#\d+$/;

export function createAdopted({ file }: { file?: string } = {}): Adopted {
  const sets = { adopted: new Map<string, string>(), handedOff: new Map<string, string>() };
  if (file && existsSync(file)) {
    try {
      const x = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      for (const name of ['adopted', 'handedOff'] as const) for (const k of Array.isArray(x[name]) ? (x[name] as unknown[]) : []) if (typeof k === 'string' && KEY.test(k)) sets[name].set(lc(k), k);
    } catch { /* no file yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, adopted: [...sets.adopted.values()], handedOff: [...sets.handedOff.values()] }); } catch { /* the next change saves again */ } } };
  const put = (name: 'adopted' | 'handedOff', key: string, on: boolean) => {
    if (on) { if (sets[name].has(lc(key))) return; sets[name].set(lc(key), key); } else if (!sets[name].delete(lc(key))) return;
    save();
  };
  return { adopted: () => [...sets.adopted.values()], handedOff: () => [...sets.handedOff.values()], adopt: (k, on) => put('adopted', k, on), handOff: (k, on) => put('handedOff', k, on) };
}

const shared = new Map<string, Adopted>();
/** The one store of a host process. */
export function adoptedStore(env: NodeJS.ProcessEnv = process.env): Adopted {
  const file = env.REACTOR_ADOPTED_FILE || reactorPath('adopted.json');
  let s = shared.get(file);
  if (!s) { s = createAdopted({ file }); shared.set(file, s); }
  return s;
}

/** Marks each row the owner handed off, so the page shows Assign back. A PR that moved back to the owner drops the mark. */
export function withHandoffs(list: QueueList, a: Pick<Adopted, 'handedOff'>): QueueList {
  const keys = new Set(a.handedOff().map(lc));
  if (!keys.size) return list;
  return { ...list, rows: list.rows.map((r) => (keys.has(lc(`${r.repo}#${r.number}`)) && r.detail?.assignee ? { ...r, detail: { ...r.detail, handedOff: true } } : r)) };
}

/**
 * Assigns each adopted bot PR to the owner once, through the owner's own action; GitHub refusing it leaves the local mark.
 * Answers the keys it tried. One try for each PR in the life of the host, so a refusal never loops.
 * @req FR:reactor/queue/rows.adopted.assign
 */
export function createBotAssigner({ act, max = 3 }: { act: (key: string, body: unknown) => Promise<unknown>; max?: number }): (list: QueueList) => string[] {
  const tried = new Set<string>();
  return (list) => {
    const todo = list.rows.filter((r) => r.detail?.adopted === 'bot' && !r.detail.assignedToMe && !r.detail.assignee && !tried.has(lc(`${r.repo}#${r.number}`))).slice(0, max).map((r) => `${r.repo}#${r.number}`);
    for (const key of todo) { tried.add(lc(key)); void act(key, { kind: 'assign-me' }).catch(() => undefined); }
    return todo;
  };
}
