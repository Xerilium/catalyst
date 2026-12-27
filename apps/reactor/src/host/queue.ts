/**
 * The queue reader the host runs: the PR library with the owner's own GitHub sign-in. The token stays in this process.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readGate } from './read-gate';
import { AUTO_ACTION } from './driver/scheduler';
import type { CacheStat } from './driver/types';
import { approxMB } from './driver/memory';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { applyExclusions } from '@xerilium/catalyst-queue/exclude';
import { buildQueue } from '@xerilium/catalyst-queue/queue';
import { diskEtags } from './etag-disk';
import { AutopilotCache, GitHub, LabelCache, etagStats } from '@xerilium/catalyst-queue/github';
import { tokenSource } from './token';
import { loadPolicy, readOnePr, readQueue, type ReadState } from '@xerilium/catalyst-queue/read';
import { ackStore, withAcks } from './acks';
import { verdictStore } from './verdicts';
import { pinStore } from './pins';
import { adoptedStore } from './adopted';
import { decisionStore } from './decisions';
import { liveHandle } from './live';
import { Poller, type PollOptions, type PollSaved, type RuntimeChange } from '@xerilium/catalyst-queue/poll';
import { REPO_COMMANDS_KEY } from '@xerilium/catalyst-queue/commands';
import { createCommands, installedPrCommands } from './commands';
import { GitHubWriter } from '@xerilium/catalyst-queue/write';
import { githubMeter } from './github-meter';
import { normalizeGroup, normalizeSub, type Action, type PollView, type QueueList, type ReadStep, type SavedActions } from '@xerilium/catalyst-queue/schema';
import { withPending } from './intents';
import { withTori } from './tori/rows';
import { actionsFile, createActions, type Actions } from './actions';
import { readJsonFile, writeJsonAtomic, writeJsonLazy, writeTextAtomic } from './atomic';
import { createAutopilot, type AutopilotApi } from './autopilot';
import { createDispatcher, dispatchFile } from './dispatch';
import { ACTION_WORD } from '@xerilium/catalyst-queue/strings';
import { plainError } from './plain';
import { noLog, rollFile, type Log } from './log';
import { readSessions, sessionsFile, withSessions } from './sessions';
import { createStore, type Store } from './store';
import { reactorPath, userPolicyFile } from './userdir';

/**
 * The one config file: `REACTOR_QUEUE_CONFIG`, else `.xe/config/reactor.json` in the home folder of the user, when it exists.
 * @req FR:reactor/queue-feed/fresh.config
 * @req FR:reactor/queue-feed/fresh.config.path
 * @req FR:reactor/queue-feed/fresh.config.user
 */
export function policyFile(env: NodeJS.ProcessEnv, _appDir: string, home: string = homedir()): string | undefined {
  if (env.REACTOR_QUEUE_CONFIG) return env.REACTOR_QUEUE_CONFIG;
  const user = userPolicyFile(home);
  return existsSync(user) ? user : undefined;
}

/**
 * The Autopilot label name: `queue.label.autopilot` of the policy file as it is now, else the policy default.
 * @req FR:reactor/sweep-driver/merge
 */
export function autopilotLabelOf(env: NodeJS.ProcessEnv, appDir: string): string {
  try { return loadPolicy(policyFile(env, appDir), { readFile: (p) => readFileSync(p, 'utf8') }).labels.autopilot; } catch { return loadPolicy(undefined, { readFile: () => '{}' }).labels.autopilot; }
}

/** The WIP label name from the policy file, else the default. @req FR:reactor/sweep-driver/stale.wip */
export function wipLabelOf(env: NodeJS.ProcessEnv, appDir: string): string {
  try { return loadPolicy(policyFile(env, appDir), { readFile: (p) => readFileSync(p, 'utf8') }).labels.wip; } catch { return loadPolicy(undefined, { readFile: () => '{}' }).labels.wip; }
}

/** The runs of Reactor, set by the driver: the PRs it holds now and the runs on record. @req FR:reactor/queue/groups.wip.mine */
export const runWork: { current?: () => { busy: Set<string>; runs: Map<string, { startedAt: string; endedAt?: string }[]> } } = {};

