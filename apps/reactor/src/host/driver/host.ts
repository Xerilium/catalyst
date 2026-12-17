/**
 * Builds the sweep driver for a host: the real edges, or the scripted ones when `REACTOR_MOCK_RUNNER=1`.
 */
import { readFileSync } from 'node:fs';
import { execTool } from '../proc';
import type { Actions } from '../actions';
import { createDispatcher, dispatchFile } from '../dispatch';
import { noLog, type Log } from '../log';
import { policyFile } from '../queue';
import type { Store } from '../store';
import { reactorPath } from '../userdir';
import { createDriver, realClock, type Driver } from './driver';
import { createUiExecutor } from './executor';
import { createPreflight, type Preflight } from './preflight';
import { createGovernor, parseLimits } from './governor';
import { mockDispatcher, mockRunner, mockSampler, mockWorktrees } from './mock';
import { createRegistry, runsFile } from './registry';
import { cliRunner, managerRunner, reapOrphans, sdkRunner } from './runner';
import { createLock, lockFile } from './lock';
import { createDriverRoutes, type DriverRoutes } from './routes';
import { createSampler } from './sampler';
import { ghFacts, readLists, type Proc } from './safety';
import { createWorktrees } from './worktree';
import { installHook } from './guard';

/** The settings of the policy file, as text. A file that cannot be read gives none. @req FR:reactor/sweep-driver/switch.config.file */
export function readValues(file: string | undefined): Record<string, string> {
  try {
    const json = file ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(json).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch { return {}; }
}

/** Through the launcher. @req FR:reactor/app/host.launch */
const proc: Proc = (cmd, args, env) => execTool(cmd, args, { env, maxBuffer: 8 * 1024 * 1024, timeout: 10 * 60_000 }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }));

/** A probe: it answers in 20 seconds at most, and never throws. */
const probe: Proc = (cmd, args, env) => execTool(cmd, args, { env, timeout: 20_000 }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }));

export interface HostDriver { driver: Driver; routes: DriverRoutes; /** The check before the switch turns on. */ preflight: () => Promise<Preflight>; /** Takes the host lock and starts the driver, or holds it while another host runs. */ start(): void; /** Stops the driver, waits for its runs, and frees the lock. */ stop(): Promise<void> }

/** How often a host that waits for the lock tries again. */
const LOCK_RETRY_MS = 30_000;
/** How often the host checks again what runs need. @req FR:reactor/sweep-driver/switch.state.check */
const CHECK_MS = 60_000;

/**
 * @req FR:reactor/sweep-driver/switch.never.writer
 * @req FR:reactor/sweep-driver/arc.seam
 */
export function createHostDriver({ appDir, env = process.env, actions, store, log = noLog, manager }: { appDir: string; env?: NodeJS.ProcessEnv; actions: Actions; store: Store; log?: Log; /** Whether a Sweep Manager runs. */ manager?: () => Promise<boolean> }): HostDriver {
  const values = () => readValues(policyFile(env, appDir));
  const mock = env.REACTOR_MOCK_RUNNER === '1';
  const clock = realClock;
  const governor = createGovernor({ limits: () => parseLimits(values()) });
  const registry = createRegistry({ file: mock ? reactorPath('mock', 'runs.json') : runsFile(env) });
  const write = (e: string, f: Record<string, unknown>) => log.write(e, f);
  // No default folder: with none set, each run clones into an empty folder. @req FR:reactor/sweep-driver/run.worktree.root
  const checkouts = () => env.REACTOR_CHECKOUTS || values()['queue.checkouts']?.split(',')[0]?.trim() || '';
  const gh = (cmd: string, args: string[]) => proc(cmd, args, process.env).then((r) => { if (r.code !== 0) throw new Error('gh failed'); return r.out; });
  const executor = mock
    ? createUiExecutor({ runners: [mockRunner()], lists: () => readLists(values()), worktrees: mockWorktrees, log: write })
    : createUiExecutor({
      runners: [managerRunner(), sdkRunner(), cliRunner()],
      lists: () => readLists(values()),
      // The hook file is written again before each run; a run with no hook does not start. @req FR:reactor/sweep-driver/switch.never.hook
      settings: () => installHook(reactorPath('hooks', 'guard.cjs')),
      worktrees: createWorktrees({ checkouts }),
      env,
      log: write,
      // The only merge path. @req FR:reactor/sweep-driver/merge
      merge: () => ({
        facts: ghFacts(gh),
        holders: async () => [(await store.get()).user, values()['queue.agent.chief'] ?? ''].filter(Boolean),
        autopilotLabel: values()['queue.label.autopilot'] || 'Autopilot',
        run: proc,
        log: write,
      }),
    });
  // One driver per user. @req FR:reactor/sweep-driver/run.lock
  const lock = createLock({ file: mock ? reactorPath('mock', 'host.lock') : lockFile(env) });
  let holder: number | undefined;
  // The last check, kept fresh at start, every minute, and on each check the page asks for. @req FR:reactor/sweep-driver/switch.state.check
  let last: Preflight | undefined;
  let checking: (() => void) | undefined;
  let retry: (() => void) | undefined;
  let running = false;
  const begin = (): boolean => {
    if (!lock.take()) { holder = lock.holder() ?? 0; return false; }
    holder = undefined;
    retry?.(); retry = undefined;
    running = true;
    driver.start();
    return true;
  };
  const driver = createDriver({
    executors: [executor],
    dispatcher: mock ? mockDispatcher({ clock }) : createDispatcher({ file: dispatchFile(env) }),
    comments: {
      list: () => (mock ? [] : actions.get().comments),
      consume: (c) => { if (actions.get().comments.some((x) => x.key === c.key && x.at === c.at)) actions.clearComment(c.key); },
    },
    registry, governor, sampler: mock ? mockSampler() : createSampler(), values, clock, file: mock ? reactorPath('mock', 'driver.json') : undefined, log: write,
    blocked: () => (holder !== undefined ? `Another Reactor (process ${holder}) runs the sweep. Quit it to run the sweep here.` : undefined),
    ...(mock ? {} : { reap: (pids: number[]) => reapOrphans(pids) }),
    check: () => last,
  });
  // An action saved may be a new request. @req FR:reactor/sweep-driver/run.tick
  actions.subscribe(() => driver.poke());
  // A mock run needs no Claude Code; `REACTOR_MOCK_AUTH=out` shows the signed-out check. @req FR:reactor/sweep-driver/preflight.check
  const mockProbe: Proc = async (_c, args) => (args[0] === 'auth' ? { code: 0, out: JSON.stringify({ loggedIn: env.REACTOR_MOCK_AUTH !== 'out' }) } : { code: 0, out: '' });
  const raw = createPreflight({ proc: mock ? mockProbe : probe, values, env: process.env, ...(manager ? { manager } : {}) });
  const preflight = async (): Promise<Preflight> => { const p = await raw(); last = p; driver.poke(); return p; };
  const recheck = () => { preflight().catch((e: unknown) => log.write('driver.failure', { error: e instanceof Error ? e.message : String(e) })); };
  return {
    driver, routes: createDriverRoutes(driver, preflight), preflight,
    start() {
      recheck();
      checking = clock.every(recheck, CHECK_MS);
      if (begin()) return;
      log.write('driver.locked', { pid: holder });
      retry = clock.every(() => { begin(); }, LOCK_RETRY_MS);
    },
    async stop() {
      retry?.(); retry = undefined;
      checking?.(); checking = undefined;
      if (running) { running = false; await driver.stop(); }
      lock.release();
    },
  };
}
