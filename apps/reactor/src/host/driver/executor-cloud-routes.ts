/**
 * The cloud routes: the state of the cloud, a cloud check of a repo on request, and a read for a late result.
 * The host handler checks the origin before it calls them.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CloudExecutor } from './executor-cloud';
import type { RepoCheck } from './executor-cloud-store';
import type { Registry } from './registry';
import type { DriverRoutes } from './routes';

/** What a page gets of the cloud: the check of each repo, and the runs that wait for a result. */
export interface CloudView { repos: Record<string, RepoCheck>; waiting: string[] }

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

const body = (req: IncomingMessage): Promise<unknown> => new Promise((ok) => {
  let s = '';
  req.on('data', (c: Buffer) => { s += c.toString('utf8'); if (s.length > 10_000) req.destroy(); });
  req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { ok({}); } });
  req.on('error', () => ok({}));
});

const REPO = /^[\w.-]+\/[\w.-]+$/;

/**
 * @req FR:reactor/sweep-driver/cloud.validate
 * @req FR:reactor/sweep-driver/cloud.validate.keep
 * @req FR:reactor/sweep-driver/cloud.track.repoll
 */
export function createCloudRoutes(cloud: CloudExecutor, registry: Pick<Registry, 'get' | 'finish' | 'update'>, onChange: () => void = () => undefined): DriverRoutes {
  const view = (): CloudView => { const s = cloud.state(); return { repos: s.repos, waiting: s.sessions.filter((x) => x.waiting).map((x) => x.run) }; };
  return {
    async handle(req, res, path) {
      const method = req.method ?? 'GET';
      if (path === '/api/cloud') { if (method !== 'GET') json(res, 405, { message: 'Method not allowed.' }); else json(res, 200, view()); return true; }
      if (path === '/api/cloud/validate') {
        if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
        const repo = String((await body(req) as { repo?: unknown }).repo ?? '');
        if (!REPO.test(repo)) { json(res, 400, { message: 'Name a repo as owner/repo.' }); return true; }
        const c = await cloud.validate(repo);
        onChange();
        json(res, 200, c);
        return true;
      }
      const check = /^\/api\/cloud\/runs\/([^/]+)\/check$/.exec(path);
      if (check) {
        if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
        let id = '';
        try { id = decodeURIComponent(check[1]!); } catch { json(res, 404, { message: 'Not found.' }); return true; }
        if (!registry.get(id)) { json(res, 404, { message: 'That run does not exist.' }); return true; }
        const r = await cloud.recheck(id);
        // A late result ends the run as done, with no second session. @req FR:reactor/sweep-driver/cloud.track.repoll
        if (r.found && r.report !== undefined) { registry.update(id, { error: undefined }); registry.finish(id, 'done'); onChange(); }
        else if (r.found && r.error) { registry.finish(id, 'gaveup', { error: r.error }); onChange(); }
        json(res, 200, { found: r.found, ...(r.error && !r.found ? { message: r.error } : {}) });
        return true;
      }
      return false;
    },
  };
}
