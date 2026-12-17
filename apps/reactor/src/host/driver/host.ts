/**
 * Builds the sweep driver for a host: the real edges, or the scripted ones when `REACTOR_MOCK_RUNNER=1`.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Actions } from '../actions';
import { createDispatcher, dispatchFile } from '../dispatch';
import { noLog, type Log } from '../log';
import { policyFile } from '../queue';
import type { Store } from '../store';
import { reactorPath } from '../userdir';
import { createDriver, realClock, type Driver } from './driver';
import { createUiExecutor } from './executor';
import { createGovernor, parseLimits } from './governor';
import { mockDispatcher, mockRunner, mockSampler, mockWorktrees } from './mock';
import { createRegistry, runsFile } from './registry';
import { cliRunner, managerRunner, sdkRunner } from './runner';
import { createDriverRoutes, type DriverRoutes } from './routes';
import { createSampler } from './sampler';
import { ghFacts, readLists, type Proc } from './safety';
import { createWorktrees } from './worktree';

/** The settings of the policy file, as text. A file that cannot be read gives none. @req FR:reactor/sweep-driver/switch.config.file */
export function readValues(file: string | undefined): Record<string, string> {
  try {
    const json = file ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(json).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch { return {}; }
}

const proc: Proc = (cmd, args, env) => new Promise((ok) => {
  execFile(cmd, args, { env, windowsHide: true, shell: process.platform === 'win32', maxBuffer: 8 * 1024 * 1024, timeout: 10 * 60_000 }, (e, out, err) => ok({ code: e ? ((e as { code?: unknown }).code as number) || 1 : 0, out: `${out}${err}` }));
});

export interface HostDriver { driver: Driver; routes: DriverRoutes; start(): void; stop(): void }

/**
 * @req FR:reactor/sweep-driver/switch.never.writer
 * @req FR:reactor/sweep-driver/arc.seam
 */
export function createHostDriver({ appDir, env = process.env, actions, store, log = noLog }: { appDir: string; env?: NodeJS.ProcessEnv; actions: Actions; store: Store; log?: Log }): HostDriver {
  const values = () => readValues(policyFile(env, appDir));
  const mock = env.REACTOR_MOCK_RUNNER === '1';
  const clock = realClock;
  const governor = createGovernor({ limits: () => parseLimits(values()) });
  const registry = createRegistry({ file: mock ? reactorPath('mock', 'runs.json') : runsFile(env) });
  const write = (e: string, f: Record<string, unknown>) => log.write(e, f);
  const checkouts = () => env.REACTOR_CHECKOUTS || values()['queue.checkouts']?.split(',')[0]?.trim() || join(homedir(), 'dev');
  const gh = (cmd: string, args: string[]) => proc(cmd, args, process.env).then((r) => { if (r.code !== 0) throw new Error('gh failed'); return r.out; });
  const executor = mock
    ? createUiExecutor({ runners: [mockRunner()], lists: () => readLists(values()), worktrees: mockWorktrees, log: write })
    : createUiExecutor({
      runners: [managerRunner(), sdkRunner(), cliRunner()],
      lists: () => readLists(values()),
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
  const driver = createDriver({
    executors: [executor],
    dispatcher: mock ? mockDispatcher({ clock }) : createDispatcher({ file: dispatchFile(env) }),
    comments: {
      list: () => (mock ? [] : actions.get().comments),
      consume: (c) => { if (actions.get().comments.some((x) => x.key === c.key && x.at === c.at)) actions.clearComment(c.key); },
    },
    registry, governor, sampler: mock ? mockSampler() : createSampler(), values, clock, file: mock ? reactorPath('mock', 'driver.json') : undefined, log: write,
  });
  // An action saved may be a new request. @req FR:reactor/sweep-driver/run.tick
  actions.subscribe(() => driver.poke());
  return { driver, routes: createDriverRoutes(driver), start: () => driver.start(), stop: () => driver.stop() };
}
