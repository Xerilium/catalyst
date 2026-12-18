/**
 * The driver routes. The host handler checks the origin before it calls them, and no answer carries a token or a prompt.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Driver } from './driver';
import type { Preflight } from './preflight';
import type { Run, Verification } from './types';

export interface DriverRoutes {
  /** Answers true when the path is one of its own. */
  handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean>;
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const no = (res: ServerResponse) => json(res, 405, { message: 'Method not allowed.' });

/** Only the fields of `Run`: nothing else of a run reaches a page. @req FR:reactor/sweep-driver/registry.private.body */
export const publicRun = (r: Run): Run => ({
  id: r.id, key: r.key, kind: r.kind, backend: r.backend, startedAt: r.startedAt, status: r.status, servers: r.servers, attempt: r.attempt,
  ...(r.pid !== undefined ? { pid: r.pid } : {}), ...(r.cpu !== undefined ? { cpu: r.cpu } : {}), ...(r.memMB !== undefined ? { memMB: r.memMB } : {}),
  ...(r.request ? { request: r.request } : {}), ...(r.endedAt ? { endedAt: r.endedAt } : {}), ...(r.error ? { error: r.error } : {}), ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}),
});

/**
 * @req FR:reactor/sweep-driver/switch.@http
 * @req FR:reactor/sweep-driver/switch.@http.get
 * @req FR:reactor/sweep-driver/switch.@http.pause
 * @req FR:reactor/sweep-driver/breaker.resume
 * @req FR:reactor/sweep-driver/breaker.resume.guard
 * @req FR:reactor/sweep-driver/registry.@http
 * @req FR:reactor/sweep-driver/registry.@http.list
 * @req FR:reactor/sweep-driver/registry.@http.stop
 * @req FR:reactor/sweep-driver/registry.@http.events
 * @req FR:reactor/sweep-driver/preflight.check.@http
 * @req FR:reactor/sweep-driver/monitor.clear.@http
 * @req FR:reactor/sweep-driver/registry.private
 * @req FR:reactor/sweep-driver/registry.private.body
 * @req FR:reactor/sweep-driver/governor.top.@http
 * @req FR:reactor/sweep-driver/verify.@http
 * @req FR:reactor/sweep-driver/governor.hold.live
 * @req FR:reactor/sweep-driver/live.savestop
 */
export function createDriverRoutes(driver: Driver, preflight?: () => Promise<Preflight>, verify?: () => Promise<Verification>): DriverRoutes {
  return {
    async handle(req, res, path) {
      const method = req.method ?? 'GET';
      if (path === '/api/driver') { if (method !== 'GET') no(res); else json(res, 200, driver.view()); return true; }
      if (path === '/api/driver/usage') { if (method !== 'GET') no(res); else json(res, 200, await driver.usage()); return true; }
      if (path === '/api/driver/preflight') {
        if (method !== 'GET' || !preflight) { no(res); return true; }
        // A check also samples, so a wait that no longer applies ends now. @req FR:reactor/sweep-driver/governor.hold.live
        const p = await preflight();
        await driver.sample();
        json(res, 200, p);
        return true;
      }
      if (path === '/api/driver/verify') {
        if (method !== 'POST' || !verify) no(res); else json(res, 200, await verify());
        return true;
      }
      if (path === '/api/driver/pause' || path === '/api/driver/resume') {
        if (method !== 'POST') { no(res); return true; }
        // A resume with nothing to resume is a conflict, so a second one changes nothing. @req FR:reactor/sweep-driver/breaker.resume.guard
        if (path.endsWith('/resume') && !driver.paused()) { json(res, 409, { message: 'The driver is not paused.' }); return true; }
        // A resume checks again, so the driver does not start only to stop. @req FR:reactor/sweep-driver/breaker.resume
        if (path.endsWith('/resume') && preflight) {
          const p = await preflight();
          if (!p.ok) { json(res, 409, { message: `Cannot resume yet: ${p.checks.filter((c) => !c.ok && !c.optional).map((c) => c.reason).join(' ')}` }); return true; }
        }
        if (path.endsWith('/pause')) driver.pause(); else driver.resume();
        json(res, 200, driver.view());
        return true;
      }
      if (path === '/api/runs') { if (method !== 'GET') no(res); else json(res, 200, driver.runs().map(publicRun)); return true; }
      if (path === '/api/runs/clear-failed') {
        if (method !== 'POST') no(res); else json(res, 200, { cleared: driver.clearFailed() });
        return true;
      }
      if (path === '/api/runs/events') {
        if (method !== 'GET') { no(res); return true; }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': ready\n\n');
        const off = driver.subscribe(() => res.write('event: change\ndata: {}\n\n'));
        req.on('close', off);
        return true;
      }
      const cancel = /^\/api\/runs\/([^/]+)\/cancel$/.exec(path);
      if (cancel) {
        if (method !== 'POST') { no(res); return true; }
        let id = '';
        try { id = decodeURIComponent(cancel[1]!); } catch { json(res, 404, { message: 'Not found.' }); return true; }
        // `?save=1` asks the run to save its work and stop. @req FR:reactor/sweep-driver/live.savestop
        const save = new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('save') === '1';
        const run = save ? driver.cancel(id, { save: true }) : driver.cancel(id);
        if (run) json(res, 200, publicRun(run)); else json(res, 404, { message: 'That run does not exist.' });
        return true;
      }
      return false;
    },
  };
}