/**
 * The reader: GitHub through the PR library, on the owner's own sign-in, and what it keeps of its last read: the list can be rebuilt from the saved actions, or with one PR read again, with no full read.
 * @req FR:reactor/actions/refresh.one
 * @req FR:reactor/github-connection/auth.token.private
 * @req FR:reactor/github-connection/auth.token
 */
export function createReader(appDir: string, env: NodeJS.ProcessEnv = process.env, saved?: () => SavedActions, log: Log = noLog, autopilot: AutopilotCache = new AutopilotCache()) {
  // One ETag store, one Autopilot cache, and one poll state for the life of the host, so each refresh asks GitHub only what changed.
  const stats = { requests: 0, notModified: 0, requestMs: 0, paceMs: 0, retries: 0, slowMs: 0 } as import('@xerilium/catalyst-queue/github').ReadStats;
  const kept = pollStore(env);
  const poll = new Poller(pollOptions(appDir, env), Date.now, kept.load());
  // The facts, the repo times and the quota of the last run: a start reads only what is due. @req FR:reactor/github-connection/poll.start
  // The file holds megabytes, so it is read after the host listens, or at the first call that needs it, never while the host starts. @req NFR:reactor/queue-feed/perf.start
  let restored = false;
  const ensure = (): void => { if (restored) return; restored = true; poll.restore(kept.loadState(), Date.now()); };
  setImmediate(ensure).unref();
  /** Set by a manual refresh: the next read reads every repo. */
  let forceNext = false;
  /** The PRs in view of the manual refresh, when it names them. */
  let forceView: string[] | undefined;
  const answers = diskEtags(join(dirname(cacheFile(env)), 'answers'));
  const io = { work: () => runWork.current?.() ?? {}, pinned: () => pinStore(env).list().map((p) => p.key), adopted: () => adoptedStore(env).adopted(), handedOff: () => adoptedStore(env).handedOff(), extraReports: () => new Map([...verdictStore(env).reports(), ...decisionStore(env).reports(), ...(liveHandle.current?.reports() ?? [])]), stats, etags: answers, autopilot, labels: new LabelCache(), poll, fetch: githubMeter(env).wrap((url: string, init: Parameters<typeof fetch>[1]) => fetch(url, init)) as never, env, now: () => new Date(), readFile: (p: string) => readFileSync(p, 'utf8') };
  let state: ReadState | undefined;
  /** Counts the full reads that began, so a one-PR read that a full read overtook is not put in place. */
  let gen = 0;
  const decorate = (list: QueueList): QueueList => withTori(withAcks(withPending(withSessions(list, readSessions(sessionsFile(env)), env.REACTOR_CHECKOUTS || policyList(appDir, env, 'queue.checkouts')[0] || ''), saved?.().pending), ackStore(env)));
  return {
    async read(onStep?: (s: ReadStep) => void): Promise<QueueList> {
      const file = policyFile(env, appDir);
      gen++;
      stats.requests = 0; stats.notModified = 0; stats.requestMs = 0; stats.paceMs = 0; stats.retries = 0; stats.slowMs = 0; delete stats.slow;
      const began = Date.now();
      // An install waits for this read. @req FR:reactor/sweep-driver/read.priority
      const endRead = readGate.begin();
      log.write('read.start', {});
      const force = forceNext;
      const view = forceView;
      forceNext = false;
      forceView = undefined;
      ensure();
      poll.configure(pollOptions(appDir, env));
      try {
        const r = await readQueue(io, loadPolicy(file, io), onStep, saved?.(), { force, ...(view ? { view } : {}) });
        state = r.state;
        kept.save(poll);
        answers.flush();
        log.write('read', { ms: Date.now() - began, rows: r.list.rows.length, hidden: r.list.hidden, force, ...stats });
        const list = decorate(r.list);
        // A repo with an agent on a PR stays on the start rung. @req FR:reactor/github-connection/poll.due.active
        poll.setActive(list.rows.filter((x) => x.detail?.agent).map((x) => x.repo));
        return list;
      } catch (e) {
        // What the read learned before it failed, and the quota, stay for the next start. @req FR:reactor/github-connection/poll.start.budget
        try { kept.save(poll); answers.flush(); } catch { /* the next read saves again */ }
        log.write('read.failed', { ms: Date.now() - began, error: e instanceof Error ? e.message : String(e), ...stats });
        throw plainError(e, file);
      } finally { endRead(); }
    },
    /**
     * Makes the next read a manual one: it reads every repo, still batched.
     * @req FR:reactor/github-connection/poll.manual
     */
    force(view?: string[]): void { forceNext = true; forceView = view?.length ? view : undefined; },
    /** @req FR:reactor/github-connection/poll.view */
    polling(): PollView { ensure(); return poll.view(); },
    /** True once the saved PR facts are read. */
    restored(): boolean { return restored; },
    /** Told of each change of a learned CI run time. @req FR:reactor/github-connection/poll.runtime */
    onRuntime(fn: (c: RuntimeChange) => void): void { poll.onRuntime = fn; },
    /** The GitHub answers it keeps and the facts of the last read. @req FR:reactor/sweep-driver/memory */
    facts: (): import('@xerilium/catalyst-queue/schema').QueueFacts[] => state?.facts ?? [],
    memory(sized: boolean): CacheStat[] {
      const e = etagStats(io.etags);
      return [
        { name: 'GitHub answers', entries: e.entries, ...(sized ? { approxMB: e.approxMB } : {}) },
        { name: 'PR facts of the last read', entries: state?.facts.length ?? 0, ...(sized && state ? { approxMB: approxMB(state.facts) ?? 0 } : {}) },
      ];
    },
    /**
     * Makes each repo not checked for the start interval due now. Answers how many.
     * @req FR:reactor/github-connection/poll.catchup
     */
    catchUp(): number { ensure(); return poll.catchUp(Date.now()); },
    /** The list of the last read with the saved actions now, or undefined when nothing was read yet. */
    relist(): QueueList | undefined {
      if (!state) return undefined;
      return decorate(buildQueue(state.facts, { ...state.ctx, ...(runWork.current?.() ?? {}), now: io.now() }, saved?.()));
    },
    /**
     * Marks a repo as having the Autopilot label in the last read, so the next relist offers Autopilot there.
     * @req FR:reactor/app/host.autopilot.enable.fresh
     */
    autopilotOn(repo: string): void { state?.ctx.noAutopilot?.delete(repo.toLowerCase()); },
    /** Reads one PR again. Answers the new list, or undefined when a full read began meanwhile or nothing was read yet. */
    async readOne(key: string): Promise<QueueList | undefined> {
      if (!state) return undefined;
      ensure();
      const at = gen;
      const [repo = '', n = ''] = key.split('#');
      try {
        const out = await readOnePr(io, state, repo, Number(n), saved?.());
        if (at !== gen) return undefined;
        state = out.state;
        return decorate(out.list);
      } catch (e) { throw plainError(e, policyFile(env, appDir)); }
    },
  };
}

