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
  /** The PRs the owner handed off: the key, the login it went to, and when. Reactor keeps the mark when `catalyst pr` resets the assignee. @req FR:reactor/queue/groups.assignee.mark */
  handedOff(): { key: string; login: string; at: string }[];
  adopt(key: string, on: boolean): void;
  handOff(key: string, on: boolean, login?: string): void;
}

const lc = (k: string) => k.toLowerCase();
const KEY = /^[^/\s#]+\/[^/\s#]+#\d+$/;

export function createAdopted({ file, now = () => new Date() }: { file?: string; now?: () => Date } = {}): Adopted {
  const adopted = new Map<string, string>();
  const handed = new Map<string, { key: string; login: string; at: string }>();
  if (file && existsSync(file)) {
    try {
      const x = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      for (const k of Array.isArray(x.adopted) ? (x.adopted as unknown[]) : []) if (typeof k === 'string' && KEY.test(k)) adopted.set(lc(k), k);
      for (const h of Array.isArray(x.handedOff) ? (x.handedOff as unknown[]) : []) { const o = h as { key?: unknown; login?: unknown; at?: unknown }; if (o && typeof o.key === 'string' && KEY.test(o.key) && typeof o.login === 'string' && o.login) handed.set(lc(o.key), { key: o.key, login: o.login, at: typeof o.at === 'string' ? o.at : '' }); }
    } catch { /* no file yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 2, adopted: [...adopted.values()], handedOff: [...handed.values()] }); } catch { /* the next change saves again */ } } };
  return {
    adopted: () => [...adopted.values()],
    handedOff: () => [...handed.values()],
    adopt(key, on) { if (on) { if (adopted.has(lc(key))) return; adopted.set(lc(key), key); } else if (!adopted.delete(lc(key))) return; save(); },
    handOff(key, on, login) {
      if (on) { if (!login) return; handed.set(lc(key), { key, login, at: now().toISOString() }); } else if (!handed.delete(lc(key))) return;
      save();
    },
  };
}

const shared = new Map<string, Adopted>();
/** The one store of a host process. */
export function adoptedStore(env: NodeJS.ProcessEnv = process.env): Adopted {
  const file = env.REACTOR_ADOPTED_FILE || reactorPath('adopted.json');
  let s = shared.get(file);
  if (!s) { s = createAdopted({ file }); shared.set(file, s); }
  return s;
}

/**
 * Drops a mark that no longer holds: the PR left the list (merged or closed), or the board no longer shows it handed off (a human took it back). Answers the keys it dropped.
 * @req FR:reactor/queue/groups.assignee.mark
 */
export function pruneHandoffs(list: QueueList, a: Pick<Adopted, 'handedOff' | 'handOff'>): string[] {
  if (list.stale) return [];
  const rows = new Map(list.rows.map((r) => [lc(`${r.repo}#${r.number}`), r]));
  const gone = a.handedOff().filter((h) => !rows.get(lc(h.key))?.detail?.handedOff).map((h) => h.key);
  for (const k of gone) a.handOff(k, false);
  return gone;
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
