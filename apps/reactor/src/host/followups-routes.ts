/**
 * The follow-up routes, under `/api/driver/followups`. The host handler checks the origin before it calls them.
 * @req FR:reactor/followups/list
 * @req FR:reactor/followups/own
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DriverRoutes } from './driver/routes';
import type { Followups } from './followups';

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const body = (req: IncomingMessage): Promise<Record<string, unknown>> => new Promise((ok) => {
  let s = '';
  req.on('data', (c: Buffer) => { s += c.toString('utf8'); if (s.length > 64_000) req.destroy(); });
  req.on('end', () => { try { const x: unknown = JSON.parse(s || '{}'); ok(x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {}); } catch { ok({}); } });
  req.on('error', () => ok({}));
});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Reactor's own prefix, so no route takes a path from a page. */
const BASE = '/api/driver/followups';

export function createFollowupRoutes(fu: Followups, changed: () => void = () => undefined): DriverRoutes {
  return {
    async handle(req, res, path) {
      if (path !== BASE && !path.startsWith(`${BASE}/`)) return false;
      const method = req.method ?? 'GET';
      if (path === BASE) { if (method !== 'GET') json(res, 405, { message: 'Method not allowed.' }); else json(res, 200, { items: fu.list() }); return true; }
      // The repos and kinds the Comment box offers for a PR. @req FR:reactor/followups/own.option.repos
      if (path === `${BASE}/options`) {
        if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
        json(res, 200, fu.options(new URL(req.url ?? path, 'http://host').searchParams.get('key') ?? ''));
        return true;
      }
      if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
      const b = await body(req);
      if (path === `${BASE}/start-own`) {
        const r = await fu.startOwn({ pr: str(b.key), repo: str(b.repo), kind: str(b.kind), text: str(b.text), anyway: b.anyway === true });
        if (r.ok) { changed(); json(res, 200, { followup: r.followup }); } else json(res, r.status, { message: r.message, ...(r.match ? { match: r.match } : {}) });
        return true;
      }
      const m = /^\/api\/driver\/followups\/([0-9a-f]{12})\/(start|dismiss|edit)$/.exec(path);
      if (!m) { json(res, 404, { message: 'Not found.' }); return true; }
      const r = m[2] === 'start' ? fu.start(m[1]!) : m[2] === 'dismiss' ? fu.dismiss(m[1]!) : fu.edit(m[1]!, str(b.brief));
      if (r.ok) { changed(); json(res, 200, { followup: r.followup }); } else json(res, r.status, { message: r.message });
      return true;
    },
  };
}
