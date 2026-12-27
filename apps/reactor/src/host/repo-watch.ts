/**
 * The repos that Reactor was told to read by name and that moved or went away.
 * A repo that moved is mapped to its new name; a repo that GitHub no longer shows leaves the repos Reactor reads and waits in a quiet list, where it can be put back. Each is told once.
 * @req FR:reactor/github-connection/read.gone.notice
 */
import { readJsonFile, writeJsonAtomic } from './atomic';
import type { HistoryEntry } from './driver/types';
import type { DriverRoutes } from './driver/routes';
import { readJsonObject, sendJson } from './http';

/** What GitHub says of a repo named in the settings. */
export type RepoStatus = { state: 'ok' } | { state: 'moved'; to: string } | { state: 'gone'; cause: string };

export interface RepoWatchDeps {
  file: string;
  /** The entries of the repos Reactor reads: owners and `owner/repo` names. */
  owners: () => string[];
  saveOwners: (entries: string[]) => void;
  /** Asks GitHub about one repo; it throws for a failure that says nothing about the repo, such as no network. */
  status: (repo: string) => Promise<RepoStatus>;
  record: (e: HistoryEntry) => void;
  /** The friendly name of a repo. */
  name: (repo: string) => string;
  now: () => number;
}

export interface RepoWatch {
  /** Asks about each repo named in full, and acts on a repo that moved or went. */
  check(): Promise<void>;
  list(): { gone: { repo: string; at: string; cause: string }[]; moved: { from: string; to: string; at: string }[] };
  /** Puts a listed repo back in the repos Reactor reads. */
  readd(repo: string): Promise<void>;
}

/** A refusal with a status. */
export class RepoWatchError extends Error { constructor(readonly status: number, message: string) { super(message); } }

interface Saved { told: string[]; gone: { repo: string; at: string; cause: string }[]; moved: { from: string; to: string; at: string }[] }

const low = (s: string) => s.toLowerCase();

export function createRepoWatch(d: RepoWatchDeps): RepoWatch {
  const raw = readJsonFile(d.file) as Partial<Saved> | undefined;
  const gone0 = Array.isArray(raw?.gone) ? raw!.gone! : [];
  const saved: Saved = { told: Array.isArray(raw?.told) ? raw!.told! : gone0.map((g) => low(g.repo)), gone: gone0, moved: Array.isArray(raw?.moved) ? raw!.moved! : [] };
  const persist = () => { try { writeJsonAtomic(d.file, saved); } catch { /* the list stays in memory */ } };
  const iso = () => new Date(d.now()).toISOString();
  return {
    async check() {
      for (const entry of [...d.owners()].filter((o) => o.includes('/'))) {
        let s: RepoStatus;
        try { s = await d.status(entry); } catch { continue; }
        if (s.state === 'moved') {
          const next: string[] = [];
          for (const o of d.owners()) { const n = low(o) === low(entry) ? s.to : o; if (!next.some((x) => low(x) === low(n))) next.push(n); }
          d.saveOwners(next);
          saved.moved.push({ from: entry, to: s.to, at: iso() });
          persist();
          d.record({ key: s.to, kind: 'check', action: 'repo-moved', what: `${d.name(entry)} moved to ${s.to}. Reactor follows it there.`, outcome: 'done' });
        } else if (s.state === 'gone') {
          d.saveOwners(d.owners().filter((o) => low(o) !== low(entry)));
          if (!saved.gone.some((g) => low(g.repo) === low(entry))) saved.gone.push({ repo: entry, at: iso(), cause: s.cause });
          persist();
          if (!saved.told.includes(low(entry))) {
            saved.told.push(low(entry));
            persist();
            d.record({ key: entry, kind: 'check', action: 'repo-gone', what: `Reactor can no longer see ${d.name(entry)}. Its PRs left the board.`, outcome: 'failed', cause: s.cause });
          }
        }
      }
    },
    list: () => ({ gone: [...saved.gone], moved: [...saved.moved] }),
    async readd(repo) {
      const i = saved.gone.findIndex((g) => low(g.repo) === low(repo));
      if (i < 0) throw new RepoWatchError(404, 'That repo is not in the list.');
      saved.gone.splice(i, 1);
      persist();
      if (!d.owners().some((o) => low(o) === low(repo))) d.saveOwners([...d.owners(), repo]);
    },
  };
}

/**
 * `GET /api/repos/gone` answers the quiet list; `POST /api/repos/readd` puts one repo back.
 * @req FR:reactor/github-connection/read.gone.readd
 */
export function createRepoRoutes(w: RepoWatch): DriverRoutes {
  return {
    async handle(req, res, path) {
      if (path !== '/api/repos/gone' && path !== '/api/repos/readd') return false;
      const method = req.method ?? 'GET';
      if (path === '/api/repos/gone') {
        if (method !== 'GET') { sendJson(res, 405, { message: 'Method not allowed.' }); return true; }
        sendJson(res, 200, w.list());
        return true;
      }
      if (method !== 'POST') { sendJson(res, 405, { message: 'Method not allowed.' }); return true; }
      try {
        const b = await readJsonObject(req);
        if (typeof b.repo !== 'string') throw new RepoWatchError(400, 'Send the repo to put back.');
        await w.readd(b.repo);
        sendJson(res, 200, w.list());
      } catch (e) {
        if (e instanceof RepoWatchError) { sendJson(res, e.status, { message: e.message }); return true; }
        throw e;
      }
      return true;
    },
  };
}
