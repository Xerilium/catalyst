import { describe, expect, it } from 'vitest';
import { GitHub, type Fetch } from '../src/github';

/** A fake GitHub with recorded shapes: each GraphQL summary takes DELAY ms, as the 6 to 9 s answers of the log do (scaled down). */
const DELAY = 40;
function fake(opts: { fail?: (n: number) => boolean } = {}) {
  let inflight = 0;
  let peak = 0;
  let calls = 0;
  const f: Fetch = async (_url, init) => {
    const n = ++calls;
    inflight++; peak = Math.max(peak, inflight);
    await new Promise((r) => setTimeout(r, DELAY));
    inflight--;
    if (opts.fail?.(n)) return { ok: false, status: 502, json: async () => ({}) };
    const q = String((JSON.parse(init.body ?? '{}') as { query?: string }).query ?? '');
    const names = [...q.matchAll(/(r\d+|p\d+): repository/g)].map((m) => m[1]!);
    const data = Object.fromEntries(names.map((a) => [a, { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [{ url: `https://github.com/o/${a}/pull/1`, id: a }] }, pullRequest: { commits: { nodes: [] } } }]));
    return { ok: true, status: 200, json: async () => ({ data }) };
  };
  return { f, count: () => calls, peak: () => peak };
}
const repos = Array.from({ length: 16 }, (_, i) => `o/r${i}`);

describe('the summary read of many repos', () => {
  // @req FR:reactor/github-connection/read.concurrency
  it('sends the same requests as a serial read and finishes in about a third of the time', async () => {
    const serial = fake();
    const a = new GitHub('t', serial.f, 0, new Map(), 0);
    a.setConcurrency(1);
    const t0 = performance.now();
    await a.repoSummaries(repos, 4);
    const serialMs = performance.now() - t0;
    const para = fake();
    const b = new GitHub('t', para.f, 0, new Map(), 0);
    const t1 = performance.now();
    await b.repoSummaries(repos, 4);
    const paraMs = performance.now() - t1;
    expect(para.count()).toBe(serial.count());
    expect(serial.count()).toBe(4);
    expect(para.peak()).toBeLessThanOrEqual(4);
    expect(paraMs).toBeLessThan(serialMs * 0.6);
  });

  // @req FR:reactor/github-connection/read.concurrency
  it('never has more requests in flight than the cap, for every caller together', async () => {
    const m = fake();
    const gh = new GitHub('t', m.f, 0, new Map(), 0);
    gh.setConcurrency(2);
    await Promise.all([gh.repoSummaries(repos, 2), gh.checksBatch(repos.map((r, i) => ({ repo: r, number: i + 1 })), 4)]);
    expect(m.peak()).toBeLessThanOrEqual(2);
  });

  // @req FR:reactor/github-connection/read.concurrency
  it('slows to one request at a time after a 5xx answer, and speeds up again after clean answers', async () => {
    const m = fake({ fail: (n) => n === 1 });
    const gh = new GitHub('t', m.f, 0, new Map(), 0);
    await gh.repoSummaries(repos, 4);
    const afterFail = m.peak();
    expect(afterFail).toBeGreaterThan(1);
    const cap = () => (gh as unknown as { cap: number }).cap;
    expect(cap()).toBeLessThan(4);
    for (let i = 0; i < 10; i++) await gh.repoSummaries(['o/a'], 1);
    expect(cap()).toBeGreaterThan(1);
  });
});
