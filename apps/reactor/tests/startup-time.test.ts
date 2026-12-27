import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { flushLazy, setLazyWrites } from '../src/host/atomic';
import { Poller } from '@xerilium/catalyst-queue/poll';
import { createHostDriver } from '../src/host/driver/host';
import { hostActions, hostStore, pollStore } from '../src/host/queue';

const NOW = Date.parse('2026-12-24T00:00:00Z');
const facts = (i: number) => ({ url: `https://github.com/o/r/pull/${i}`, repo: 'o/r', number: i, title: `PR ${i}`, author: 'a', draft: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', labels: [], reviews: [], threads: Array.from({ length: 20 }, () => ({ resolved: false, lastAuthor: 'x', lastBody: 'y'.repeat(300), comments: [] })), files: Array.from({ length: 30 }, (_, k) => ({ path: `src/f${k}.ts`, additions: 1, deletions: 1 })), checks: [] });
const PRS = Array.from({ length: 300 }, (_, i) => ({ repo: 'o/r', meta: 'm', ci: 'c', facts: facts(i + 1), seenAt: NOW, checked: true }));

describe('the start of the host with the state of a heavy week', () => {
  // The host writes its state files lazily, so the test does too.
  beforeAll(() => setLazyWrites(true));
  afterAll(() => { flushLazy(); setLazyWrites(false); });
  // @req NFR:reactor/sweep-driver/perf.startup
  it('builds the board store and the driver from 300 PRs, 400 runs, and 200 requests in well under half a second, with no one step of 100 ms', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-start-'));
    mkdirSync(dir, { recursive: true });
    const env = { REACTOR_DIR: dir, REACTOR_MOCK_RUNNER: '1', REACTOR_POLL_FILE: join(dir, 'poll.json'), REACTOR_RUNS_FILE: join(dir, 'runs.json'), HOME: dir } as unknown as NodeJS.ProcessEnv;
    const p = new Poller({}, () => NOW);
    p.restore({ v: 1, prs: PRS, repos: [{ name: 'o/r', nextAt: NOW + 60_000, checkedAt: NOW }], budget: {}, lastReadAt: NOW - 1000 } as never, NOW);
    pollStore(env).save(p);
    const runs = Array.from({ length: 400 }, (_, i) => ({ id: `run${i}`, key: `o/r#${(i % 300) + 1}`, kind: 'sweep', backend: 'cli', startedAt: '2026-12-20T10:00:00Z', endedAt: '2026-12-20T10:05:00Z', status: 'done', servers: 0, attempt: 1, outcome: 'x'.repeat(400) }));
    writeFileSync(join(dir, 'runs.json'), JSON.stringify({ v: 1, runs }));
    const requests = Array.from({ length: 200 }, (_, i) => ({ id: `q${i}`, key: `o/r#${i + 1}`, kind: 'sweep', repoClass: 'catalyst', command: '/c', at: `2026-12-2${i % 9}T10:00:00Z`, status: i < 20 ? 'queued' : 'done' }));
    writeFileSync(join(dir, 'dispatch.json'), JSON.stringify({ v: 1, requests }));
    const steps: [string, number][] = [];
    const time = <T>(what: string, fn: () => T): T => { const t0 = performance.now(); try { return fn(); } finally { steps.push([what, performance.now() - t0]); } };
    const t0 = performance.now();
    const actions = time('actions', () => hostActions(dir, env));
    const store = time('store', () => hostStore(dir, env, actions));
    const host = time('driver', () => createHostDriver({ appDir: dir, env, actions, store } as never));
    time('start', () => host.driver.start());
    const total = performance.now() - t0;
    void host.driver.stop();
    // Printed so the number of a slow machine shows in the output of the test.
    if (process.env.REACTOR_TIMING) console.log('STARTUP', Math.round(total), steps.map(([w, ms]) => `${w}=${Math.round(ms)}`).join(' '));
    expect(total).toBeLessThan(500);
    for (const [what, ms] of steps) expect(ms, what).toBeLessThan(100);
  }, { retry: 2 });
});
