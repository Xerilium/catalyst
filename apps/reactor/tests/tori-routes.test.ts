import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createToriHost } from '../src/host/tori/host';
import type { Driver } from '../src/host/driver/driver';

let onPass: (() => void | Promise<void>) | undefined;
const driver = { onPass: (fn: () => void | Promise<void>) => { onPass = fn; }, view: () => ({ queue: { items: [], counts: { running: 0, worklist: 0 } } }), runs: () => [], autoOn: () => false, poke: () => undefined } as unknown as Driver;

let server: Server | undefined;
let stop = () => undefined as void;
afterEach(async () => { stop(); await new Promise<void>((r) => (server ? server.close(() => r()) : r())); server = undefined; });

async function rig(values: Record<string, string> = {}) {
  const saved: Record<string, string>[] = [];
  const host = createToriHost({
    driver, file: join(mkdtempSync(join(tmpdir(), 'tori-r-')), 'tori.json'), values: () => values, put: (p) => { saved.push(p); Object.assign(values, p); },
    createIssue: async () => ({ url: 'x' }), complete: async () => '[]', log: () => undefined, notify: () => undefined,
  });
  stop = host.stop;
  server = createServer((req, res) => { void host.routes.handle(req, res, new URL(req.url ?? '/', 'http://x').pathname).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } }); });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (path: string, body?: unknown) => { const r = await fetch(base + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, body: (await r.json()) as Record<string, any> }; };
  return { call, saved, values };
}

// @req FR:reactor/tori/run.sweep
describe('Tori checks on each sweep pass', () => {
  it('checks only when the driver reports a pass, never on a timer of her own', async () => {
    vi.useFakeTimers();
    try {
      onPass = undefined;
      const r = await rig();
      expect(onPass).toBeDefined();
      const before = (await r.call('/api/tori/status')).body.checkedAt;
      await vi.advanceTimersByTimeAsync(3 * 3_600_000);
      expect((await r.call('/api/tori/status')).body.checkedAt).toBe(before);
      await onPass!();
      expect((await r.call('/api/tori/status')).body.checkedAt).not.toBe(before);
    } finally { vi.useRealTimers(); }
  });
});

// @req FR:reactor/tori/run.fix
// @req FR:reactor/tori/run.cost
describe('the Tori fix route', () => {
  it('starts off, with the hourly cap in the cost line and the offer, and keeps the day cap', async () => {
    const r = await rig();
    const s = (await r.call('/api/tori/status')).body;
    expect(s.fixing).toBe(false);
    expect(s.copy).toBe('Uses AI, only while a sweep runs. At most 4 checks per hour.');
    expect(s.offer.text).toContain('At most 4 checks per hour');
    expect(s.budget).toMatchObject({ max: 4, day: { max: 24 } });
  });
  it('turns Let Tori fix problems on and off through POST /api/tori/fix, and refuses anything but a boolean', async () => {
    const r = await rig();
    const on = await r.call('/api/tori/fix', { on: true });
    expect(on.status).toBe(200);
    expect(on.body.fixing).toBe(true);
    expect(on.body.offer).toBeUndefined();
    expect(r.saved).toEqual([{ 'tori.fix': 'true' }]);
    const off = await r.call('/api/tori/fix', { on: false });
    expect(off.body.fixing).toBe(false);
    expect(r.saved.at(-1)).toEqual({ 'tori.fix': 'false' });
    expect((await r.call('/api/tori/fix', { on: 'yes' })).status).toBe(400);
    expect((await r.call('/api/tori/fix', {})).status).toBe(400);
  });
  it('reads the caps the owner set', async () => {
    const r = await rig({ 'tori.maxTurnsPerHour': '2', 'tori.maxTurnsPerDay': '6' });
    const s = (await r.call('/api/tori/status')).body;
    expect(s.copy).toBe('Uses AI, only while a sweep runs. At most 2 checks per hour.');
    expect(s.budget).toMatchObject({ max: 2, day: { max: 6 } });
  });
  it('answers a plain sentence, and keeps running, when the save fails', async () => {
    const values: Record<string, string> = {};
    const host = createToriHost({ driver, file: join(mkdtempSync(join(tmpdir(), 'tori-r-')), 'tori.json'), values: () => values, put: () => { throw new Error('Cannot save tori.fix.'); }, createIssue: async () => ({ url: 'x' }), complete: async () => '[]', log: () => undefined, notify: () => undefined });
    stop = host.stop;
    server = createServer((req, res) => { void host.routes.handle(req, res, new URL(req.url ?? '/', 'http://x').pathname); });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    for (const [path, body] of [['/api/tori/fix', { on: true }], ['/api/tori/offer', { answer: 'on' }]] as const) {
      const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { message: string }).message).toContain('Cannot save');
    }
  });
});

// @req FR:reactor/tori/run.fix
describe('the Tori settings', () => {
  it('are settings Reactor can save, so the switch and the offer can turn her on', async () => {
    const { isSettingKey } = await import('@xerilium/catalyst-queue/settings');
    for (const k of ['tori.fix', 'tori.maxTurnsPerHour', 'tori.maxTurnsPerDay', 'tori.issues.confirm']) expect(isSettingKey(k)).toBe(true);
  });
});

// @req FR:reactor/releases/attention.badge.one
describe('the read route of Tori', () => {
  it('answers her status with the unread count after a read', async () => {
    const r = await rig();
    const s = await r.call('/api/tori/read', {});
    expect(s.status).toBe(200);
    expect(s.body.unread).toBe(0);
    expect((await r.call('/api/tori/status')).body.unread).toBe(0);
  });
});
