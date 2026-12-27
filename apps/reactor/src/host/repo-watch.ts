/**
 * The repos that Reactor was told to read by name and that moved or can no longer be seen.
 * A repo that moved is mapped to its new name. A repo that GitHub answers as not found stays in the repos Reactor reads, because a private repo answers the same way when the sign-in loses access; it is marked "No longer visible" in a quiet list, told once, and asked about again only after the sign-in changes or the owner asks. Only the owner removes it.
 * @req FR:reactor/github-connection/read.gone.notice
 */
import { createHash } from 'node:crypto';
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
  /** A value that changes when the sign-in changes; it never holds the token. */
  signature: () => Promise<string>;
  record: (e: HistoryEntry) => void;
  /** The friendly name of a repo. */
  name: (repo: string) => string;
  now: () => number;
}

export interface RepoList { gone: { repo: string; at: string; cause: string }[]; moved: { from: string; to: string; at: string }[] }

export interface RepoWatch {
  /** Asks about each repo named in full; a listed repo is asked about again only when the sign-in changed. */
  check(): Promise<void>;
  list(): RepoList;
  /** Asks about one listed repo now: it leaves the list when GitHub shows it again. */
  recheck(repo: string): Promise<RepoList>;
  /** Removes a listed repo from the repos Reactor reads. */
  remove(repo: string): Promise<RepoList>;
}

/** A refusal with a status. */
export class RepoWatchError extends Error { constructor(readonly status: number, message: string) { super(message); } }

interface Saved { told: string[]; sign?: string; gone: { repo: string; at: string; cause: string }[]; moved: { from: string; to: string; at: string }[] }

const low = (s: string) => s.toLowerCase();

/** The signature of a sign-in, for the check that it changed. */
export const signatureOf = (token: string): string => createHash('sha256').update(token).digest('hex').slice(0, 16);

export function createRepoWatch(d: RepoWatchDeps): RepoWatch {
  const raw = readJsonFile(d.file) as Partial<Saved> | undefined;
  const gone0 = Array.isArray(raw?.gone) ? raw!.gone! : [];
  const saved: Saved = { told: Array.isArray(raw?.told) ? raw!.told! : gone0.map((g) => low(g.repo)), ...(typeof raw?.sign === 'string' ? { sign: raw.sign } : {}), gone: gone0, moved: Array.isArray(raw?.moved) ? raw!.moved! : [] };
  const persist = () => { try { writeJsonAtomic(d.file, saved); } catch { /* the list stays in memory */ } };
  const iso = () => new Date(d.now()).toISOString();
  const listed = (repo: string) => saved.gone.findIndex((g) => low(g.repo) === low(repo));
  const view = (): RepoList => ({ gone: [...saved.gone], moved: [...saved.moved] });

  /** Acts on what GitHub said of one repo. */
  const apply = (entry: string, s: RepoStatus): void => {
    const at = listed(entry);
    if (s.state === 'moved') {
      const next: string[] = [];
      for (const o of d.owners()) { const n = low(o) === low(entry) ? s.to : o; if (!next.some((x) => low(x) === low(n))) next.push(n); }
      d.saveOwners(next);
      if (at >= 0) saved.gone.splice(at, 1);
      saved.moved.push({ from: entry, to: s.to, at: iso() });
      persist();
      d.record({ key: s.to, kind: 'check', action: 'repo-moved', what: `${d.name(entry)} moved to ${s.to}. Reactor follows it there.`, outcome: 'done' });
    } else if (s.state === 'gone') {
      if (at < 0) saved.gone.push({ repo: entry, at: iso(), cause: s.cause });
      persist();
      if (!saved.told.includes(low(entry))) {
        saved.told.push(low(entry));
        persist();
        d.record({ key: entry, kind: 'check', action: 'repo-gone', what: `Reactor can no longer see ${d.name(entry)}. Its PRs left the board.`, outcome: 'failed', cause: s.cause });
      }
    } else if (at >= 0) {
      saved.gone.splice(at, 1);
      saved.told = saved.told.filter((x) => x !== low(entry));
      persist();
    }
  };

  return {
    async check() {
      let sign = saved.sign;
      try { sign = await d.signature(); } catch { /* the list is asked about on the next check */ }
      const changed = sign !== saved.sign;
      for (const entry of [...d.owners()].filter((o) => o.includes('/'))) {
        if (listed(entry) >= 0 && !changed) continue;
        let s: RepoStatus;
        try { s = await d.status(entry); } catch { continue; }
        apply(entry, s);
      }
      if (changed) { saved.sign = sign; persist(); }
    },
    list: view,
    async recheck(repo) {
      if (listed(repo) < 0) throw new RepoWatchError(404, 'That repo is not in the list.');
      try { apply(saved.gone[listed(repo)]!.repo, await d.status(repo)); } catch (e) { if (e instanceof RepoWatchError) throw e; throw new RepoWatchError(502, 'Reactor could not ask GitHub about that repo. Try again in a moment.'); }
      return view();
    },
    async remove(repo) {
      const at = listed(repo);
      if (at < 0) throw new RepoWatchError(404, 'That repo is not in the list.');
      const name = saved.gone[at]!.repo;
      saved.gone.splice(at, 1);
      persist();
      d.saveOwners(d.owners().filter((o) => low(o) !== low(name)));
      return view();
    },
  };
}

/**
 * `GET /api/repos/gone` answers the quiet list; `POST /api/repos/readd` asks about one repo again; `POST /api/repos/remove` removes one.
 * @req FR:reactor/github-connection/read.gone.readd
 */
export function createRepoRoutes(w: RepoWatch): DriverRoutes {
  return {
    async handle(req, res, path) {
      if (path !== '/api/repos/gone' && path !== '/api/repos/readd' && path !== '/api/repos/remove') return false;
      const method = req.method ?? 'GET';
      if (path === '/api/repos/gone') {
        if (method !== 'GET') { sendJson(res, 405, { message: 'Method not allowed.' }); return true; }
        sendJson(res, 200, w.list());
        return true;
      }
      if (method !== 'POST') { sendJson(res, 405, { message: 'Method not allowed.' }); return true; }
      try {
        const b = await readJsonObject(req);
        if (typeof b.repo !== 'string') throw new RepoWatchError(400, 'Send the repo.');
        sendJson(res, 200, path === '/api/repos/readd' ? await w.recheck(b.repo) : await w.remove(b.repo));
      } catch (e) {
        if (e instanceof RepoWatchError) { sendJson(res, e.status, { message: e.message }); return true; }
        throw e;
      }
      return true;
    },
  };
}
