/**
 * Builds the host: the store, the driver, the actions, and the HTTP server. The shell gives it the few things only Electron knows, so the same build runs in the main process or in the host process.
 * @req FR:reactor/app/host.isolated
 */
import { join } from 'node:path';
import type { WebReadDeps } from '../src/host/webread';
import { portOptions } from './port';
import type { AppMetric } from '../src/host/driver/memory';
import { startHost } from '../src/host/serve';
import { autopilotLabelOf, hostActions, hostStore, policyFile } from '../src/host/queue';
import { stateFile, withLog } from '../src/host/actions';
import { createAccount } from '../src/host/account';
import { loadPty } from '../src/host/driver/executor-cloud-setup';
import { execTool } from '../src/host/proc';
import { createSetup, createSetupRoutes, terminalLine } from '../src/host/setup';
import { createPolicy } from '../src/host/policy';
import { readValues } from '../src/host/driver/host';
import { prLabel, repoLabel } from '@xerilium/catalyst-queue/settings';
import { createCatalyst } from '../src/host/catalyst';
import { createCommands } from '../src/host/commands';
import { createInstall } from '../src/host/install';
import { createHistory, withHistory } from '../src/host/history';
import { intentsFile, withIntents } from '../src/host/intents';
import { withReactorWork } from '../src/host/reactor-work';
import { adoptedStore, createBotAssigner, createHandoffPruner } from '../src/host/adopted';
import { pinStore, withPins } from '../src/host/pins';
import { createDispatcher, dispatchFile } from '../src/host/dispatch';
import { claimSchema, importPolicy, migrateLegacy } from '../src/host/userdir';
import { createLog } from '../src/host/log';
import { createHostDriver } from '../src/host/driver/host';
import { guardProcess } from '../src/host/process-guard';
import { fixPath } from '../src/host/path';
import { CATALYST_VERSION } from '../src/version';
import { REPO_WATCH_EVERY_MS, REPO_WATCH_FIRST_MS, TOOL_MEDIUM_MS } from '../src/host/limits';
import { createRepoRoutes, createRepoWatch, signatureOf } from '../src/host/repo-watch';
import { tokenSource } from '../src/host/token';
import { withApiBase } from '../src/host/api-base';
import { GitHub } from '@xerilium/catalyst-queue/github';
import { reactorPath } from '../src/host/userdir';

/** What only the shell knows: Electron's process list, the PR pane, the window focus, and a restart of the app. */
export interface ShellHooks {
  appDir: string;
  secret: string;
  port?: number;
  /** True when this host replaces one that stopped, under the same window. */
  restarted?: boolean;
  metrics: () => AppMetric[];
  kindOf: (pid: number) => 'board' | 'pane' | undefined;
  readPage?: WebReadDeps['load'];
  restart: () => void;
  /** True while a window of the app has the focus. */
  focused: () => boolean;
}

