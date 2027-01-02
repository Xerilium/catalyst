/**
 * Claude sessions matched to PRs. An agent or the owner writes the list; the host never reads session stores.
 */
import { readJsonFile } from './atomic';
import { readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { reactorPath } from './userdir';

/** One session: its link, its title, and where it works. */
export interface SessionRecord { url: string; title?: string; archived?: boolean; prNumber: number; cwd: string }

/** The sessions file: `REACTOR_SESSIONS_FILE`, else `~/.xe/reactor/sessions.json`. */
export const sessionsFile = (env: NodeJS.ProcessEnv = process.env): string => env.REACTOR_SESSIONS_FILE || reactorPath('sessions.json');

/**
 * The sessions of the file. A missing file, bad JSON, or a value that is not an array gives none; an entry without a `claude:` link, a PR number, or a folder is dropped.
 * @req FR:reactor/queue-feed/sessions.file
 */
export function readSessions(file: string): SessionRecord[] {
  let x: unknown;
  try { x = readJsonFile(file); } catch { return []; }
  if (!Array.isArray(x)) return [];
  return x.flatMap((e): SessionRecord[] => {
    const o = e && typeof e === 'object' ? (e as Record<string, unknown>) : {};
    if (typeof o.url !== 'string' || !o.url.startsWith('claude://') || !Number.isInteger(o.prNumber) || typeof o.cwd !== 'string') return [];
    return [{ url: o.url, ...(typeof o.title === 'string' ? { title: o.title.slice(0, 120) } : {}), ...(o.archived === true ? { archived: true } : {}), prNumber: o.prNumber as number, cwd: o.cwd }];
  });
}

/**
 * Gives each row with no session the open session that works on its PR number in the checkout folder of its repo.
 * @req FR:reactor/queue-feed/sessions
 * @req FR:reactor/queue-feed/sessions.skip
 * @req FR:reactor/queue/rows.agent.found
 * @req FR:reactor/queue-feed/sessions.folder
 */
export function withSessions(list: QueueList, sessions: SessionRecord[], checkouts: string): QueueList {
  const open = sessions.filter((s) => !s.archived);
  if (!open.length) return list;
  return {
    ...list,
    rows: list.rows.map((r) => {
      if (r.detail?.agent) return r;
      const name = r.repo.slice(r.repo.indexOf('/') + 1);
      // With no checkouts folder set, any folder path with a part named for the repo counts.
      const inRepo = (cwd: string) => (checkouts ? cwd === join(checkouts, name) || cwd.startsWith(join(checkouts, name) + sep) : cwd.split(/[\\/]/).includes(name));
      const s = open.find((x) => x.prNumber === r.number && inRepo(x.cwd));
      return s ? { ...r, detail: { subject: r.title, ...r.detail, agent: s.url, ...(s.title ? { agentTitle: s.title } : {}) } } : r;
    }),
  };
}