/** One duration of the policy file: seconds, or a number with `s`, `m`, or `h`. */
export function durationMs(v: string | undefined): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([smh]?)\s*$/i.exec(v ?? '');
  if (!m) return undefined;
  const unit: Record<string, number> = { '': 1000, s: 1000, m: 60_000, h: 3_600_000 };
  const ms = Number(m[1]) * unit[m[2]!.toLowerCase()]!;
  return ms > 0 ? ms : undefined;
}

/** The poll keys of the policy file, by option. */
const POLL_KEYS: Record<string, keyof PollOptions> = { 'queue.poll.fast-floor': 'fastFloorMs', 'queue.poll.idle': 'idleMs', 'queue.poll.max': 'maxMs', 'queue.poll.discover': 'discoverMs' };

/**
 * The poll timing the policy file sets; a missing or bad value keeps the default.
 * @req FR:reactor/github-connection/poll.due.config
 */
export function pollOptions(appDir: string, env: NodeJS.ProcessEnv = process.env): Partial<PollOptions> {
  const v = policyValues(appDir, env, Object.keys(POLL_KEYS));
  const pct = Number((policyValues(appDir, env, ['queue.poll.runtimeChangePct']))['queue.poll.runtimeChangePct']);
  // A whole percent from 1 to 1000 changes the notice threshold of a learned run time. @req FR:reactor/github-connection/poll.runtime
  const runtime = Number.isInteger(pct) && pct >= 1 && pct <= 1000 ? { runtimeChangePct: pct } : {};
  return { ...Object.fromEntries(Object.entries(POLL_KEYS).flatMap(([k, o]) => { const ms = durationMs(v[k]); return ms ? [[o, ms]] : []; })), ...runtime };
}

