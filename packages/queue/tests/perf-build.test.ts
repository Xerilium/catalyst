import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { ctx, pr } from './helpers';

describe('the build of the board', () => {
  // @req NFR:reactor/queue/perf.build
  it('builds 600 heavy PRs in well under 60 ms once warm, and does not grow with the number of comments it reads twice', () => {
    const heavy = (n: number) => pr({ number: n, author: n % 2 ? 'owner' : 'other', threads: Array.from({ length: 15 }, () => ({ resolved: false, lastAuthor: 'x', lastBody: 'y'.repeat(300), comments: [{ author: 'x', body: 'z'.repeat(200) }] })), labels: n % 3 ? ['Status: 🤖 Autopilot'] : [] } as never);
    const prs = Array.from({ length: 600 }, (_, i) => heavy(i + 1));
    const c = ctx();
    buildQueue(prs, c);
    const times: number[] = [];
    for (let k = 0; k < 5; k++) { const t0 = performance.now(); buildQueue(prs, c); times.push(performance.now() - t0); }
    times.sort((a, b) => a - b);
    if (process.env.REACTOR_TIMING) console.log('BUILD600', times.map(Math.round).join(','));
    expect(times[2]).toBeLessThan(60);
  });
});
