/**
 * Builds the sweep driver for a host: the real edges, or the scripted ones when `REACTOR_MOCK_RUNNER=1`. `REACTOR_MOCK_USAGE=real` reads the real process list with the scripted runner.
 */
import { sweepSaid } from './words';
import { createAgents, noSessionTools, type SessionTools } from '../agents';
import { withApiBase } from '../api-base';
import { createAgentRoutes } from '../agents-routes';
import { createDesktopBridge } from '../agents-bridge';
import { mockSessionTools } from '../agents-mock';
import { repoOfClone } from '../agents-repo';
import { claudeComplete } from '../tori/complete';
import { createTldr } from '../tldr';
import { setStateLog } from '../atomic';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { approxMB, createMemory, type AppMetric } from './memory';
import { readFootprint } from './footprint';
import type { CacheStat, Run } from './types';
import { execTool } from '../proc';
import { createStaleWip } from './stale-wip';
import { actionsFile, readState, stateFile, type Actions } from '../actions';
import { createDispatcher, dispatchFile } from '../dispatch';
import { noLog, type Log } from '../log';
import type { RuntimeChange } from '@xerilium/catalyst-queue/poll';
import { createThreadResolver } from './resolve-threads';
import { cleanOrphanScans } from './disk';
import { diskHooks, diskMeter } from './worktree';
import { watchStalls } from '../stall';
import { createBlockWatch, setActiveWatch } from '../blockwatch';
import { syncBuiltinESMExports } from 'node:module';
/** The real module object of a built-in, which a wrapper can replace functions on. */
const builtin = (name: string): Record<string, unknown> | undefined => (process as unknown as { getBuiltinModule?: (n: string) => Record<string, unknown> }).getBuiltinModule?.(name);
import { createToriActs } from './tori-propose';
import { randomUUID } from 'node:crypto';
import { auditFile, auditTo, autopilotLabelOf, policyFile, runWork, wipLabelOf } from '../queue';
import type { Store } from '../store';
import { quotaOf } from './quota';
import { ackStore } from '../acks';
import type { HostStore } from '../queue';
import { reactorPath } from '../userdir';
import { configNote, createDriver, realClock, type ConfigChange, type Driver } from './driver';
import { agentKindOf, createUiExecutor } from './executor';
import { createDoctor } from './doctor';
import { cloudSessions, collectionOfRepo, createCloudExecutor, runInOf, type CloudExec } from './executor-cloud';
import { collectionNotes, type CollectionState } from './collections';
import { decisionStore } from '../decisions';
import { chatAskDecision } from '../chat/ask-decision';
import { verdictStore } from '../verdicts';
import { pinStore } from '../pins';
import { createLive, liveHandle, type ServerProc } from '../live';
import { createSteps } from './steps';
import { prLabel } from '@xerilium/catalyst-queue/settings';
import { bundledCatalyst, createDeps, installOf, bundledPlaybook } from './deps';
import { readGate } from '../read-gate';
import { causeOf, detailLine } from './errors';
import { join } from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { createCloudRoutes, reconcileCloud } from './executor-cloud-routes';
import { createCloudSetup, loadPty, terminalApp } from './executor-cloud-setup';
import { createCloudStore } from './executor-cloud-store';
import { createContextStore } from './context';
import { adoptedStore } from '../adopted';
import { createStatusPlanner } from './status';
import { commandFor, GitHubWriter, repoClassOf } from '@xerilium/catalyst-queue/write';
import { TERSE_PROMPT, terseOn } from '@xerilium/catalyst-queue/terse';
import { tokenSource } from '../token';
import { createPreflight, type Preflight } from './preflight';
import { createSignIn } from './signin';
import { createGovernor, parseLimits } from './governor';
import { mockCloudSetup, mockDispatcher, mockLiveServers, mockRunner, mockSampler, mockWorktrees } from './mock';
import { createRegistry, runsFile } from './registry';
import { createBriefs } from '../briefs';
import { createLaunch } from '../launch';
import { createToriHost } from '../tori/host';
import { setToriSource } from '../tori/rows';
import { CATALYST_REPO } from '../chat/issue';
import { agentChoice, briefModel } from '@xerilium/catalyst-queue/settings';
import { adoptRun, prepareRuns, processStart, sameProcess } from './adopt';
import { cliRunner, killTree, reapGroup, reapOrphans, sdkRunner } from './runner';
import { createLock, lockFile } from './lock';
import { createDesktop } from './desktop';
import { createDriverRoutes, type DriverRoutes } from './routes';
import { createFollowups } from '../followups';
import { createFollowupRoutes } from '../followups-routes';
import { createSuggestionRoutes, createSuggestions } from '../suggestions';
import { RELEASES } from '../catalyst';
import { knownRepos } from '@xerilium/catalyst-queue/policy';
import { prExcluded } from '@xerilium/catalyst-queue/exclude';
import { GitHub } from '@xerilium/catalyst-queue/github';
import { loadPolicy } from '@xerilium/catalyst-queue/read';
import { createWebRead, parseHosts, type WebReadDeps } from '../webread';
import { homedir } from 'node:os';
import { createChat } from '../chat/chat';
import { ownerInstructions } from '../instructions';
import { createChatRoutes } from '../chat/routes';
import { realSdk } from '../chat/sdk';
import { MOCK_LONG_SESSION, MOCK_PR_SESSION, mockSdk } from '../chat/mock';
import { createSampler } from './sampler';
import { ghFacts, prOwned, readLists, type Proc, WORKERS_NOTE } from './safety';
import { createWorktrees, worktreeCapGB } from './worktree';
import { githubMeter } from '../github-meter';
import { GUARD_NOTE, installHook, toneNote } from './guard';
import { BLOCKER_NOTE } from './blocker';
import { createVerifier, placeVerifier, verifyFile } from './verify';
import { createCleaner, type PrState } from './cleanup';
import { createScheduler } from './scheduler';
import { createDependents } from './dependents';
import { migrateAuto } from './migrate';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { LOCK_RETRY_MS, RUNS_TIDY_MS, CHECK_MS, CLOUD_READ_MS, AUTO_CHECK_MS } from '../limits';
import { TOOL_LONG_MS, TOOL_MEDIUM_MS, TOOL_RUN_MS, TOOL_SHORT_MS } from '../limits';
import { NET_PROBE_MS } from '../limits';
import { saveFailure, watchWrites } from '../atomic';

/** The settings of the policy file, as text. A file that cannot be read gives none. @req FR:reactor/sweep-driver/switch.config.file */
export function readValues(file: string | undefined): Record<string, string> {
  try {
    const json = file ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(json).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch { return {}; }
}

/** Through the launcher. @req FR:reactor/app/host.launch */
const proc: Proc = (cmd, args, env) => execTool(cmd, args, { env, maxBuffer: 8 * 1024 * 1024, timeout: TOOL_RUN_MS }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }));

/** A probe: it answers in 20 seconds at most, and never throws. */
/** A dev server in its own process group, so one stop ends the whole tree. @req FR:reactor/sweep-driver/live.stop */
function spawnServer(cmd: string, args: string[], cwd: string): ServerProc {
  const child = nodeSpawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true, env: process.env });
  let exited = false;
  child.on('exit', () => { exited = true; });
  return {
    ...(child.pid ? { pid: child.pid } : {}),
    onOutput: (cb) => { child.stdout?.on('data', (b: Buffer) => cb(b.toString('utf8'))); child.stderr?.on('data', (b: Buffer) => cb(b.toString('utf8'))); },
    onExit: (cb) => { child.on('exit', (c) => cb(c)); child.on('error', () => cb(1)); },
    kill: async () => { if (!exited && child.pid) killTree({ pid: child.pid, alive: () => !exited }); },
  };
}

const probe: Proc = (cmd, args, env) => execTool(cmd, args, { env, timeout: TOOL_MEDIUM_MS }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }));

export interface HostDriver { driver: Driver; routes: DriverRoutes; /** Adds a History note for each setting a save changed. @req FR:reactor/sweep-driver/config.history */ settingsChanged(c: ConfigChange[]): void; /** The check before the switch turns on. */ preflight: () => Promise<Preflight>; /** Takes the host lock and starts the driver, or holds it while another host runs. */ start(): void; /** Gives the routes the save of the settings, for a place choice of a setup prompt. @req FR:reactor/sweep-driver/cloud.hold.choices */ bindSettings(put: (patch: Record<string, string>) => void): void; /** Stops the driver, waits for its runs, and frees the lock. */ stop(): Promise<void> }