/** The poll file: `REACTOR_POLL_FILE`, else `poll.json` beside the saved list. */
export const pollFile = (env: NodeJS.ProcessEnv = process.env): string => env.REACTOR_POLL_FILE || join(dirname(cacheFile(env)), 'poll.json');

/**
 * Loads and saves the learned check times and gaps between changes. A save writes only what changed: beside the file, then a rename.
 * The PR facts (megabytes) and the clock (repo times, quota) sit in two files, so a read that changed no PR writes only the small one.
 * @req FR:reactor/github-connection/poll.learn.keep
 * @req FR:reactor/github-connection/poll.due.quiet.keep
 * @req NFR:reactor/queue-feed/perf.budget
 * @req NFR:reactor/queue-feed/perf.state
 */
export function pollStore(env: NodeJS.ProcessEnv = process.env): { load(): PollSaved; loadState(): unknown; save(p: Pick<Poller, 'saved' | 'state'> & { prsRev?(): number; prsText?(): string }): void } {
  const f = pollFile(env);
  let last = '';
  const sf = join(dirname(f), 'poll-state.json');
  const cf = join(dirname(f), 'poll-clock.json');
  let lastPrs = '';
  let lastRev: number | undefined;
  let lastClock = '';
  /** Writes beside the file, then renames; true when it is in place. */
  const put = (file: string, text: string): boolean => {
    try { writeTextAtomic(file, text); return true; } catch { return false; }
  };
  return {
    /** The state of the last run: facts, repo times, quota. The clock file wins over an older single file. @req FR:reactor/github-connection/poll.start.state */
    loadState(): unknown {
      try {
        const x = JSON.parse(readFileSync(sf, 'utf8')) as Record<string, unknown>;
        try { const c = readFileSync(cf, 'utf8'); lastClock = c; return { ...x, ...(JSON.parse(c) as object) }; } catch { return x; }
      } catch { return undefined; }
    },
    load() {
      try {
        const x: unknown = JSON.parse(readFileSync(f, 'utf8'));
        if (!x || typeof x !== 'object' || Array.isArray(x)) return {};
        last = JSON.stringify(x);
        return x as PollSaved;
      } catch { return {}; }
    },
    save(p) {
      const { prs, ...clock } = p.state();
      // The PRs are compared by a counter, not by text; a new start writes them once. @req NFR:reactor/queue-feed/perf.compare.facts
      const rev = p.prsRev?.();
      if (rev === undefined || rev !== lastRev) {
        const prsText = rev !== undefined && p.prsText ? p.prsText() : JSON.stringify(prs);
        if (rev !== undefined || prsText !== lastPrs) { if (put(sf, `{"v":1,"prs":${prsText}}`)) { lastRev = rev; if (rev === undefined) lastPrs = prsText; } }
      }
      const clockText = JSON.stringify(clock);
      if (clockText !== lastClock && put(cf, clockText)) lastClock = clockText;
      const text = JSON.stringify(p.saved());
      // A failed save only loses what was learned since the last one.
      if (text !== last && put(f, text)) last = text;
    },
  };
}

const str = (v: unknown): boolean => typeof v === 'string';
const num = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const ACTIONS = Object.keys(ACTION_WORD) as Action[];
const isRow = (r: unknown): boolean => { const o = r as Record<string, unknown> | null; return !!o && typeof o === 'object' && str(o.url) && str(o.repo) && num(o.number) && str(o.title) && ACTIONS.includes(o.action as Action) && str(o.reason) && num(o.minutes) && str(o.collection); };

/** A parsed value that has every field of a queue list. */
export function isQueueList(x: unknown): x is QueueList {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  return o.v === 1 && str(o.at) && str(o.user) && Array.isArray(o.rows) && o.rows.every(isRow)
    && (o.pendingLive === undefined || (Array.isArray(o.pendingLive) && o.pendingLive.every(str))) && num(o.stalled) && num(o.hidden)
    && (o.unread === undefined || num(o.unread)) && (o.limitedUntil === undefined || str(o.limitedUntil));
}

