import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFollowups } from '../src/host/followups';
import { createFollowupRoutes } from '../src/host/followups-routes';

const line = (o: Record<string, unknown>) => `REACTOR-FOLLOWUP: ${JSON.stringify(o)}`;
const servers: Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); });

async function rig() {
  const posted: string[] = [];
  const fu = createFollowups({ file: join(mkdtempSync(join(tmpdir(), 'reactor-fur-')), 'f.json'), values: () => ({}), repos: () => ['acme/web', 'acme/api'], catalystRepo: () => 'xerilium/catalyst', autoOn: () => true, post: async (_k, t) => { posted.push(t); } });
  const routes = createFollowupRoutes(fu);
  const server = createServer((req, res) => { void routes.handle(req, res, (req.url ?? '').split('?')[0]!).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } }); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${base}${path}`, { method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) }); return { status: r.status, json: await r.json().catch(() => undefined) as Record<string, any> }; };
  return { fu, call, posted };
}

describe('the suggested task routes', () => {
  /** @req FR:reactor/followups/list.details @req FR:reactor/followups/list.start @req FR:reactor/followups/list.dismiss @req FR:reactor/followups/list.edit */
  it('lists the suggested tasks, edits the brief, starts with one POST, and dismisses', async () => {
    const r = await rig();
    await r.fu.report('acme/web#640', `${line({ repo: 'acme/web', kind: 'pr', title: 'One', brief: 'b' })}\n${line({ repo: 'acme/web', kind: 'pr', title: 'Two', brief: 'c' })}`);
    const list = (await r.call('GET', '/api/driver/followups')).json.items as { id: string; state: string }[];
    expect(list.map((f) => f.state)).toEqual(['waiting', 'waiting']);
    expect((await r.call('POST', `/api/driver/followups/${list[0]!.id}/edit`, { brief: 'new brief' })).json.followup.brief).toBe('new brief');
    expect((await r.call('POST', `/api/driver/followups/${list[0]!.id}/start`)).json.followup.state).toBe('queued');
    expect((await r.call('POST', `/api/driver/followups/${list[1]!.id}/dismiss`)).json.followup.state).toBe('dismissed');
    expect((await r.call('POST', `/api/driver/followups/${list[1]!.id}/start`)).status).toBe(409);
    expect((await r.call('POST', '/api/driver/followups/000000000000/start')).status).toBe(404);
    expect((await r.call('GET', `/api/driver/followups/${list[0]!.id}/start`)).status).toBe(405);
  });
  /** @req FR:reactor/followups/own.option.repos */
  it('answers the repos and the Catalyst repo for a PR', async () => {
    const r = await rig();
    expect((await r.call('GET', '/api/driver/followups/options?key=acme%2Fother%236')).json).toEqual({ repos: ['acme/other', 'acme/web', 'acme/api', 'xerilium/catalyst'], catalyst: 'xerilium/catalyst' });
  });
  /** @req FR:reactor/followups/own.post @req FR:reactor/followups/own.dedupe @req FR:reactor/followups/own.dedupe.allow */
  it('starts an owner suggested task, answers a match with 409, and refuses a repo outside the list', async () => {
    const r = await rig();
    const own = { key: 'acme/web#640', repo: 'acme/api', kind: 'pr', text: 'Add a retry to the client.' };
    expect((await r.call('POST', '/api/driver/followups/start-own', own)).json.followup.state).toBe('queued');
    const dup = await r.call('POST', '/api/driver/followups/start-own', own);
    expect(dup.status).toBe(409);
    expect(dup.json.match.title).toBe('Add a retry to the client.');
    expect((await r.call('POST', '/api/driver/followups/start-own', { ...own, repo: 'evil/x' })).status).toBe(403);
    expect(r.posted).toHaveLength(1);
  });
  it('leaves other paths alone', async () => {
    const r = await rig();
    expect((await r.call('GET', '/api/driver')).status).toBe(404);
  });
});
