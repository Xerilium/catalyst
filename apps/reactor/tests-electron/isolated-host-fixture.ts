/**
 * Throwaway host process for the isolated host harness: the real line and the real HTTP host, a board from a fixture, and no GitHub.
 * After `start` it burns the CPU for REACTOR_FIXTURE_BURN_MS, and it stops once with exit code 3 when REACTOR_FIXTURE_CRASH names a marker file that does not exist.
 * @req FR:reactor/app/host.isolated
 */
import { existsSync, writeFileSync } from 'node:fs';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { createRpc } from '../src/host/rpc';
import { startHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

interface ParentPort { postMessage(m: unknown): void; on(ev: 'message', fn: (e: { data: unknown }) => void): void }
const parent = (process as unknown as { parentPort: ParentPort }).parentPort;
const rpc = createRpc({ postMessage: (m) => parent.postMessage(m), onMessage: (fn) => parent.on('message', (e) => fn(e.data)) });

const list: QueueList = { v: 1, at: '2026-12-24T00:00:00Z', user: 'octocat', rows: [], stalled: 0, hidden: 0 };
let host: Awaited<ReturnType<typeof startHost>> | undefined;

rpc.on('init', (d) => {
  const init = d as { secret: string; port: number };
  void (async () => {
    const store = createStore({ read: async () => list, ttlMs: 60_000, now: Date.now });
    host = await startHost({ store, secret: init.secret, ...(init.port ? { port: init.port } : {}) });
    rpc.emit('ready', { origin: host.origin, entry: host.entry, port: host.port });
  })();
});
rpc.handle('start', () => {
  rpc.emit('state', { active: 2, sweeping: true });
  const crash = process.env.REACTOR_FIXTURE_CRASH;
  if (crash && !existsSync(crash)) { writeFileSync(crash, 'x'); setTimeout(() => process.exit(3), 300); return; }
  const burn = Number(process.env.REACTOR_FIXTURE_BURN_MS ?? 0);
  if (burn) setTimeout(() => { const end = Date.now() + burn; while (Date.now() < end) { /* the host burns the CPU */ } }, 300);
});
rpc.handle('stop', () => undefined);
rpc.handle('close', async () => { await host?.close(); });