/** The row shape of the saved list. Raise it when a change to how rows are built makes the saved rows wrong. */
export const CACHE_SHAPE = 2;

/** The saved list file: `REACTOR_CACHE_FILE`, else `~/.xe/reactor/cache/queue.json`. */
export function cacheFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_CACHE_FILE || reactorPath('cache', 'queue.json');
}

/** Removes the temp files that a crashed save left; the temp file of a live process stays. */
function sweepTemp(f: string): void {
  const dir = dirname(f);
  const prefix = `${basename(f)}.`;
  try {
    for (const name of readdirSync(dir)) {
      const pid = name.startsWith(prefix) && name.endsWith('.tmp') ? Number(name.slice(prefix.length, -4)) : NaN;
      if (!Number.isInteger(pid) || pid === process.pid) continue;
      let alive = true;
      try { process.kill(pid, 0); } catch (e) { alive = (e as NodeJS.ErrnoException).code === 'EPERM'; }
      if (!alive) rmSync(join(dir, name), { force: true });
    }
  } catch { /* no folder yet */ }
}

/**
 * Store options that load the last saved list and save each good one. The list holds no token.
 * @req FR:reactor/queue-feed/fresh.cache.disk
 * @req FR:reactor/queue-feed/fresh.cache.disk.start
 * @req FR:reactor/queue-feed/fresh.cache.disk.token
 * @req FR:reactor/queue-feed/fresh.cache.disk.shape
 * @req FR:reactor/queue-feed/fresh.cache.disk.atomic
 * @req FR:reactor/queue-feed/fresh.cache.disk.atomic.clean
 */
/**
 * A saved list read with the current groups: an id or a sub-group that an older host wrote maps to its leaf, and nothing writes the old ids again.
 * @req FR:reactor/queue/groups.tree.legacy
 */
export function readableList(list: QueueList): QueueList {
  return { ...list, rows: list.rows.map((r) => {
    const group = r.group ? normalizeGroup(r.group) ?? r.group : r.group;
    const q = r.detail?.queued;
    const sub = q ? normalizeSub(q.sub) ?? q.sub : undefined;
    const merge = q?.sub === ('merge' as string);
    if (group === r.group && (!q || sub === q.sub)) return r;
    return { ...r, ...(group ? { group } : {}), ...(q ? { detail: { ...r.detail!, queued: { ...q, sub: sub!, ...(merge ? { merge: true } : {}) } } } : {}) };
  }) };
}

export function diskCache(env: NodeJS.ProcessEnv = process.env): { seed?: QueueList; save(list: QueueList): void } {
  const f = cacheFile(env);
  sweepTemp(f);
  let seed: QueueList | undefined;
  // A file of an older row shape is dropped, so its rows are read again with the current rules. @req FR:reactor/queue-feed/fresh.cache.disk.shape.version
  try {
    const x: unknown = JSON.parse(readFileSync(f, 'utf8'));
    if (isQueueList(x)) {
      const { shape, ...rest } = x as QueueList & { shape?: number };
      // The rows stay visible, marked stale, without the fields whose shape changed. @req FR:reactor/queue-feed/fresh.cache.disk.shape.version
      seed = readableList(shape === CACHE_SHAPE ? rest : { ...rest, stale: true, rows: rest.rows.map((r) => { if (!r.detail?.steps) return r; const { steps: _s, ...detail } = r.detail; return { ...r, detail }; }) });
    }
  } catch { /* none yet */ }
  return {
    ...(seed ? { seed } : {}),
    save(list) {
      writeJsonLazy(f, { ...list, shape: CACHE_SHAPE });
    },
  };
}

/** One policy value as a list: the file holds comma-separated text. */
function policyList(appDir: string, env: NodeJS.ProcessEnv, name: string): string[] {
  const f = policyFile(env, appDir);
  try {
    const v = f ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>)[name] : undefined;
    return typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : [];
  } catch { return []; }
}

/**
 * The saved actions a host serves: the file, the writer, the dispatcher, and the agent commands.
 * @req FR:reactor/actions/set.store
 */