export async function buildHost(hooks: ShellHooks) {
  // Nothing writes to the data of a newer Reactor. @req FR:reactor/release/keep.newer
  if (!claimSchema({ app: CATALYST_VERSION, damaged: (copy) => console.warn(`Reactor could not read its version file. It kept a copy at ${copy}.`) })) throw new Error('This data is from a newer Reactor. Get the latest Reactor to open it.');
  // Files an earlier build kept in the old folder move to the Reactor folder once. @req FR:reactor/queue-feed/fresh.userdir.migrate
  const moved: [string, Record<string, unknown>][] = [];
  migrateLegacy({ log: (e, fields) => moved.push([e, fields]) });
  importPolicy({ appDir: hooks.appDir, log: (e, fields) => moved.push([e, fields]) });
  const log = createLog();
  // A stray error never ends the host. @req FR:reactor/sweep-driver/failure.survive
  guardProcess(process, (e, f) => log.write(e, f));
  for (const [e, fields] of moved) log.write(e, fields);
  // A Dock or Finder start has a bare PATH; take the login shell one before any tool runs. @req FR:reactor/app/host.path
  await fixPath({ log: (e, fields) => log.write(e, fields) });
  const history = createHistory();
  // A click writes its intent to the journal and answers at once; the work runs from the journal, and a restart resumes it. @req FR:reactor/actions/intent
  const dispatched = createDispatcher({ file: dispatchFile(process.env) });
  let relist: () => void = () => undefined;
  const actions = withIntents(withHistory(withLog(hostActions(hooks.appDir), log), history), {
    file: intentsFile(process.env),
    // The notice of work in flight names the PR by its friendly name. @req FR:reactor/actions/intent.context
    label: (key) => prLabel(key, readValues(policyFile(process.env, hooks.appDir))['queue.names']),
    has: (i) => ['review', 'sweep', 'assist'].includes(i.kind) && dispatched.list().some((r) => r.key.toLowerCase() === i.key.toLowerCase() && r.kind === i.kind && (r.status === 'queued' || r.status === 'claimed' || Date.parse(r.at) >= Date.parse(i.at))),
    onChange: () => relist(),
  });
  const store = hostStore(hooks.appDir, process.env, actions, log);
  const assignBots = createBotAssigner({ act: (key, body) => actions.act(key, body) });
  const pruneHandoffs = createHandoffPruner({ store: adoptedStore(process.env), state: (key) => actions.prInfo(key) });
  relist = () => { void store.relist().catch(() => undefined); };
  // Unfinished intents run only once this host holds the driver lock. @req FR:reactor/actions/intent.resume.locked
  const sweep = createHostDriver({ appDir: hooks.appDir, env: process.env, onLock: () => actions.resume(), actions, store, log, metrics: hooks.metrics, kindOf: hooks.kindOf, ...(hooks.readPage ? { readPage: hooks.readPage } : {}) });
  history.bind((e) => sweep.driver.record(e), () => sweep.driver.quick());
  actions.bind({ release: (key) => sweep.driver.release(key) });
  const policy = createPolicy({ appDir: hooks.appDir, env: process.env, store, changed: (c) => sweep.settingsChanged(c) });
  sweep.bindSettings((p) => { policy.put(p); });
  const catalystApi = createCatalyst({ env: process.env, current: CATALYST_VERSION, held: () => !!store.polling().heldUntil, autopilotLabel: () => autopilotLabelOf(process.env, hooks.appDir) });
  // First-run setup: detect, install on one click, and sign in in a terminal. @req FR:reactor/setup/first.@http
  const setup = createSetup({
    env: process.env, preflight: sweep.preflight, pty: loadPty(), restart: hooks.restart,
    openApp: async (text) => { const c = terminalLine(process.platform, text); return !!c && (await execTool(c.cmd, c.args, { env: process.env, timeout: TOOL_MEDIUM_MS })).code === 0; },
    // The repos of the board and of the policy, and the cause when the board cannot be read. @req FR:reactor/setup/repos.count
    repos: async () => { const rows = (await store.get()).rows; const list = new Set([...rows.map((r) => r.repo.toLowerCase()), ...policy.get().repos.map((r) => r.repo.toLowerCase())]); return { found: list.size }; },
    // New names join the owners Reactor reads, once each. @req FR:reactor/setup/repos.save
    saveRepos: async (names) => { const have = (policy.get().values['queue.owners'] ?? '').split(/[;,\s]+/).filter(Boolean); const seen = new Set(have.map((n) => n.toLowerCase())); const add = names.filter((n) => !seen.has(n.toLowerCase())); if (add.length) policy.put({ 'queue.owners': [...have, ...add].join(',') }); },
    catalystRepos: async () => { const repos = [...new Set((await store.get()).rows.map((r) => r.repo))]; if (!repos.length) return undefined; const v = await catalystApi.get(repos); return repos.filter((r) => { const x = v.repos[r] ?? v.repos[r.toLowerCase()]; return x && !x.catalyst; }); },
  });
  // A repo named in full that moved is followed to its new name, and one that went is told once and listed quietly. @req FR:reactor/github-connection/read.moved @req FR:reactor/github-connection/read.gone.notice
  const repoWatch = createRepoWatch({
    file: reactorPath('repos-gone.json'),
    owners: () => (policy.get().values['queue.owners'] ?? '').split(/[;,\s]+/).filter(Boolean),
    saveOwners: (entries) => { policy.put({ 'queue.owners': entries.join(',') }); },
    signature: async () => signatureOf(await tokenSource(process.env).get()),
    status: async (repo) => new GitHub(await tokenSource(process.env).get(), withApiBase(fetch, process.env) as never).repoStatus(repo),
    record: (e) => sweep.driver.record(e),
    name: (repo) => repoLabel(repo, policy.get().values['queue.names']),
    now: Date.now,
  });
  // The first look waits for the first read; then one look each half hour.
  setTimeout(() => void repoWatch.check().catch(() => undefined), REPO_WATCH_FIRST_MS).unref();
  setInterval(() => void repoWatch.check().catch(() => undefined), REPO_WATCH_EVERY_MS).unref();
  let overlayRev = 0;
  sweep.driver.subscribe(() => { overlayRev++; });
  const host = await startHost({ store, extras: { retryMerge: (key, before) => sweep.driver.retryMerge(key, before), rowPrint: (key) => sweep.driver.rowPrint(key), revision: () => overlayRev, overlay: (l) => { const pins = pinStore(process.env); for (const key of pins.prune(l)) sweep.driver.record({ key, kind: 'action', action: 'unpin', what: 'Unpinned: PR merged or closed', outcome: 'done' }); assignBots(l); void pruneHandoffs(l).then((keys) => { for (const key of keys) sweep.driver.record({ key, kind: 'action', action: 'assign-back', what: 'Hand-off ended: The PR is no longer with the other person', outcome: 'done' }); }); return withPins(withReactorWork(l, sweep.driver.work()), pins); }, actions, history, log, policy, polling: () => store.polling(), driver: sweep.routes, preflight: sweep.preflight, refreshQueue: () => sweep.driver.refreshQueue(), account: createAccount({ env: process.env, store }), setup: createSetupRoutes(setup), repos: createRepoRoutes(repoWatch), catalyst: catalystApi, commands: createCommands({ checkouts: () => process.env.REACTOR_CHECKOUTS || policy.get().values['queue.checkouts']?.split(',')[0]?.trim() || '' }), install: createInstall({ env: process.env, names: () => policy.get().values['queue.names'] }), refreshPr: (key) => store.refreshPr(key), autopilot: store.autopilot, stateFile: stateFile() }, staticDir: join(hooks.appDir, '..', 'renderer'), secret: hooks.secret, ...portOptions(hooks.port, !!hooks.restarted) });
  return { host, store, sweep, log, history };
}
