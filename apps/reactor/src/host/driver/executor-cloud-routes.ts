/**
 * The cloud routes: the state of the cloud, a cloud check of a repo on request, and a read for a late result.
 * The host handler checks the origin before it calls them.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CloudExecutor } from './executor-cloud';
import type { CloudSetup } from './executor-cloud-setup';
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
 * Reads the PR of a run that waits for a result, and settles the run: done with a late result, or gave up with the cause the PR shows.
 * @req FR:reactor/sweep-driver/cloud.track.repoll
 */
export async function settleCloud(cloud: Pick<CloudExecutor, 'recheck'>, registry: Pick<Registry, 'finish' | 'update'>, id: string): Promise<{ found: boolean; error?: string }> {
  const r = await cloud.recheck(id);
  if (r.found && r.report !== undefined) registry.finish(id, 'done');
  else if (r.found && r.error) registry.finish(id, 'gaveup', { error: r.error });
  return r;
}

/**
 * Reads every run that waits for a result, so a session that finished clears its notice with no click.
 * @req FR:reactor/sweep-driver/cloud.track.reconcile
 */
export async function reconcileCloud(cloud: Pick<CloudExecutor, 'recheck' | 'state'>, registry: Pick<Registry, 'finish' | 'update'>, onChange: () => void): Promise<number> {
  let settled = 0;
  for (const s of cloud.state().sessions.filter((x) => x.waiting)) {
    try { if ((await settleCloud(cloud, registry, s.run)).found) settled++; } catch { /* the next read tries again */ }
  }
  if (settled) onChange();
  return settled;
}

/**
 * @req FR:reactor/sweep-driver/cloud.validate
 * @req FR:reactor/sweep-driver/cloud.validate.keep
 * @req FR:reactor/sweep-driver/cloud.track.repoll
 * @req FR:reactor/sweep-driver/cloud.setup.@http
 */
export function createCloudRoutes(cloud: CloudExecutor, registry: Pick<Registry, 'get' | 'finish' | 'update'>, onChange: () => void = () => undefined, setup?: CloudSetup): DriverRoutes {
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
      if (setup && path.startsWith('/api/cloud/setup')) return setupRoute(setup, req, res, path, onChange);
      const check = /^\/api\/cloud\/runs\/([^/]+)\/check$/.exec(path);
      if (check) {
        if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
        let id = '';
        try { id = decodeURIComponent(check[1]!); } catch { json(res, 404, { message: 'Not found.' }); return true; }
        if (!registry.get(id)) { json(res, 404, { message: 'That run does not exist.' }); return true; }
        // A late result ends the run as done, with no second session. @req FR:reactor/sweep-driver/cloud.track.repoll
        const r = await settleCloud(cloud, registry, id);
        if (r.found) { registry.update(id, { error: r.error }); onChange(); }
        json(res, 200, { found: r.found, ...(r.error && !r.found ? { message: r.error } : {}) });
        return true;
      }
      return false;
    },
  };
}

/** The setup routes: start, the stream of the terminal and the steps, keys, size, and stop. @req FR:reactor/sweep-driver/cloud.setup.@http */
async function setupRoute(setup: CloudSetup, req: IncomingMessage, res: ServerResponse, path: string, onChange: () => void): Promise<boolean> {
  const method = req.method ?? 'GET';
  if (path === '/api/cloud/setup/events') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    const repo = new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('repo') ?? '';
    if (!REPO.test(repo)) { json(res, 400, { message: 'Name a repo as owner/repo.' }); return true; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': ready\n\n');
    const off = setup.subscribe(repo, (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e.type === 'out' ? e.data : e.state)}\n\n`));
    req.on('close', off);
    return true;
  }
  if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
  const b = await body(req) as { repo?: unknown; data?: unknown; cols?: unknown; rows?: unknown };
  const repo = String(b.repo ?? '');
  if (!REPO.test(repo)) { json(res, 400, { message: 'Name a repo as owner/repo.' }); return true; }
  if (path === '/api/cloud/setup') { const s = await setup.start(repo); onChange(); json(res, 200, s); return true; }
  if (path === '/api/cloud/setup/input') { json(res, setup.input(repo, String(b.data ?? '').slice(0, 4096)) ? 200 : 409, {}); return true; }
  if (path === '/api/cloud/setup/resize') { json(res, setup.resize(repo, Number(b.cols) || 80, Number(b.rows) || 24) ? 200 : 409, {}); return true; }
  if (path === '/api/cloud/setup/stop') { setup.stop(repo); json(res, 200, {}); return true; }
  json(res, 404, { message: 'Not found.' });
  return true;
}