export function hostActions(appDir: string, env: NodeJS.ProcessEnv = process.env): Actions {
  const commands = createCommands({ env, checkouts: () => env.REACTOR_CHECKOUTS || policyList(appDir, env, 'queue.checkouts')[0] || '' });
  let writer: { token: string; w: GitHubWriter } | undefined;
  return createActions({
    file: actionsFile(env),
    // The writer follows the sign-in: a new token makes a new writer. @req FR:reactor/queue-feed/private.write
    writer: async () => {
      // The sign-in is read once a minute, not at each click: reading it starts a process. @req FR:reactor/actions/intent.speed
      const token = await tokenSource(env).get();
      if (writer?.token !== token) writer = { token, w: new GitHubWriter(token, githubMeter(env).wrap((url: string, init: Parameters<typeof fetch>[1]) => fetch(url, init)) as never, { audit: auditTo(auditFile(env)) }) };
      return writer.w;
    },
    dispatcher: createDispatcher({ file: dispatchFile(env) }),
    pins: pinStore(env),
    adopted: adoptedStore(env),
    settings: () => policyValues(appDir, env, CMD_KEYS),
    autopilotLabel: () => policyValues(appDir, env, ['queue.label.autopilot'])['queue.label.autopilot'],
    prCommands: (repo) => installedPrCommands(commands.list([repo]), repo),
  });
}

/** The setting key of the agent commands. @req FR:reactor/actions/dispatch.command.repo */
const CMD_KEYS = [REPO_COMMANDS_KEY, 'queue.names', 'queue.loop.confirm'];

/** Text values of some policy keys; a key the file lacks is left out. */
function policyValues(appDir: string, env: NodeJS.ProcessEnv, keys: string[]): Record<string, string> {
  const f = policyFile(env, appDir);
  try {
    const json = f ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>) : {};
    return Object.fromEntries(keys.flatMap((k) => (typeof json[k] === 'string' ? [[k, json[k] as string]] : [])));
  } catch { return {}; }
}

/** The write log: `REACTOR_WRITE_LOG`, else `~/.xe/reactor/write-log.jsonl`. */
export const auditFile = (env: NodeJS.ProcessEnv = process.env): string => env.REACTOR_WRITE_LOG || reactorPath('write-log.jsonl');

/**
 * One line a write, with the time, the PR, and the step; never the token.
 * @req FR:reactor/queue-feed/private.write.audit
 */
