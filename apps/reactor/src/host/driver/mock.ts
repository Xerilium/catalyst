/**
 * A scripted runner and sampler for visual checks (`REACTOR_MOCK_RUNNER=1`). They start no process and read no machine state.
 */
import { createDispatcher, type AgentDispatcher } from '../dispatch';
import { reactorPath } from '../userdir';
import type { Clock } from './driver';
import type { LaunchSpec, RunHandle, RunResult, Runner } from './runner';
import type { Sampler, TreeStat } from './sampler';
import type { Worktrees } from './worktree';

/** A cheap seeded random, so a scripted session looks the same on each start. */
function rng(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

/** A runner whose runs last 25 to 60 seconds and end by themselves. The AI test ends in 2 seconds, and fails with `verifyFails`. */
export function mockRunner({ after = (fn: () => void, ms: number) => { const t = setTimeout(fn, ms); t.unref?.(); }, random = rng(7), verifyFails = false }: { after?: (fn: () => void, ms: number) => void; random?: () => number; verifyFails?: boolean } = {}): Runner {
  let pid = 90_000;
  return {
    name: 'cli',
    ownFolder: true,
    canLaunch: () => true,
    async launch(spec: LaunchSpec): Promise<RunHandle> {
      let finish: (r: RunResult) => void = () => undefined;
      const done = new Promise<RunResult>((ok) => { finish = ok; });
      if (spec.work.id === 'verify') {
        after(() => finish(verifyFails ? { ok: false, error: 'The agent reported an error: Scripted test failure.', retryable: false } : { ok: true, text: 'OK' }), 2_000);
        return { pid: ++pid, done, cancel: () => finish({ ok: false, cancelled: true }) };
      }
      const fails = random() < 0.15;
      after(() => finish(fails ? { ok: false, error: 'Scripted failure.', retryable: false } : { ok: true }), 25_000 + Math.floor(random() * 35_000));
      return { pid: ++pid, done, cancel: () => finish({ ok: false, cancelled: true }) };
    },
  };
}

/**
 * A sampler whose load rises and falls in waves, so the ring, the hold, and the resume show.
 * With `real`, the usage comes from the process list of this machine, which is a read only.
 */
export function mockSampler({ now = () => Date.now(), real }: { now?: () => number; real?: Sampler['usage'] } = {}): Sampler {
  return {
    async machine() {
      const t = now() / 1000;
      return { cpu: Math.round((50 + 38 * Math.sin(t / 45)) * 10) / 10, mem: Math.round((58 + 18 * Math.sin(t / 90 + 1)) * 10) / 10 };
    },
    async tree(pids) {
      const t = now() / 1000;
      return new Map<number, TreeStat>(pids.map((p) => [p, { cpu: Math.round((12 + 10 * Math.sin(t / 15 + p)) * 10) / 10 + 10, memMB: 300 + (p % 7) * 90, servers: p % 3 === 0 ? 1 : 0 }]));
    },
    async usage(q) {
      if (real) return real(q);
      const { runPids, runs = [] } = q;
      const n = runPids.length;
      const mine = (i: number) => (runs[i] ? { reactor: true, run: runs[i]!.key } : { reactor: false });
      return {
        ok: true,
        mem: [
          { label: 'Google Chrome', procs: 23, reactor: 0, memMB: 3174, memPct: 19.4, cpu: 14.2 },
          { label: 'Claude', procs: 2 + n * 2, reactor: n * 2, memMB: 1100 + n * 450, memPct: 9.5, cpu: 6 },
          { label: 'Docker', procs: 6, reactor: 0, memMB: 1946, memPct: 11.9, cpu: 3.1 },
        ],
        cpu: [
          { label: 'Google Chrome', procs: 23, reactor: 0, memMB: 3174, memPct: 19.4, cpu: 14.2 },
          { label: 'Dev servers', stem: 'vite', procs: 2, reactor: 1, memMB: 420, memPct: 2.6, cpu: 9.4 },
          { label: 'Claude', procs: 2 + n * 2, reactor: n * 2, memMB: 1100 + n * 450, memPct: 9.5, cpu: 6 },
        ],
        servers: { reactor: Math.min(1, n), other: 2 },
        sessions: { reactor: n, other: 2 },
        sessionList: [
          ...runPids.map((pid, i) => ({ pid, label: 'Claude', command: 'claude …', memMB: 340 + i * 60, cpu: 4.2, ...mine(i), folder: `run-${i + 1}` })),
          { pid: 4242, label: 'Claude', command: 'claude …', reactor: false, memMB: 610, cpu: 1.4, folder: 'catalyst' },
          { pid: 4243, label: 'Claude', command: 'claude --resume …', reactor: false, memMB: 380, cpu: 0.6 },
        ],
        serverList: [
          ...(n ? [{ pid: 4300, label: 'Dev servers', stem: 'vite', command: 'node vite …', memMB: 210, cpu: 3.1, ...mine(0) }] : []),
          { pid: 4301, label: 'Dev servers', stem: 'next', command: 'node next …', reactor: false, memMB: 480, cpu: 2.2 },
          { pid: 4302, label: 'Node.js', stem: 'server.js', command: 'node server.js …', reactor: false, memMB: 96, cpu: 0.4 },
        ],
      };
    },
  };
}

/** A worktree provider that makes nothing. */
export const mockWorktrees: Worktrees = { prepare: async () => ({ dir: '', cleanup: async () => undefined }) };

/** A dispatcher on a file of its own, fed with demo requests, so the real queue stays as it is. */
export function mockDispatcher({ file = reactorPath('mock', 'dispatches.json'), clock }: { file?: string; clock: Clock }): AgentDispatcher {
  const d = createDispatcher({ file });
  const kinds = ['sweep', 'review', 'assist', 'sweep'] as const;
  let n = 0;
  const feed = () => { n++; d.dispatch({ key: `demo/app#${100 + (n % 9)}`, kind: kinds[n % kinds.length]!, repoClass: 'other' }); };
  for (let i = 0; i < 6; i++) feed();
  clock.every(() => { if (d.list().filter((r) => r.status === 'queued').length < 2) feed(); }, 20_000);
  return d;
}
