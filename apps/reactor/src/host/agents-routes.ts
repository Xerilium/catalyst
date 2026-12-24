/**
 * The routes of the agents list and of direct messages, under `/api/agents`. The host handler checks the origin before it calls them.
 * `/api/agents/open` is the chat's, so these routes leave it.
 * @req FR:reactor/releases/agents.list
 * @req FR:reactor/releases/engage.send
 */
import type { ServerResponse } from 'node:http';
import type { Agents } from './agents';
import type { DriverRoutes } from './driver/routes';
import { readJsonObject, sendJson as json } from './http';

const BASE = '/api/agents';
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const no = (res: ServerResponse) => json(res, 405, { message: 'Method not allowed.' });

export function createAgentRoutes(agents: Agents, desktop?: (id: string) => Promise<{ ok: boolean; message?: string }>): DriverRoutes {
  return {
    async handle(req, res, path) {
      if (path !== BASE && !path.startsWith(`${BASE}/`)) return false;
      if (path === `${BASE}/open`) return false;
      const method = req.method ?? 'GET';
      if (path === BASE) {
        if (method !== 'GET') { no(res); return true; }
        const bridge = agents.bridge();
        json(res, 200, { agents: await agents.list(new URL(req.url ?? path, 'http://host').searchParams.get('scope') ?? undefined), bridge, ...(bridge.reason ? { hint: bridge.reason } : {}) });
        return true;
      }
      if (path === `${BASE}/unread`) { if (method !== 'GET') no(res); else json(res, 200, await agents.unread()); return true; }
      if (path === `${BASE}/read`) {
        if (method !== 'POST') { no(res); return true; }
        const ok = await agents.read(str((await readJsonObject(req)).id));
        json(res, ok ? 200 : 404, ok ? { ok } : { message: 'No such agent.' });
        return true;
      }
      const m = /^\/api\/agents\/([^/]+)(?:\/(status|send|desktop))?$/.exec(path);
      if (!m) { json(res, 404, { message: 'Not found.' }); return true; }
      const id = decodeURIComponent(m[1]!);
      if (!m[2]) {
        if (method !== 'PUT') { no(res); return true; }
        const b = await readJsonObject(req);
        const a = await agents.update(id, { ...(typeof b.role === 'string' ? { role: b.role as never } : {}), ...(Array.isArray(b.scopes) ? { scopes: b.scopes as never } : {}) });
        if (a) json(res, 200, a); else json(res, 404, { message: 'No such agent.' });
        return true;
      }
      if (m[2] === 'status') {
        if (method !== 'GET') { no(res); return true; }
        const s = await agents.status(id);
        if (s) json(res, 200, s); else json(res, 404, { message: 'No such agent.' });
        return true;
      }
      if (method !== 'POST') { no(res); return true; }
      if (m[2] === 'desktop') {
        if (!desktop) { json(res, 409, { message: 'Open this session in Claude Desktop yourself. Reactor cannot open it here.' }); return true; }
        const r = await desktop(id);
        json(res, r.ok ? 200 : 409, r.ok ? { ok: true } : { message: r.message ?? 'Claude Desktop did not open.' });
        return true;
      }
      const r = await agents.send(id, str((await readJsonObject(req)).text));
      if (r.state === 'gone') json(res, 404, { message: 'This session is gone.' });
      else if (r.state === 'empty') json(res, 400, { message: 'Write a message first.' });
      else if (r.state === 'failed') json(res, 502, { message: r.message });
      else json(res, 200, r);
      return true;
    },
  };
}