// @req NFR:reactor/queue-feed/perf.audit
export function auditTo(file: string, maxBytes = 1_000_000): (e: { repo: string; number: number; step: string }) => void {
  return (e) => {
    try { mkdirSync(dirname(file), { recursive: true }); try { if (statSync(file).size >= maxBytes) rollFile(file); } catch { /* no file yet */ } appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`, { mode: 0o600 }); } catch { /* a log that cannot be written never undoes the step */ }
  };
}

/**
 * The guard of a host store: each list it answers passes the policy file as it is now. A file that cannot be read keeps the list as it is.
 * @req FR:reactor/queue-feed/fresh.exclude.saved
 */
export function exclusionGuard(appDir: string, env: NodeJS.ProcessEnv = process.env): (list: QueueList) => QueueList {
  return (list) => {
    try { return applyExclusions(list, loadPolicy(policyFile(env, appDir), { readFile: (p) => readFileSync(p, 'utf8') })); } catch { return list; }
  };
}

/** The least wait before a timed read, so a check that is due now never spins the timer. */
export const WAKE_MIN_MS = 5_000;

/**
 * When the host reads next by itself: the earliest next check of any repo, or the quota reset while the quota holds the reads.
 * Undefined when no repo is known yet. The wait is at least `WAKE_MIN_MS`.
 * @req FR:reactor/github-connection/poll.wake
 */
export function nextWake(v: PollView, now: number): number | undefined {
  const times = v.repos.map((r) => Date.parse(r.nextAt)).filter((t) => Number.isFinite(t));
  if (!times.length) return undefined;
  let at = Math.min(...times);
  const held = v.heldUntil ? Date.parse(v.heldUntil) : NaN;
  if (Number.isFinite(held) && held > at) at = held;
  return Math.max(WAKE_MIN_MS, at - now);
}

/** How often a quiet host looks again whether someone is at the app or Auto-sweep is on. */
export const QUIET_RECHECK_MS = 60_000;

/**
 * What the timer after a read does: read at the next check, or, while nobody looks at the app and Auto-sweep is off, read nothing and look again in a minute.
 * A focus of the window reads what is due at once (the catch-up), so a quiet host costs the board no staleness.
 * @req FR:reactor/github-connection/poll.quiet
 */
export const wakePlan = (nextMs: number, quiet: boolean): { delay: number; read: boolean } => (quiet ? { delay: QUIET_RECHECK_MS, read: false } : { delay: nextMs, read: true });

/** How late a timer may fire before the host counts it as a wake from sleep. */
export const WAKE_LATE_MS = 120_000;

/**
 * A heartbeat that calls `onWake` when the wall clock jumped past the beat by over `lateMs`, as after a sleep. Works where no power event comes.
 * @req FR:reactor/github-connection/poll.catchup.drift
 */
export function wakeWatch({ onWake, now = Date.now, everyMs = 60_000, lateMs = WAKE_LATE_MS, every = setInterval, stop = clearInterval }: { onWake: () => void; now?: () => number; everyMs?: number; lateMs?: number; every?: (fn: () => void, ms: number) => unknown; stop?: (t: never) => void }): { tick(): void; close(): void } {
  let last = now();
  const tick = () => { const t = now(); if (t - last > everyMs + lateMs) onWake(); last = t; };
  const timer = every(tick, everyMs) as { unref?: () => void };
  timer?.unref?.();
  return { tick, close: () => stop(timer as never) };
}

/** Whether the row of a PR key (`owner/repo#n`) is in a list. */
export const onBoard = (list: QueueList, key: string): boolean => {
  const k = key.toLowerCase();
  return list.rows.some((r) => { const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i.exec(r.url); return !!m && `${m[1]}#${m[2]}`.toLowerCase() === k; });
};

/** The most patches of one PR after a full read overtook the read. @req FR:reactor/actions/refresh.one.overtaken */
const OVERTAKEN_TRIES = 3;

/**
 * Reads one PR again and puts the new list in place, and answers whether its row is on the board after.
 * A full read that begins meanwhile wins; the PR is then patched into its list, so the PR is on the board when this ends.
 * @req FR:reactor/actions/refresh.one
 * @req FR:reactor/actions/refresh.one.fallback
 * @req FR:reactor/actions/refresh.one.overtaken
 */
export async function refreshOne(key: string, d: { readOne(key: string): Promise<QueueList | undefined>; ready(): boolean; store: Pick<Store, 'put' | 'rebuild' | 'idle' | 'get'>; log: Log }): Promise<boolean> {
  const began = Date.now();
  for (let i = 0; i < OVERTAKEN_TRIES && d.ready(); i++) {
    const list = await d.readOne(key).catch((e: unknown) => { d.log.write('refresh.one.failed', { key, error: e instanceof Error ? e.message : String(e) }); throw e; });
    d.log.write('refresh.one', { key, ms: Date.now() - began, patched: !!list, ...(i ? { tries: i + 1 } : {}) });
    if (list) { d.store.put(list); return onBoard(list, key); }
    await d.store.idle();
  }
  if (!d.ready()) await d.store.rebuild();
  return onBoard(await d.store.get(), key);
}

/** The store a host runs: the reader and the saved list wired together. */
export interface HostStore extends Store {
  /** Reads one PR again, then puts the new list in place; a full read when it cannot patch the last one. Answers whether the row of the PR is on the board after. */
  refreshPr(key: string): Promise<boolean>;
  /** Each repo's last and next check and the rate-limit budget, for Monitoring. */
  polling(): PollView;
  /** Tells `fn` of each change of a repo's learned CI run time. */
  onRuntime(fn: (c: RuntimeChange) => void): void;
  /**
   * Checks at once each repo not checked for the start interval: call on a wake from sleep or when the app gets focus.
   * @req FR:reactor/github-connection/poll.catchup
   * @req FR:reactor/github-connection/poll.catchup.focus
   */
  catchUp(reason: string): Promise<void>;
  /** Which repos have the Autopilot label, on the same cache as the reads, and Enable Autopilot. */
  autopilot: AutopilotApi;
  /** Tells the store when the host is quiet: no window has focus and Auto-sweep is off. A quiet host reads nothing on its own timer. @req FR:reactor/github-connection/poll.quiet */
  setQuiet(fn: () => boolean): void;
}

export function hostStore(appDir: string, env: NodeJS.ProcessEnv = process.env, actions?: Actions, log: Log = noLog): HostStore {
  const cache = new AutopilotCache();
  const reader = createReader(appDir, env, actions && (() => actions.get()), log, cache);
  // After each read, a timer reads again at the earliest next check, so a due repo waits for no page and no 60-second refresh. @req FR:reactor/github-connection/poll.wake
  let wake: ReturnType<typeof setTimeout> | undefined;
  let quiet: (() => boolean) | undefined;
  const arm = () => {
    clearTimeout(wake);
    const ms = nextWake(reader.polling(), Date.now());
    if (ms === undefined) return;
    const plan = wakePlan(ms, !!quiet?.());
    const due = Date.now() + plan.delay;
    wake = setTimeout(() => {
      // Nobody looks and Auto-sweep is off: read nothing, and look again in a minute. @req FR:reactor/github-connection/poll.quiet
      if (quiet?.()) { arm(); return; }
      // A timer that fires late slept with the machine. @req FR:reactor/github-connection/poll.catchup.drift
      if (Date.now() - due > WAKE_LATE_MS) reader.catchUp();
      void store.refresh().catch(() => undefined).finally(arm);
    }, plan.delay);
    wake.unref?.();
  };
  const catchUp = async (reason: string): Promise<void> => {
    const n = reader.catchUp();
    log.write('poll.catchup', { reason, repos: n });
    if (n) await store.refresh().then(() => undefined, () => undefined);
    // A refresh inside the cap reads nothing, so set the timer for the repos now due.
    arm();
  };
  wakeWatch({ onWake: () => void catchUp('drift') });
  const read: typeof reader.read = (onStep) => reader.read(onStep).finally(arm);
  const store = createStore({ read, relistFn: reader.relist, ...diskCache(env), guard: exclusionGuard(appDir, env), ttlMs: 60_000, now: Date.now, refreshCapMs: 10_000, log, ownOnly: () => !policyFile(env, appDir) });
  const fetchFn = githubMeter(env).wrap((url: string, init: Parameters<typeof fetch>[1]) => fetch(url, init)) as never;
  // The label name follows the policy file as it is now.
  const label = () => autopilotLabelOf(env, appDir);
  const autopilot = createAutopilot({
    cache, label,
    reader: async () => new GitHub(await tokenSource(env).get(), fetchFn),
    writer: async () => new GitHubWriter(await tokenSource(env).get(), fetchFn, { audit: auditTo(auditFile(env)) }),
    onEnabled: (repo) => { reader.autopilotOn(repo); void store.relist(); },
  });
  const out: HostStore = {
    ...store,
    memory: (sized) => reader.memory(sized),
    facts: () => reader.facts(),
    autopilot,
    polling: () => reader.polling(),
    onRuntime: (fn) => reader.onRuntime(fn),
    catchUp,
    setQuiet: (fn) => { quiet = fn; },
    // A manual refresh reads every repo, still batched. @req FR:reactor/github-connection/poll.manual
    refresh: () => { reader.force(); return store.refresh(); },
    refreshed: (view?: string[]) => { reader.force(view); return store.refreshed(); },
    refreshPr: (key) => refreshOne(key, { readOne: (k) => reader.readOne(k), ready: () => reader.relist() !== undefined, store, log }),
  };
  actions?.bind({ refresh: async (key) => { await out.refreshPr(key); }, relist: () => void store.relist(), autopilotAvailable: (repo) => autopilot.available(repo), nextKind: async (key) => { const g = (await store.get()).rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === key.toLowerCase())?.group; const a = g ? AUTO_ACTION[g as keyof typeof AUTO_ACTION] : undefined; return a; }, draftReview: async (key) => (await store.get()).rows.some((r) => `${r.repo}#${r.number}`.toLowerCase() === key.toLowerCase() && r.detail?.draftReview === true) });
  return out;
}