/** The cloud routes first, then the driver routes. */
const both = (a: DriverRoutes, b: DriverRoutes): DriverRoutes => ({ handle: async (req, res, path) => (await a.handle(req, res, path)) || b.handle(req, res, path) });


/**
 * @req FR:reactor/sweep-driver/switch.never.writer
 * @req FR:reactor/sweep-driver/arc.seam
 */
export function createHostDriver({ appDir, env = process.env, actions, store, log = noLog, metrics, kindOf, sessionTools, readPage, onLock }: { appDir: string; env?: NodeJS.ProcessEnv; actions: Actions; store: Store; log?: Log; /** Electron's process list, for the parts of Reactor. @req FR:reactor/sweep-driver/memory */ metrics?: () => AppMetric[]; /** Whether a renderer pid is the board window or the PR browser. */ sessionTools?: SessionTools; /** Loads one page in the hidden view of the PR browser; the Electron edge. @req FR:reactor/chat/tori.web.view */ readPage?: WebReadDeps['load']; kindOf?: (pid: number) => 'board' | 'pane' | undefined; /** Runs each time this host takes the driver lock. */ onLock?: () => void }): HostDriver {
  // The launch overrides of Tori and Auto-sweep sit over the saved settings for this launch. @req FR:reactor/tori/run.launch
  const launch = createLaunch(env);
  const values = () => launch.apply(readValues(policyFile(env, appDir)));
  const mock = env.REACTOR_MOCK_RUNNER === '1';
  const clock = realClock;
  const governor = createGovernor({ limits: () => parseLimits(values()) });
  // The output files are tidied at start and each hour after it, so a host that runs for days keeps none past its age or size. @req FR:reactor/sweep-driver/run.survive.tidy
  const tidyRuns = () => prepareRuns(reactorPath('runs'), new Set(registry.active().map((r) => r.id)));
  const registry = createRegistry({ file: mock ? reactorPath('mock', 'runs.json') : runsFile(env) });
  const write = (e: string, f: Record<string, unknown>) => log.write(e, f);
  // A scan of Reactor's folders ends with the host, and an earlier instance's orphaned scan stops now. @req FR:reactor/sweep-driver/monitor.storage.scan
  if (!mock) {
    diskHooks.log = write;
    process.once('exit', () => { diskMeter.killAll(); });
    const orphans = cleanOrphanScans(reactorPath());
    if (orphans.length) write('driver.disk.orphans', { pids: orphans });
  }
  setStateLog(write);
  // With no checkouts folder set, each run takes its worktree from a cache clone. @req FR:reactor/sweep-driver/run.worktree.checkouts
  const checkouts = () => env.REACTOR_CHECKOUTS || values()['queue.checkouts']?.split(',')[0]?.trim() || '';
  /** @req FR:reactor/sweep-driver/run.prompt.instructions.above */
  const instructionsFor = (repo: string, cwd?: string) => ownerInstructions(repo, { checkouts: checkouts(), home: env.HOME || env.USERPROFILE || homedir(), ...(cwd ? { cwd } : {}) });
  // Each run works in its own worktree under the fixed root. @req FR:reactor/sweep-driver/run.worktree
  // A worktree stays after its run; it goes when its PR is gone, as an orphan, or past the size. @req FR:reactor/sweep-driver/run.worktree.keep
  const trees = createWorktrees({
    checkouts,
    capGB: () => worktreeCapGB(values()),
    ageDays: () => { const n = Number(values()['queue.agent.worktreeDays']); return Number.isInteger(n) && n >= 0 && n <= 3650 ? n : 7; },
    open: () => (board && board.rows.length ? new Set(board.rows.map((r) => `${r.repo}#${r.number}`.toLowerCase())) : undefined),
    notify: (key, what, cause) => driver.record({ key, kind: 'check', action: 'worktree', what, outcome: 'done', cause }),
  });
  const gh = (cmd: string, args: string[]) => proc(cmd, args, process.env).then((r) => { if (r.code !== 0) throw new Error('gh failed'); return r.out; });
  // The doctor finds the cause of a failure of Reactor, and fixes what is known. It keeps what it allowed for this install in one file. @req FR:reactor/sweep-driver/doctor
  const doctor = createDoctor({
    file: reactorPath('runtime.json'),
    now: () => Date.now(),
    log: write,
    record: (text, key, ok) => driver.record({ key, kind: 'check', action: 'doctor', what: text, outcome: ok ? 'done' : 'failed' }),
    // The session runs only when no work waits, and only one at a time. @req FR:reactor/sweep-driver/doctor.slot
    ask: async (prompt, signal) => { if (!(await driver.whenIdle(signal))) return undefined; const r = await executor.doctor?.(prompt, reactorPath(), signal ?? new AbortController().signal); return r?.report; },
    apply: { retry: (key) => driver.clearWait(key), clear: (key) => driver.clearWait(key), reread: () => { void driver.rebuildQueue(); } },
  });
  const executor = mock
    ? createUiExecutor({ runners: [mockRunner({ verifyFails: env.REACTOR_MOCK_VERIFY === 'fail' })], lists: () => readLists(values()), worktrees: mockWorktrees, scratch: async () => ({ dir: '', cleanup: async () => undefined }), log: write })
    : createUiExecutor({ owner: () => board?.user,
      // An install waits for a board read and runs at a lower priority. @req FR:reactor/sweep-driver/read.priority
      deps: createDeps({ gate: readGate, priority: true }),
      bundled: () => bundledCatalyst(appDir),
      // Stream input lets a comment reach the live run; `queue.agent.input` = `text` falls back. @req FR:reactor/sweep-driver/live.input @req FR:reactor/sweep-driver/live.input.text
      runners: [sdkRunner(), cliRunner({ input: () => (values()['queue.agent.input'] === 'text' ? 'text' : 'stream') })],
      lists: () => readLists(values()),
      runtime: () => doctor.runtime(),
      // The hook file is written again before each run; a run with no hook does not start. @req FR:reactor/sweep-driver/switch.never.hook
      settings: () => installHook(reactorPath('hooks', 'guard.cjs'), undefined, (was, now) => write('driver.guard.updated', { was: was ?? 'none', now })),
      worktrees: trees,
      // A rebased branch is pushed only when the owner turned it on for the repo workflow. @req FR:reactor/sweep-driver/prep.push
      prepBranch: true,
      history: (e) => driver.record(e),
      canPush: () => !/^(false|off|no|0)$/i.test((values()['queue.agent.pushRebase'] ?? '').trim()),
      takenOver: (key) => adoptedStore(env).adopted().some((k) => k.toLowerCase() === key.toLowerCase()),
      env,
      log: write,
      // The output of a run goes to a file, so the run keeps working when Reactor quits. @req FR:reactor/sweep-driver/run.survive
      runs: tidyRuns(),
      procStart: (pid) => processStart(pid),
      // The model and the effort follow the saved settings at each start. @req FR:reactor/sweep-driver/settings.card.model
      // The third resolve session of a PR runs at the highest effort. @req FR:reactor/sweep-driver/prep.resolve.limit
      agent: (w) => ({ instructions: instructionsFor(w.key.split('#')[0]!), appendSystem: [...(terseOn(values()) ? [TERSE_PROMPT] : []), GUARD_NOTE, BLOCKER_NOTE, WORKERS_NOTE, toneNote(true)].join('\n\n'), ...(w.lean ? { model: briefModel(values()), effort: 'low' } : { ...agentChoice(values(), agentKindOf(w)), ...(doctor.runtime().effort ? { effort: doctor.runtime().effort } : {}), ...(w.resolve && (w.level ?? 1) >= 3 ? { effort: 'max' } : {}) }) }),
      reviewGuide: () => bundledPlaybook(appDir, 'review-pull-request.md'),
      names: () => values()['queue.names'],
      // A status update runs `npx catalyst pr` with no agent. @req FR:reactor/sweep-driver/status.run
      // A stop, a cancel, or a quit ends the command and what it started. @req FR:reactor/sweep-driver/run.cancel.tool
      exec: (cmd, args, o) => execTool(cmd, args, { cwd: o.cwd, env: o.env, signal: o.signal, maxBuffer: 8 * 1024 * 1024, timeout: TOOL_RUN_MS }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` })),
      // The only merge path. @req FR:reactor/sweep-driver/merge
      merge: () => ({
        facts: ghFacts(gh),
        autopilotLabel: autopilotLabelOf(env, appDir),
        // A sweep reads the comments of its PR. @req FR:reactor/sweep-driver/merge.read
        readAt: (key) => Math.max(0, ...registry.list().filter((r) => r.kind === 'sweep' && r.status === 'done' && r.key.toLowerCase() === key.toLowerCase()).map((r) => Date.parse(r.startedAt))),
        run: proc,
        log: write,
      }),
    });
  // Through the launcher, in the base clone of the repo. The mock never starts a cloud session. @req FR:reactor/sweep-driver/cloud.start
  const cloudExec: CloudExec = mock ? async () => ({ code: 1, out: 'Cloud runs are not available in the mock.' }) : (cmd, args, o) => execTool(cmd, args, { env: o.env, ...(o.cwd ? { cwd: o.cwd } : {}), maxBuffer: 8 * 1024 * 1024, timeout: o.timeoutMs ?? 10 * 60_000 }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }));
  // A failed cloud check holds the cloud runs and asks the owner. @req FR:reactor/sweep-driver/cloud.hold
  const cloudStore = createCloudStore(mock ? reactorPath('mock', 'cloud.json') : undefined);
  // The session starts in the pseudo terminal of the terminal panel; the mock starts none. @req FR:reactor/sweep-driver/cloud.start.pty
  const spawnPty = loadPty();
  const cloud = createCloudExecutor({ exec: cloudExec, values, env: process.env, store: cloudStore, log: write, ...(mock || !spawnPty ? {} : { pty: spawnPty }), notReady: () => { const c = last?.checks.find((x) => x.id === 'cloud'); return c && !c.ok ? c.reason : undefined; } });
  // The PR context comment, written with the owner's GitHub sign-in. The mock writes none. @req FR:reactor/sweep-driver/context.comment
  const writer = async () => new GitHubWriter(await tokenSource(env).get(), (url, init) => withApiBase(fetch, env)(url, init), { audit: auditTo(auditFile(env)) });
  const contexts = mock ? undefined : createContextStore({ writer, mine: (k) => !!board?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === k.toLowerCase())?.detail?.mine });
  // Whether each repo has a Catalyst config, read once a board change names it. @req FR:reactor/sweep-driver/status.run
  const catalystRepos = new Map<string, boolean>();
  const learnRepos = (l: QueueList) => {
    for (const r of l.rows) {
      const k = r.repo.toLowerCase();
      if (!r.stale || catalystRepos.has(k)) continue;
      void writer().then((w) => w.repoInfo(r.repo)).then((i) => { catalystRepos.set(k, i.catalyst); driver.poke(); }, () => undefined);
    }
  };
  // The last check, kept fresh at start, every minute, and on each check the page asks for. @req FR:reactor/sweep-driver/switch.state.check
  let last: Preflight | undefined;
  // The proof that AI actions run: a test through the executor of the runs, or a real run that ended well. @req FR:reactor/sweep-driver/verify.proof
  const verifier = createVerifier({ executor, file: mock ? reactorPath('mock', 'verify.json') : verifyFile(env), runner: () => (last?.version ? `${mock ? 'mock' : 'cli'} ${last.version}` : undefined) });
  const verify = async () => { const v = await verifier.run(); write('driver.verify', { ok: v.ok, durationMs: v.durationMs, ...(v.error ? { error: v.error } : {}) }); driver.poke(); return v; };
  // One driver per user. @req FR:reactor/sweep-driver/run.lock
  const lock = createLock({ file: mock ? reactorPath('mock', 'host.lock') : lockFile(env) });
  let holder: number | undefined;
  let checking: (() => void) | undefined;
  let reading: (() => void) | undefined;
  let retry: (() => void) | undefined;
  let tidyRunsTimer: (() => void) | undefined;
  let running = false;
  const begin = (): boolean => {
    if (!lock.take()) { holder = lock.holder() ?? 0; return false; }
    holder = undefined;
    retry?.(); retry = undefined;
    running = true;
    // @req FR:reactor/actions/intent.resume.locked
    onLock?.();
    // The actions an earlier Auto-sweep queued as requests go before the driver takes them. @req FR:reactor/sweep-driver/auto.migrate
    if (!mock) {
      try {
        // A copy of each file goes beside it before any removal. @req FR:reactor/sweep-driver/auto.migrate.backup
        const backup = () => { const day = new Date().toISOString().slice(0, 10); for (const f of [actionsFile(env), dispatchFile(env)]) if (existsSync(f)) copyFileSync(f, `${f}.bak-${day}`); };
        const m = migrateAuto({ files: log.path ? [log.path, ...[1, 2, 3, 4].map((n) => `${log.path}.${n}`)] : [], actions, dispatcher, backup });
        if (m.actions || m.requests) write('driver.migrate', { removed: m.actions, requests: m.requests, kept: m.kept });
      } catch (e) { write('driver.failure', { error: e instanceof Error ? e.message : String(e) }); }
    }
    driver.start();
    // The worktrees and branches an earlier host left go before any run of this host. @req FR:reactor/sweep-driver/run.worktree.orphan
    if (!mock) { tidyOn = true; tidy(); }
    return true;
  };
  // The test steps of a live test that the PR body has none for: an AI session derives them, and they stay in Reactor's state. @req FR:reactor/sweep-driver/live.steps.derive
  const liveSteps = createSteps({ ...(mock ? {} : { file: reactorPath('live-steps.json') }) });
  // Reactor starts the dev server of each PR in Needs live test, one at a time by default. @req FR:reactor/sweep-driver/live
  /** Whether the owner wrote the PR in the repo itself; the mock reads no GitHub. @req FR:reactor/sweep-driver/switch.untrusted */
  const trustedPr = async (key: string): Promise<boolean> => mock || prOwned(async (c, a) => { const r = await probe(c, a, process.env); if (r.code !== 0) throw new Error(r.out); return r.out; }, key, (k) => adoptedStore(env).adopted().some((x) => x.toLowerCase() === k.toLowerCase()));
  const live = createLive({
    // @req FR:reactor/sweep-driver/switch.untrusted.install
    trusted: (key) => trustedPr(key),
    board: () => board,
    values,
    body: async (repo, n) => { const r = await probe('gh', ['pr', 'view', String(n), '-R', repo, '--json', 'body', '--jq', '.body'], process.env).catch(() => undefined); return r?.code === 0 ? r.out : undefined; },
    prepare: (key) => trees.prepare({ id: `live:${key}`, key, kind: 'review', repoClass: 'other', at: new Date().toISOString() }, `live-${key.replace(/[^\w.-]/g, '-')}`),
    read: (dir, f) => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return undefined; } },
    install: async (dir, signal) => { const [pm, a] = installOf(dir); const r = await execTool(pm, a, { cwd: dir, timeout: TOOL_RUN_MS, ...(signal ? { signal } : {}) }); return r.code === 0 ? { ok: true } : { ok: false, error: causeOf(`${r.out}${r.err}`, 'the repo') ?? detailLine(`${r.out}${r.err}`) }; },
    runScript: (dir, s) => { const pm = installOf(dir)[0]; return pm === 'yarn' ? { cmd: 'yarn', args: [s] } : { cmd: pm, args: ['run', s] }; },
    spawn: spawnServer,
    limit: () => parseLimits(values()).maxServers,
    after: (fn, ms) => clock.after(fn, ms),
    log: (e, f) => write(e, f),
    history: (e) => driver.record(e),
    steps: liveSteps,
    // No live test is no decision: Reactor accepts it. @req FR:reactor/decisions/card.retired.live
    noLiveTest: (key, reason) => liveSteps.put(key, { none: reason, accepted: true }),
    changed: () => { void store.relist().catch(() => undefined); },
  });
  liveSteps.subscribe(() => { void live.tick().catch(() => undefined); driver.poke(); });
  liveHandle.current = live;
  // Run now reads every repo, then looks. @req FR:reactor/sweep-driver/sweep.now
  const refreshBoard = () => store.refreshed();
  // The last board read, kept from the store with no new read. @req FR:reactor/sweep-driver/clean.merged
  let board: QueueList | undefined;
  // Each read sets the baseline of the runs that ended before it. @req FR:reactor/sweep-driver/auto.handled.baseline
  // The cleanup of the worktrees runs after each board read and reads local data only: no GitHub call. @req FR:reactor/sweep-driver/run.worktree.sweep
  let tidyOn = false;
  const hits: number[] = [];
  let lastHeld: string | undefined;
  let tidying = false;
  const tidy = () => {
    if (!tidyOn || tidying || !trees.sweep) return;
    tidying = true;
    void trees.sweep().then((n) => { if (n.worktrees || n.branches || n.kept) write('driver.orphans', n); if (n.worktrees) driver.record({ key: 'Reactor', kind: 'action', action: 'clean-worktrees', what: `Removed ${n.worktrees} old working folder${n.worktrees === 1 ? '' : 's'}`, outcome: 'done' }); }, (e: unknown) => write('driver.failure', { error: e instanceof Error ? e.message : String(e) })).finally(() => { tidying = false; });
  };
  // A WIP label nobody works on goes, with no AI, after each board read; the read made no extra call. @req FR:reactor/sweep-driver/stale.wip
  const staleWip = createStaleWip({
    board: () => board, now: () => Date.now(), wipLabel: () => wipLabelOf(env, appDir),
    running: (k) => registry.active().some((r) => r.key.toLowerCase() === k.toLowerCase()),
    runs: (k) => registry.list().filter((r) => r.key.toLowerCase() === k.toLowerCase() && r.kind !== 'server' && r.kind !== 'update-status').map((r) => ({ startedAt: r.startedAt, ...(r.endedAt ? { endedAt: r.endedAt } : {}) })),
    drop: (k, l) => actions.dropLabel(k, l),
    record: (e) => driver.record(e),
  });
  // The board reads which PRs a run holds and when runs began and ended, so it can tell a WIP label of the owner from one of a run. @req FR:reactor/queue/groups.wip.mine
  runWork.current = () => {
    const low = (k: string) => k.toLowerCase();
    const busy = new Set<string>([...registry.active().filter((r) => r.kind !== 'server' && r.kind !== 'update-status').map((r) => low(r.key)), ...dispatcher.list().filter((r) => r.status === 'queued' || r.status === 'claimed').map((r) => low(r.key))]);
    const runs = new Map<string, { startedAt: string; endedAt?: string }[]>();
    for (const r of registry.list()) { if (r.kind === 'server' || r.kind === 'update-status') continue; const k = low(r.key); runs.set(k, [...(runs.get(k) ?? []), { startedAt: r.startedAt, ...(r.endedAt ? { endedAt: r.endedAt } : {}) }]); }
    return { busy, runs };
  };
  let stopStall: (() => void) | undefined;
  const keepBoard = () => { store.get().then((l) => { board = l; tidy(); if (!mock && tidyOn) void staleWip.sweep().catch(() => undefined); if (!mock) { learnRepos(l); void live.tick().catch(() => undefined); } scheduler.observe?.(); statusPlan.observe?.(); if (!mock) void scheduler.fill().then(() => driver.poke(), () => driver.poke()); else driver.poke(); }, () => undefined); };
  // The state of one PR that left the board, read only to confirm it merged or closed. @req FR:reactor/sweep-driver/clean.merged
  const prState = async (key: string): Promise<PrState | undefined> => {
    const [repo = '', n = ''] = key.split('#');
    const r = await probe('gh', ['pr', 'view', n, '-R', repo, '--json', 'state', '--jq', '.state'], process.env).catch(() => undefined);
    const s = r?.code === 0 ? r.out.trim().toLowerCase() : '';
    return s === 'merged' || s === 'closed' || s === 'open' ? s : undefined;
  };
  const dispatcher = mock ? mockDispatcher({ clock }) : createDispatcher({ file: dispatchFile(env) });
  // The mock shows one cleanup and touches no real request. @req FR:reactor/sweep-driver/clean.tick
  let demo = mock;
  // The chats of a PR that left the board are told, so a page drops their drafts. @req FR:reactor/chat/gone.draft
  let chatGone: ((key: string, reason: 'pr-gone' | 'worktree-cleaned') => Promise<number>) | undefined;
  const cleaner = mock
    ? { sweep: async () => (demo ? ((demo = false), [{ at: new Date().toISOString(), key: 'demo/app#104', kind: 'review', reason: 'Cleaned up: PR merged' }]) : []) }
    : createCleaner({ actions, dispatcher, runs: () => registry.list(), board: () => board, prState, held: (k) => !!decisionStore(env).open(k), ...(contexts ? { contexts: { keys: () => contexts.keys(), close: async (k: string) => { const r = await contexts.close(k); if (r) void chatGone?.(k, 'pr-gone'); return r; } } } : {}) });
  // A stale status updates by itself, whatever Auto-sweep says. @req FR:reactor/sweep-driver/status.run
  const statusPlan = createStatusPlanner({ board: () => board, catalyst: (repo) => catalystRepos.get(repo.toLowerCase()), ...(mock ? {} : { file: reactorPath('status-blocked.json') }) });
  // The AI test follows where runs go: with cloud runs, the cloud check stands for it, and no local session starts. @req FR:reactor/sweep-driver/verify.place
  // A repo set to the cloud never runs on this Mac in its place, so the setting alone decides. @req FR:reactor/sweep-driver/cloud.hold
  const cloudOn = () => { const rows = board?.rows ?? []; return rows.length ? rows.every((r) => cloud.where(r.repo) === 'cloud') : runInOf(values()) === 'cloud'; };
  const placed = placeVerifier(verifier, cloudOn);
  // Auto-sweep keeps its own worklist: the driver starts each item with no request, so only the owner's actions show as queued. @req FR:reactor/sweep-driver/auto.worklist
  // The PRs that wait on other PRs, read from GitHub and the PR body. @req FR:reactor/sweep-driver/depends
  const dependents = createDependents({
    facts: () => store.facts?.() ?? [],
    native: async (repo, n) => (await writer()).blockedBy(repo, n),
    open: async (repo, n) => (await writer()).isOpen(repo, n),
    requeue: (key) => scheduler.reset?.(key),
    now: clock.now,
    log: (e, f) => write(e, f),
  });
  const scheduler = createScheduler({
    waitsOn: (key) => dependents.gateOf(key),
    checkBlocked: (key) => statusPlan.blocked!(key),
    values,
    paused: () => driver.paused(),
    board: () => board,
    busy: (key) => dispatcher.list().some((q) => q.key.toLowerCase() === key.toLowerCase() && (q.status === 'queued' || q.status === 'claimed')) || registry.active().some((x) => x.key.toLowerCase() === key.toLowerCase()),
    // The class and the command follow the repo, as a click finds them. @req FR:reactor/sweep-driver/auto.map
    plan: async (key, kind) => {
      const [repo = '', n = ''] = key.split('#');
      const w = await writer();
      const repoClass = repoClassOf(await w.repoInfo(repo));
      const authored = kind === 'sweep' && repoClass === 'other' ? await w.authored(repo, Number(n)) : false;
      return { repoClass, command: commandFor(kind, repoClass, repo, Number(n), values(), authored) };
    },
    // The end of the last finished run that was not a status update. @req FR:reactor/sweep-driver/auto.handled.fallback
    lastRun: (key) => registry.list().filter((x) => x.key.toLowerCase() === key.toLowerCase() && x.endedAt && x.status === 'done' && x.kind !== 'update-status').map((x) => x.endedAt!).sort().at(-1),
    ...(mock ? {} : { file: reactorPath('auto.json') }),
    now: clock.now,
    log: write,
    // Each sweep start and finish goes to the History. @req FR:reactor/sweep-driver/sweep.state.history
    onSweep: (e) => {
      if (e.phase === 'start') driver.record({ key: 'sweep', kind: 'check', action: 'sweep', what: 'Sweep started', outcome: 'done' });
      else driver.record({ key: 'sweep', kind: 'check', action: 'sweep', what: sweepSaid(e.result), outcome: e.result.errors ? 'failed' : 'done', ...(e.result.errors ? { cause: 'Reactor tries those again next sweep.' } : {}) });
    },
  });
  // What Reactor itself uses: its parts, the app host, and each cache. @req FR:reactor/sweep-driver/memory
  let driverRef: { caches(sized?: boolean): CacheStat[] } | undefined;
  const memory = createMemory({
    ...(metrics ? { metrics } : {}), ...(kindOf ? { kindOf } : {}),
    ...(process.platform === 'darwin' && !mock ? { footprint: (pids: number[]) => readFootprint(pids, (c, a) => probe(c, a, process.env)) } : {}),
    caches: (sized) => [
      { name: 'Board', entries: board?.rows.length ?? 0, ...(sized && board ? { approxMB: approxMB(board) ?? 0 } : {}) },
      { name: 'PR details', entries: board?.rows.filter((r) => r.detail).length ?? 0, ...(sized && board ? { approxMB: approxMB(board.rows.map((r) => r.detail)) ?? 0 } : {}) },
      ...(store.memory?.(sized) ?? []),
      { name: 'Catalyst repos', entries: catalystRepos.size },
      ...(driverRef?.caches(sized) ?? []),
    ],
  });
  // The session of a run opens in Claude Desktop from the folder of the run; a removed worktree is made again at the same path. @req FR:reactor/sweep-driver/talk.desktop
  const desktop = createDesktop({
    root: () => reactorPath('worktrees'),
    exists: (dir) => existsSync(dir),
    restore: async (key, folder) => { const wt = await trees.prepare({ id: `restore:${key}`, key, kind: 'assist', repoClass: 'other', at: new Date().toISOString() }, folder); await wt.cleanup(); },
    launch: async (cwd, id) => {
      // Claude refuses `--desktop` when its output is redirected, so `script` gives it a terminal of its own.
      const r = await execTool('script', ['-q', '/dev/null', 'claude', '--desktop', '--resume', id], { cwd, env, timeout: TOOL_LONG_MS });
      if (r.code !== 0) throw new Error((r.err || r.out).trim().split('\n').pop() || `claude ended with code ${r.code}`);
    },
  });
  // The in-app chat resumes the session of a PR with the Agent SDK, from the working folder of its last run; a removed worktree is made again at the same path. @req FR:reactor/chat/open.folder
  const gitOut = (cwd: string, args: string[]) => execTool('git', ['-C', cwd, ...args], { env: process.env, timeout: TOOL_MEDIUM_MS }).then((r) => (r.code === 0 ? r.out.trim() : ''));
  // The page tool is off unless the owner turned it on, and reads only listed sites. @req FR:reactor/chat/tori.web
  const web = readPage ? createWebRead({ enabled: () => /^(true|on|yes|1)$/i.test((values()['queue.agent.web'] ?? '').trim()), hosts: () => parseHosts(values()['queue.agent.webSites']), load: readPage, history: (e) => driver.record(e) }) : undefined;
  // The question of a PR chat is a decision of the PR while it waits; it leaves when answered in the chat or on the board, skipped, or when the run ends. @req FR:reactor/chat/ask.decision
  const decisionsOfChat = decisionStore(env);
  for (const x of decisionsOfChat.list()) if (x.set?.source === 'chat') decisionsOfChat.clear(x.key);
  // The action tools of Tori run through the host paths of the buttons, and a proposal runs only on the click of the owner. @req FR:reactor/chat/tori.act
  let confirmToriFn: ((t: NonNullable<import('@xerilium/catalyst-queue/question').QuestionSet['tori']>) => Promise<{ ok: boolean; message: string }>) | undefined;
  const toriActs = mock ? undefined : createToriActs({
    act: (k, b) => actions.act(k, b), setComment: (k, b) => actions.setComment(k, b), refreshPr: (k) => actions.act(k, { kind: 'refresh' }), why: (k) => driver.mergeWhy(k), rebuild: () => driver.rebuildQueue(),
    answer: (id, a) => driver.questionAnswer(id, a), resolveThreads: async (repo, n, id) => (await writer()).resolveThread(repo, n, id), startAnyway: () => driver.startAnyway(),
    comment: async (k, t) => { const [repo = '', n = ''] = k.split('#'); await (await writer()).comment(repo, Number(n), t); },
    close: async (repo, n) => (await writer()).closePr(repo, n), setting: (k, v) => { if (!putSettings) throw new Error('This version of Reactor cannot save settings.'); putSettings({ [k]: v }); },
    decisions: decisionsOfChat, label: (k) => prLabel(k, values()['queue.names']), id: () => randomUUID().slice(0, 8),
    mine: async (k) => (await store.get()).rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === k.toLowerCase())?.detail?.mine,
  });
  confirmToriFn = toriActs?.confirm;
  const chat = createChat({
    ...(mock ? {} : { subscribeActivity: (fn: () => void) => actions.subscribe(fn), activity: (k: string, s?: string) => driver.activity(k, s), notes: (k: string) => actions.get().comments.filter((x) => x.key.toLowerCase() === k.toLowerCase()), noteState: (k: string, at: string, s: 'delivered' | 'seen') => actions.markComment?.(k, at, s) }),
    ...(toriActs ? { act: toriActs, record: (e) => driver.record(e), label: (k: string) => prLabel(k, values()['queue.names']) } : {}),
    onAsk: (e) => {
      if (e.type === 'open') {
        const had = decisionsOfChat.open(e.key);
        if (!had || had.set?.source === 'chat') decisionsOfChat.raise(chatAskDecision(e.key, e.chatId, e.askId, e.questions));
      } else {
        const x = decisionsOfChat.list().find((y) => y.set?.chat?.askId === e.askId);
        if (x) { decisionsOfChat.close(x.set!.id, e.answered ? 'answered' : 'dismissed'); decisionsOfChat.clear(x.key); }
      }
      driver.poke();
    },
    ...(web && !mock ? { web } : {}),
    decision: (id) => decisionsOfChat.byId(id)?.set.questions.map((q) => ({ id: q.id, question: q.question })),
    terse: () => terseOn(values()),
    sdk: mock ? mockSdk() : realSdk(),
    // The mock shell gives every PR a session with a history, so its chat opens as a real one would. PR 1 is a cloud run (Offline) and PR 2 has no session (empty history), and PR 3 has 640 messages (paging), to see those states.
    get driver() { return mock ? { ...driver.chat, lastSession: (k: string) => { const s = driver.chat.lastSession(k); if (/#1$/.test(k)) return { cloudOnly: true }; if (/#2$/.test(k)) return {}; if (/#3$/.test(k)) { mkdirSync(reactorPath('mock'), { recursive: true }); return { sessionId: MOCK_LONG_SESSION, cwd: reactorPath('mock') }; } mkdirSync(reactorPath('mock'), { recursive: true }); return { ...s, sessionId: MOCK_PR_SESSION, cwd: reactorPath('mock') }; } } as typeof driver.chat : driver.chat; },
    folder: {
      root: () => reactorPath('worktrees'),
      exists: (dir) => existsSync(dir),
      make: async (key, name) => { const wt = await trees.prepare({ id: `chat:${key}`, key, kind: 'assist', repoClass: 'other', at: new Date().toISOString() }, name ?? key.replace(/[^\w-]/g, '_')); await wt.cleanup(); return wt.dir; },
    },
    ...(contexts ? { context: async (key: string) => { const c = await contexts.load(key); return c ? [c.lastReport, ...c.decisions.map((x) => `Decision: ${x}`), ...c.threads.map((x) => `Open thread: ${x}`)].filter(Boolean).join('\n') : undefined; } } : {}),
    // The repos Reactor knows are the repos of the board; a session starts in the checkout folder of the repo. @req FR:reactor/chat/kinds.spawn.known
    repos: () => [...new Set((board?.rows ?? []).map((r) => r.repo))],
    instructions: instructionsFor,
    owner: () => board?.user,
    trusted: (k: string) => trustedPr(k),
    reviewGuide: () => bundledPlaybook(appDir, 'review-pull-request.md'),
    approvals: true,
    ownPr: (k: string) => !!board?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === k.toLowerCase())?.detail?.mine,
    repoFolder: (repo) => { const root = checkouts(); const dir = root ? join(root, repo.split('/')[1] ?? '') : ''; return dir && existsSync(dir) ? dir : undefined; },
    reactorFolder: () => reactorPath(),
    // The agents of the owner, read when a chat opens; the host builds them after the chat. @req FR:reactor/releases/engage.direct
    get agents() { return agents; },
    // Claude Desktop opens only on the explicit choice of the owner in the menu of the chat. @req FR:reactor/chat/open.@http.desktop
    // Tori files an anonymous issue in the Catalyst repo with the gh of the owner; the mock files none. @req FR:reactor/chat/tori.issue
    ...(mock ? {} : { issues: { create: async (repo: string, title: string, body: string) => { const r = await proc('gh', ['issue', 'create', '-R', repo, '--title', title, '--body', body], process.env); if (r.code !== 0) throw new Error(r.out.trim().split('\n').pop() || 'gh failed'); return { url: r.out.trim().split('\n').pop() ?? '' }; } } }),
    // The launch of Claude Desktop is not proven, so the chat offers it only when the owner sets REACTOR_DESKTOP_OPEN=1. @req FR:reactor/chat/open.@http.desktop
    ...(process.env.REACTOR_DESKTOP_OPEN === '1' ? { desktop: async (runId: string) => { const r = await driver.desktop(runId); return r.ok ? { ok: true as const } : { ok: false as const, message: r.message }; } } : {}),
    env: () => process.env,
    scripts: (cwd) => { try { return (JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {}; } catch { return {}; } },
    git: { head: async (cwd) => (await gitOut(cwd, ['rev-parse', 'HEAD'])) || undefined, since: async (cwd, head) => (await gitOut(cwd, ['log', '--format=%h %s', `${head}..HEAD`])).split('\n').filter(Boolean).slice(0, 20) },
    log: write,
  });
  chatGone = (k, r) => chat.gone(k, r);
  // A saved note also goes into the live chat session of its PR; with none, it stays saved and rides the next run. @req FR:reactor/chat/note.deliver
  if (!mock) actions.onComment = (c) => { void chat.deliver(c.key, c.text, c.at).catch(() => undefined); };
  const chatRoutes = createChatRoutes(chat);
  /** The known repos of Reactor: the emoji and owner entries and the repos of the board, less the excluded ones. @req FR:reactor/queue/policy.repos */
  const workRepos = (): string[] => {
    const v = values();
    const out = [...knownRepos(v['queue.emoji'] ?? '', (v['queue.owners'] ?? '').split(/[;,]/).map((x) => x.trim()).filter(Boolean)), ...(board?.rows.map((r) => r.repo) ?? [])];
    const skip = new Set((v['queue.exclude-repos'] ?? '').split(/[;,]/).map((x) => x.trim().toLowerCase()).filter(Boolean));
    const seen = new Set<string>();
    return out.filter((r) => r.includes('/') && !skip.has(r.toLowerCase()) && !seen.has(r.toLowerCase()) && !!seen.add(r.toLowerCase()));
  };
  // The suggestions from GitHub facts: no AI, and no write to GitHub. @req FR:reactor/followups/facts.rules @req FR:reactor/followups/facts.readonly
  const suggestions = createSuggestions({
    file: reactorPath(...(mock ? ['mock', 'suggestions.json'] : ['suggestions.json'])),
    repos: workRepos,
    facts: () => {
      const policy = loadPolicy(policyFile(env, appDir), { readFile: (p) => readFileSync(p, 'utf8') });
      return (store.facts?.() ?? []).filter((f) => !prExcluded(f, policy));
    },
    milestones: async (repos) => (mock ? new Map() : new GitHub(await tokenSource(env).get(), githubMeter(env).wrap((url: string, init: Parameters<typeof fetch>[1]) => withApiBase(fetch, env)(url, init)) as never).openMilestones(repos)),
    log: write,
  });
  // The follow-ups: listed for the owner, started as fresh sessions in the target repo by the one driver. @req FR:reactor/followups/start
  const followups = createFollowups({
    ...(mock ? { file: reactorPath('mock', 'followups.json') } : {}),
    values,
    // The known repos of Reactor: the emoji and owner entries and the repos of the board, less the excluded ones. @req FR:reactor/queue/policy.repos
    repos: workRepos,
    catalystRepo: () => env.REACTOR_CATALYST_REPO || RELEASES,
    autoOn: () => driver.autoOn() && !driver.paused(),
    sourceClosed: (pr) => !!board && board.rows.length > 0 && !board.rows.some((r) => `${r.repo}#${r.number}`.toLowerCase() === pr.toLowerCase()),
    ...(mock ? {} : {
      // A marker in an open PR or issue means the work exists. @req FR:reactor/followups/report.dedupe.open
      // The newest PRs of the repo, open and merged. @req FR:reactor/followups/report.dedupe.fixed
      prs: async (repo: string) => {
        const r = await proc('gh', ['pr', 'list', '--repo', repo, '--state', 'all', '--limit', '60', '--json', 'url,title,body,state'], process.env).catch(() => undefined);
        return r?.code === 0 ? (JSON.parse(r.out || '[]') as { url: string; title: string; body?: string; state?: string }[]).filter((x) => x.state !== 'CLOSED') : [];
      },
      openMatch: async (repo: string, id: string) => {
        for (const what of ['prs', 'issues']) {
          const r = await proc('gh', ['search', what, `reactor-followup:${id}`, '--repo', repo, '--state', 'open', '--json', 'url', '--limit', '1'], process.env).catch(() => undefined);
          const url = r?.code === 0 ? (JSON.parse(r.out || '[]') as { url?: string }[])[0]?.url : undefined;
          if (url) return url;
        }
        return undefined;
      },
      // @req FR:reactor/followups/report.scope
      prFiles: async (pr: string) => { const [repo = '', n = ''] = pr.split('#'); const r = await proc('gh', ['api', `repos/${repo}/pulls/${n}/files`, '--paginate', '--jq', '.[].filename'], process.env); return r.code === 0 ? r.out.split('\n').filter(Boolean) : undefined; },
      hasRepo: (repo: string) => trees.hasRepo!(repo),
      clone: (repo: string) => trees.cloneRepo!(repo),
      post: async (pr: string, text: string) => { const [repo = '', n = ''] = pr.split('#'); await (await writer()).comment(repo, Number(n), text); },
      ...(contexts ? { context: contexts as { setFollowups(key: string, lines: string[]): Promise<void> } } : {}),
    }),
    history: (e) => driver.record(e),
    changed: () => driver.poke(),
    log: write,
  });
  // The lazy briefs of the next three Focus cards. @req FR:reactor/sweep-driver/brief.lazy
  const briefs = createBriefs({
    ...(mock ? {} : { file: reactorPath('briefs.json') }),
    rows: () => board?.rows ?? [],
    now: clock.now,
    plan: async (key) => { const [repo = '', n = ''] = key.split('#'); const w = await writer(); const repoClass = repoClassOf(await w.repoInfo(repo)); return { repoClass, command: commandFor('review', repoClass, repo, Number(n), values(), false) }; },
    dispatch: (i) => { dispatcher.dispatch(i); },
    log: write,
  });
  const driver = createDriver({
    confirmTori: (t) => (confirmToriFn ? confirmToriFn(t) : Promise.resolve({ ok: false, message: 'Reactor cannot run that now.' })),
    briefs,
    followups,
    dependents,
    resolver: createThreadResolver({
      facts: () => store.facts?.() ?? [],
      eligible: (pr) => !pr.draft && !!board && pr.author.toLowerCase() === board.user.toLowerCase() && pr.labels.some((l) => l.toLowerCase() === autopilotLabelOf(env, appDir).toLowerCase()),
      enabled: () => !/^(false|off|no|0)$/i.test((values()['queue.autoResolve'] ?? '').trim()),
      user: () => board?.user ?? '',
      resolve: async (repo, n, id) => (await writer()).resolveThread(repo, n, id),
      inHistory: async (repo, sha, head) => (await writer()).inHistory(repo, sha, head),
      now: () => Date.now(),
      log: (e, f) => write(e, f),
    }),
    notices: () => followups.notices(),
    doctor,
    botRebase: (key, bot) => actions.botRebase(key, bot),
    prInfo: (key) => actions.prInfo(key),
    steps: liveSteps,
    decisions: decisionStore(env),
    answerChat: (chatId, askId, r) => chat.answer(chatId, askId, r),
    probe: async () => { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), NET_PROBE_MS); try { await fetch('https://api.github.com/zen', { method: 'HEAD', signal: ac.signal }); return true; } catch { return false; } finally { clearTimeout(t); } },
    postComment: async (key: string, text: string) => { const [repo = '', n = ''] = key.split('#'); await (await writer()).comment(repo, Number(n), text); },
    verdicts: verdictStore(env),
    pinned: () => pinStore(env).list().map((p) => p.key),
    // A cloud run goes first when the owner chose it; the UI executor stays the default. @req FR:reactor/sweep-driver/cloud.choose
    executors: [cloud, executor],
    dispatcher,
    comments: {
      list: () => (mock ? [] : actions.get().comments),
      consume: (c) => { if (actions.get().comments.some((x) => x.key === c.key && x.at === c.at)) actions.clearComment(c.key); },
    },
    // The quota GitHub reported last: held, or under a tenth left of any resource until its reset. @req FR:reactor/sweep-driver/quick.cap.rate
    signingIn: () => signIn.running(),
    github: () => githubMeter(env).view((store as Partial<Pick<HostStore, 'polling'>>).polling?.()?.budget),
    quota: () => {
      const p = (store as Partial<Pick<HostStore, 'polling'>>).polling?.();
      const t = Date.now();
      // Each new hold is a hit; a hit within an hour of an earlier one is critical. @req FR:reactor/sweep-driver/view.quota.severity
      if (p?.heldUntil && Date.parse(p.heldUntil) > t && p.heldUntil !== lastHeld) { lastHeld = p.heldUntil; hits.push(t); }
      while (hits.length && t - hits[0]! > 60 * 60_000) hits.shift();
      return quotaOf(p, t, Math.max(0, hits.length - 1));
    },
    rateRemaining: () => {
      const p = (store as Partial<Pick<HostStore, 'polling'>>).polling?.();
      const left = Object.values(p?.budget ?? {}).filter((x) => x.limit > 0).map((x) => x.remaining);
      return left.length ? Math.min(...left) : undefined;
    },
    rateLow: () => {
      const p = (store as Partial<Pick<HostStore, 'polling'>>).polling?.();
      if (!p) return undefined;
      const t = Date.now();
      if (p.heldUntil && Date.parse(p.heldUntil) > t) return `GitHub allows few requests until ${new Date(p.heldUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`;
      const b = Object.values(p.budget).find((x) => x.limit > 0 && x.remaining < x.limit * 0.1 && Date.parse(x.resetAt) > t);
      return b ? `GitHub allows few requests until ${new Date(b.resetAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : undefined;
    },
    acked: (key, text) => { ackStore(env).set(key, text); live.acked(key, text); void store.relist().catch(() => undefined); },
    registry, governor, sampler: mock ? mockSampler(env.REACTOR_MOCK_USAGE === 'real' ? { real: createSampler().usage } : {}) : createSampler(), values, clock, file: mock ? reactorPath('mock', 'driver.json') : undefined, log: write,
    blocked: () => (holder !== undefined ? `Another Reactor (process ${holder}) runs the sweep. Quit it to run the sweep here.` : undefined),
    // Reactor owns the WIP label of a PR while an AI run works on it, with the owner's own token. @req FR:reactor/sweep-driver/wip
    ...(mock ? {} : { rerunJobs: async (k: string, run: string) => { await actions.rerunFailed!(k, run); } }),
    ...(mock ? {} : { wip: { label: () => wipLabelOf(env, appDir), ensure: (k: string) => actions.ensureLabel(k, wipLabelOf(env, appDir)), create: (repo: string) => actions.createWipLabel!(repo, wipLabelOf(env, appDir)), has: (k: string) => actions.hasLabel?.(k, wipLabelOf(env, appDir)) ?? Promise.resolve(false), drop: async (k: string) => { await actions.dropLabel(k, wipLabelOf(env, appDir), { reread: false }); } } }),
    ...(mock ? {} : { reap: (pids: number[]) => reapOrphans(pids), adopt: (r: Run) => adoptRun(r, { reap: (pid) => reapGroup(pid) }), killServer: (pid: number) => { killTree({ pid, alive: () => { try { process.kill(pid, 0); return true; } catch { return false; } } }); }, kill: (r: Run) => { if (r.pid !== undefined && (r.procStart === undefined || sameProcess((p) => processStart(p), r.pid, r.procStart))) killTree({ pid: r.pid, graceMs: 0 }); } }),
    check: () => last,
    verifier: placed,
    clean: () => cleaner.sweep(),
    ...(mock ? {} : { status: statusPlan, auto: scheduler }),
    liveServers: () => (mock ? mockLiveServers() : live.servers()),
    readBoard: refreshBoard,
    ciTime: (repo) => (store as { ciTime?: (repo: string) => number | undefined }).ciTime?.(repo),
    loop: { reread: async (k) => { await actions.act(k, { kind: 'refresh' }); }, autopilot: async (k) => { await actions.act(k, { kind: 'autopilot', source: 'loop' }); }, clear: (k) => actions.clearAction(k) },
    ...(contexts ? { context: contexts } : {}),
    otherSessions: () => cloudSessions(registry.list()),
    titleOf: (key) => { const k = key.toLowerCase(); return board?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === k)?.title; },
    collectionOf: (repo) => collectionOfRepo(values(), repo),
    workspace: () => trees.stats!(),
    holdFolder: (cwd) => trees.hold?.(cwd) ?? (() => undefined),
    cleanWorktrees: async (limit) => { const n = await trees.sweep!({ limit }); return { worktrees: n.worktrees, ...(n.kept ? { kept: n.kept } : {}) }; },
    board: () => board,
    desktop,
    memory,
  });
  // A repo's learned CI run time goes to History, and to a notice past the owner's percent. @req FR:reactor/sweep-driver/runtime.learned
  (store as { onRuntime?: (fn: (c: RuntimeChange) => void) => void }).onRuntime?.((c) => driver.runtimeChange(c));
  driverRef = driver;
  let auto: (() => void) | undefined;
  // Each board change checks the queue again. @req FR:reactor/sweep-driver/clean.tick
  store.subscribe(keepBoard);
  // A read that GitHub refuses, or that cannot reach it, holds new runs with a plain notice; a good read lifts the hold. @req FR:reactor/sweep-driver/breaker.fatal.github-signin
  store.watchErrors?.((e) => { if (e) driver.cause(e.message); else driver.clearCause(); });
  // A state file that cannot be saved holds new runs, and the first good write lifts the hold. @req FR:reactor/sweep-driver/breaker.fatal.save
  watchWrites((e) => { if (e.ok) driver.clearCause('write'); else driver.cause(saveFailure(e.code), 'write'); });
  keepBoard();
  // An action saved may be a new request. @req FR:reactor/sweep-driver/run.tick
  actions.subscribe(() => driver.poke());
  // A mock run needs no Claude Code; `REACTOR_MOCK_AUTH=out` shows the signed-out check. @req FR:reactor/sweep-driver/preflight.check
  const mockProbe: Proc = async (_c, args) => (args[0] === 'auth' ? { code: 0, out: JSON.stringify({ loggedIn: env.REACTOR_MOCK_AUTH !== 'out' }) } : { code: 0, out: '' });
  const raw = createPreflight({ proc: mock ? mockProbe : probe, values, env: process.env, signedBefore: () => verifier.everProven() });
  const preflight = async (): Promise<Preflight> => {
    const p = await raw();
    last = p;
    // A sign-out or a missing Claude Code drops the proof. @req FR:reactor/sweep-driver/verify.proof.drop
    const gone = p.checks.find((c) => (c.id === 'auth' || c.id === 'claude') && !c.ok);
    if (gone) verifier.broke(gone.reason);
    driver.poke();
    return p;
  };
  // The owner trusts the base clone in a terminal panel, or in the terminal app when the panel cannot load. @req FR:reactor/sweep-driver/cloud.setup.terminal @req FR:reactor/sweep-driver/cloud.setup.fallback
  // The mock shows a scripted terminal in place of `claude`, so the panel can be checked with no real session.
  const fake = mock ? mockCloudSetup(cloudStore) : undefined;
  const setup = createCloudSetup({
    cloud: fake?.cloud ?? cloud, env: process.env,
    ...(fake ? { pty: fake.wrap(spawnPty) } : { pty: spawnPty }),
    openApp: async (dir) => { const c = terminalApp(process.platform, dir); if (!c || mock) return false; return (await execTool(c.cmd, c.args, { env: process.env, timeout: TOOL_MEDIUM_MS })).code === 0; },
  });
  const collections = new Map<string, CollectionState>();
  const collectionNames = new Map<string, string>();
  let putSettings: ((patch: Record<string, string>) => void) | undefined;
  // `claude auth login` opens the browser by itself; a check follows, and the driver resumes when it passes. @req FR:reactor/sweep-driver/signin.start
  const signIn = createSignIn({
    run: (cmd, args) => (mock ? Promise.resolve({ code: 0, out: '' }) : execTool(cmd, args, { env: process.env, timeout: TOOL_RUN_MS }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }))),
    check: preflight,
    resume: () => { if (driver.paused()) driver.resume(); driver.poke(); },
    log: (e, f) => write(e, f ?? {}),
  });
  // Tori supervises the sweep: the detector, the one-shot AI ask, and the actions of Reactor. @req FR:reactor/tori/run.sweep
  const toriHost = createToriHost({
    driver, values, put: (p) => { if (!putSettings) throw new Error('This version of Reactor cannot save settings.'); putSettings(p); },
    ...(mock ? {} : { file: reactorPath('tori.json') }),
    createIssue: async (repo, title, body) => { if (mock) return { url: 'mock' }; const r = await proc('gh', ['issue', 'create', '-R', repo || CATALYST_REPO, '--title', title, '--body', body], process.env); if (r.code !== 0) throw new Error(r.out.slice(0, 200)); return { url: r.out.trim() }; },
    complete: mock ? async () => '[]' : claudeComplete(process.env),
    notify: (n) => { driver.raise({ id: `tori:${n.fingerprint}`, text: n.text, kind: 'warning', explain: n.text, tried: n.tried }); driver.note({ key: n.key ?? 'tori', kind: 'status', text: n.text }); },
    log: (e, f) => write(e, f ?? {}),
  });
  setToriSource(() => toriHost.tori.fixing());
  // The agents of the owner, reached only through the session tools. The adapter of the session tools is injected; with none, the list is empty. @req FR:reactor/releases/agents.list.private
  // The line of a draft PR in Focus. The mock asks no AI. @req FR:reactor/focus/layout.question.plain.autopilot.draft
  const tldr = createTldr({ facts: () => store.facts?.() ?? [], ...(mock ? {} : { complete: claudeComplete(process.env) }), model: () => briefModel(values()), file: mock ? reactorPath('mock', 'tldr.json') : reactorPath('tldr.json') });
  const agents = createAgents({
    ...(mock ? {} : { file: reactorPath('agents.json') }), tools: sessionTools ?? (mock ? mockSessionTools() : createDesktopBridge({ env: process.env, exec: execTool, values, log: (e, f) => log.write(e, f) })),
    raise: (n) => driver.raise({ id: n.id, text: n.text, kind: 'warning', explain: 'Approve it in Claude Desktop, and the AI reads it.', ...(n.action ? { action: n.action } : {}) }), clear: (id) => driver.clearNotice(id),
    // The deep link of a session opens it in Claude Desktop; only a link of that app is opened. @req FR:reactor/releases/engage.desktop
    open: mock ? async () => true : async (link) => { const [cmd, args] = process.platform === 'darwin' ? ['open', [link]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', link]] : ['xdg-open', [link]]; return (await execTool(cmd!, args as string[], { timeout: TOOL_SHORT_MS })).code === 0; },
    repoOf: (cwd) => repoOfClone(cwd),
  });
  driver.onPass(() => agents.pump());
  const recheck = () => { preflight().catch((e: unknown) => log.write('driver.failure', { error: e instanceof Error ? e.message : String(e) })); };
  return {
    driver,
    // One entry for each collection; the other settings keep one entry each. @req FR:reactor/sweep-driver/config.history.collection
    settingsChanged: (c) => { launch.changed(c.map((x) => x.key)); const { notes, rest } = collectionNotes(c, collections, collectionNames); for (const n of notes) driver.note(n); for (const x of rest) driver.note(configNote(x)); },
    bindSettings: (put) => { putSettings = put; },
    routes: both(tldr.routes, both(createAgentRoutes(agents), both(toriHost.routes, both(createFollowupRoutes(followups, () => driver.poke()), both(createSuggestionRoutes(suggestions), both(chatRoutes, both(createCloudRoutes(cloud, registry, () => driver.poke(), setup), createDriverRoutes(driver, preflight, verify, { values, put: (p) => { if (!putSettings) throw new Error('This version of Reactor cannot save settings.'); putSettings(p); } }, signIn)))))))), preflight,
    start() {
      // A stall of the main loop over 200 ms goes to the log. @req NFR:reactor/sweep-driver/perf.stall
      if (!mock) {
        // The sync work of the host is timed, so the next stall names its blocker. @req NFR:reactor/sweep-driver/perf.stall.attribution
        const watch = createBlockWatch(log);
        const mods = Object.fromEntries((['fs', 'child_process'] as const).flatMap((n) => { const m = builtin(n); return m ? [[n, m]] : []; }));
        setActiveWatch(watch);
        const undo = watch.patch(mods);
        syncBuiltinESMExports();
        const unpatch = () => { undo(); setActiveWatch(undefined); syncBuiltinESMExports(); };
        const stopLoop = watch.loop();
        const stopWatch = watchStalls(log, { blame: (ms) => watch.top(ms) });
        stopStall = () => { stopWatch(); stopLoop(); unpatch(); };
      }
      recheck();
      // The host checks the AI connection by itself at start when no proof holds. @req FR:reactor/sweep-driver/verify.auto
      if (placed.needed()) void verify().catch(() => undefined);
      checking = clock.every(recheck, CHECK_MS);
      // A cloud run that waits for a result is read again by itself. @req FR:reactor/sweep-driver/cloud.track.reconcile
      reading = clock.every(() => {
        if (mock) return;
        void reconcileCloud(cloud, registry, () => driver.poke());
        // Reactor's own recent cloud comments: a session that posted a file name is flagged, not edited. @req FR:reactor/sweep-driver/cloud.track.scan
        const since = new Date(clock.now() - 24 * 3_600_000).toISOString();
        const recent = registry.list().filter((x) => x.backend === 'cloud' && x.startedAt >= since && x.repo && x.number !== undefined);
        const seen = new Map<string, (typeof recent)[number]>(recent.map((x) => [`${x.repo}#${x.number}`, x]));
        void cloud.scanStray([...seen.values()].map((x) => ({ key: `${x.repo}#${x.number}`, since: x.startedAt }))).then((hits) => driver.strays(hits.map((k) => ({ key: k, ...(seen.get(k)?.url ? { url: seen.get(k)!.url! } : {}) }))), () => undefined);
      }, CLOUD_READ_MS);
      if (!mock) tidyRunsTimer = clock.every(() => { tidyRuns(); }, RUNS_TIDY_MS);
      auto = clock.every(() => { if (!mock && driver.autoOn() && scheduler.due()) void scheduler.tick().then((added) => { if (added.length) driver.poke(); }); }, AUTO_CHECK_MS);
      if (begin()) return;
      log.write('driver.locked', { pid: holder });
      retry = clock.every(() => { begin(); }, LOCK_RETRY_MS);
    },
    async stop() {
      stopStall?.(); stopStall = undefined;
      toriHost.stop();
      await live.stop();
      retry?.(); retry = undefined;
      checking?.(); checking = undefined;
      reading?.(); reading = undefined;
      auto?.(); auto = undefined;
      tidyRunsTimer?.(); tidyRunsTimer = undefined;
      tidyOn = false;
      if (running) { running = false; await driver.stop(); }
      lock.release();
    },
  };
}
