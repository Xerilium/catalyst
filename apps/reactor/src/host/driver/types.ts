/**
 * The shapes the driver answers on `/api/driver` and `/api/runs`. Pure types: the UI package imports or mirrors this file.
 */

/** @req FR:reactor/sweep-driver/switch.state */
export type DriverState = 'off' | 'running' | 'paused' | 'waiting';
export type PausedBy = 'owner' | 'driver' | 'unknown';
export type Hold = 'load' | 'check' | 'lock' | 'cause' | 'stop';
/** One parked PR: when, why, and when it is tried again. @req FR:reactor/sweep-driver/park */
export interface Parked { key: string; at: string; retryAt: string; error?: string }
export type MeterKind = 'sessions' | 'servers' | 'cpu' | 'mem';

/** One metric against its limit. CPU and memory are percents of the machine. */
export interface Meter { kind: MeterKind; used: number; limit: number }

/** @req FR:reactor/sweep-driver/$capacity */
export interface Capacity {
  meters: Meter[];
  binding: MeterKind;
  /** The near mark: the percent of each limit from which a metric counts as near. @req FR:reactor/sweep-driver/governor.near */
  near: number;
}

/** One group of processes, by app. @req FR:reactor/sweep-driver/$usage */
export interface Consumer {
  /** The app, such as `Google Chrome` or `Claude`. */
  label: string;
  /** A short program stem, such as `vite`, never the arguments. @req FR:reactor/sweep-driver/governor.top.private */
  stem?: string;
  procs: number;
  /** The processes of the group that Reactor started. */
  reactor: number;
  memMB: number;
  /** Memory as a percent of the machine. */
  memPct: number;
  /** CPU as a percent of the machine; left out on Windows. */
  cpu?: number;
}
export interface Split { reactor: number; other: number }

/** One session or server on the machine. @req FR:reactor/sweep-driver/governor.census.list */
export interface Proc {
  pid: number;
  /** The app family, such as `Claude` or `Dev servers`. */
  label: string;
  stem?: string;
  /** The program and the stem, with `…` for the arguments, such as `node vite …`. @req FR:reactor/sweep-driver/governor.top.private */
  command: string;
  /** True when Reactor started it. */
  reactor: boolean;
  memMB: number;
  /** CPU as a percent of the machine; left out on Windows. */
  cpu?: number;
  /** The `owner/repo#n` of the run that started it. */
  run?: string;
  /** The last folder name of where a session works; never the full path. @req FR:reactor/sweep-driver/governor.census.folder */
  folder?: string;
}

/** One in-memory cache of the host: its entries and, when cheap to tell, its rough size. @req FR:reactor/sweep-driver/$reactor-memory */
export interface CacheStat { name: string; entries: number; approxMB?: number }
/** One part of Reactor by process type. @req FR:reactor/sweep-driver/$reactor-memory */
export interface ReactorPart { id: 'host' | 'board' | 'pane' | 'gpu' | 'network' | 'other'; label: string; memMB: number }
/** One segment of the memory gauge. @req FR:reactor/sweep-driver/monitor.usage.segments */
export interface MemorySegment { id: string; group: 'process' | 'host' | 'cache'; label: string; bytes: number }
/** What Reactor itself uses. @req FR:reactor/sweep-driver/$reactor-memory */
export interface ReactorMemory {
  totalMB: number;
  parts: ReactorPart[];
  host: { rssMB: number; heapMB: number; externalMB: number; arrayBuffersMB: number; caches: CacheStat[] };
  /** The total in MB once a minute, oldest first. */
  /** Each part of the memory as a size in bytes, for a segmented gauge: the processes, the heap, and each cache that has a size. @req FR:reactor/sweep-driver/monitor.usage.segments */
  segments: MemorySegment[];
  trend: number[];
  trendFrom?: string;
  growth?: string;
}

/** What uses the machine. @req FR:reactor/sweep-driver/$usage */
export interface Usage {
  /** False when the process list cannot be read. */
  ok: boolean;
  /** True on Windows, where the list has memory only. */
  memOnly?: boolean;
  /** The top 3 by memory. */
  mem: Consumer[];
  /** The top 3 by CPU. */
  cpu: Consumer[];
  /** How many groups rank between the top 3 and Reactor, by memory and by CPU. @req FR:reactor/sweep-driver/monitor.usage.others */
  memOthers?: number; cpuOthers?: number;
  servers: Split;
  sessions: Split;
  /** Each server, Reactor first. */
  serverList?: Proc[];
  /** Each session, Reactor first. */
  sessionList?: Proc[];
  /** On request, the memory of Reactor. @req FR:reactor/sweep-driver/memory */
  reactor?: ReactorMemory;
}

/** What pushes the most pressing metric. @req FR:reactor/sweep-driver/$cause */
export interface Cause {
  kind: MeterKind;
  used: number;
  limit: number;
  level: 'near' | 'over';
  /** The metric and its top consumers in words. */
  text: string;
  usage?: Usage;
}

/** Whether the board may offer AI actions, and what to fix when not. @req FR:reactor/sweep-driver/ai.view */
export interface AiActions { ready: boolean; reason?: string; fix?: 'monitoring' | 'verify' }

/** The result of one AI test. @req FR:reactor/sweep-driver/$verification */
export interface Verification {
  ok: boolean;
  /** ISO 8601, when it ended. */
  at: string;
  durationMs: number;
  /** Why it failed, in plain words. */
  error?: string;
  /** The backend that ran it. */
  backend?: string;
}

/** One request or comment the host removed because it no longer applies. @req FR:reactor/sweep-driver/clean.log */
export interface Cleanup { at: string; key: string; kind: string; reason: string; /** @req FR:reactor/sweep-driver/context.history.when */ when?: string }

/** One point of the load history, for the Monitoring meters. */
export interface HistoryPoint { at: string; cpu: number; mem: number; sessions: number; servers: number }

/** One hold or resume of the governor, for the Monitoring log. @req FR:reactor/sweep-driver/monitor.log */
export interface HoldEvent { at: string; event: 'hold' | 'resume'; reason: string }

/** @req FR:reactor/sweep-driver/$driver-view */
/**
 * What the Auto-sweep flyout shows: the sessions and servers of Reactor against those outside it, CPU and memory of each as a percent of the machine and of its threshold, and the active sessions by repo.
 * @req FR:reactor/sweep-driver/flyout.data
 */
export interface FlyoutData {
  /** `reactor` is always the length of `items`: the one census of the host. @req FR:reactor/sweep-driver/flyout.census */
  sessions: { reactor: number; outside: number; limit: number; items: { id: string; key: string; kind: RunKind; cloud: boolean }[] };
  /** `reactor` is always the sum of the `count` of `items`, and the live-test servers count with the servers of sessions. */
  servers: { reactor: number; outside: number; limit: number; items: { key: string; kind: 'live' | 'session'; count: number; name: string; url?: string }[]; /** Each server with its PR, kind, port, url, origin, and whether Reactor can stop it. @req FR:reactor/sweep-driver/servers.context */ list: Server[] };
  /** Percent of the machine for Reactor and for the rest, the threshold of the metric, and each as a percent of that threshold. */
  cpu: { reactor: number; outside: number; limit: number; reactorOfLimit: number; outsideOfLimit: number };
  mem: { reactor: number; outside: number; limit: number; reactorOfLimit: number; outsideOfLimit: number };
  /** Cloud sessions in flight, and `queue.agent.cloudMax`; they count in `sessions` too, which is the one max of local and cloud. @req FR:reactor/sweep-driver/flyout.cloud */
  cloud: { sessions: number; limit: number };
  /** The active sessions by repo, with the friendly name of the repo; each run has its PR link and the action it does, for a tooltip. @req FR:reactor/sweep-driver/flyout.active */
  active: { repo: string; name: string; runs: { id: string; number?: number; kind: RunKind; cloud: boolean; /** The PR page, when the run is on a PR. */ url?: string; /** The session link of a cloud run. */ session?: string }[] }[];
  /** The gauge: sessions used of the max as segments, and its tone from the CPU and the memory. @req FR:reactor/sweep-driver/flyout.gauge */
  gauge: { used: number; max: number; segments: ('reactor' | 'outside' | 'free')[]; tone: 'ok' | 'warn' | 'over' };
  /** Why nothing runs while Auto-sweep is on; never silent. @req FR:reactor/sweep-driver/flyout.idle */
  idle?: Idle;
  /** The live-test servers. @req FR:reactor/sweep-driver/flyout.servers */
  liveServers: LiveServerRow[];
  /** Work with no AI: `{running} of {queued}`. @req FR:reactor/sweep-driver/flyout.quick */
  quick: { running: number; queued: number };
  /** The places for status updates, the most and fewest, and the reason with its numbers. @req FR:reactor/sweep-driver/quick.cap.view */
  quickSlots?: import('./pace').QuickPlan;
  /** All actions and sessions: `{active} / {queued}`. @req FR:reactor/sweep-driver/flyout.nav */
  nav: { active: number; queued: number };
  /** The sweep: its state, its interval, and its next look, for a remaining-time pie. @req FR:reactor/sweep-driver/flyout.sweep */
  sweep: { state: 'disabled' | 'running' | 'paused'; intervalMs: number; nextAt?: string };
  /** The sweep now and the last one; the last result stays until the next sweep ends. @req FR:reactor/sweep-driver/sweep.state */
  /** The one limiter that keeps queued work from starting, in one line. @req FR:reactor/sweep-driver/queue.limiter */
  limiter?: string;
  sweepRun: { /** Minutes to clear the queue at the pace of recent runs; 0 when it is empty. @req FR:reactor/sweep-driver/pace.drain */ drainMin?: number; running: boolean; checked: number; total: number; changed: number; checksDone: number; /** One line for the step now: reading, finding, found, or running. @req FR:reactor/sweep-driver/sweep.status */ status?: string; last?: { at: string; startedAt: string; changed: number; queued: number; checksDone: number; errors: number } };
}

/** One live-test server for the flyout. @req FR:reactor/sweep-driver/flyout.servers */
export interface LiveServerRow { key: string; repo: string; name: string; number: number; title?: string; tests: number; /** The address of the running server. */ url?: string; prUrl: string; state: 'starting' | 'running' | 'queued' | 'blocked'; /** When the server began to start, ISO. @req FR:reactor/sweep-driver/live.started */ startedAt?: string; note?: string }

/** The reason no run is active: nothing to sweep, work queued, or work waiting for a start time. */
export interface Idle {
  why: 'nothing' | 'queued';
  /** One plain sentence, with absolute local times. */
  text: string;
  /** Requests the owner queued plus the Auto-sweep items that wait. */
  queued: number;
  /** The next look of Auto-sweep, ISO 8601. */
  nextCheckAt?: string;
  /** The earliest time a parked PR may run again, ISO 8601. */
  nextSweepAt?: string;
}

/** The scopes of the Monitoring capacity boxes; one scope applies to all four. @req FR:reactor/sweep-driver/monitor.scope */
export const CAPACITY_SCOPES = ['hybrid', 'reactor', 'system'] as const;
export type CapacityScope = (typeof CAPACITY_SCOPES)[number];
/** One capacity box, with its value for each scope: `hybrid` is Reactor plus the rest, `reactor` is Reactor, `system` is the machine. */
export interface CapacityBox { id: 'sessions' | 'servers' | 'cpu' | 'mem'; limit: number; reactor: number; outside: number; system: number }
/**
 * One item of the queue: running now, or waiting with the cause.
 * @req FR:reactor/sweep-driver/snapshot.why
 */
export interface QueueItem {
  key: string;
  /** Set when no run will act on the PR: it is no queued work. @req FR:reactor/sweep-driver/queue.held */
  held?: true;
  /** An Updates row that merges the PR. */
  merge?: boolean;
  /** The gate that a Refreshing PR status row waits on. */
  gate?: string;
  kind: string;
  /** A request, the worklist of Auto-sweep, a saved comment, a status update, or a board row the sweep has not queued. */
  source: 'request' | 'worklist' | 'comment' | 'status' | 'steps' | 'board';
  state: 'running' | 'waiting';
  /** Why a waiting item does not run, in plain words. Every waiting item has one. @req FR:reactor/sweep-driver/queue.reason.each */
  why?: string;
  /** True while the item waits for memory: Start anyway starts it. @req FR:reactor/sweep-driver/run.now.load */
  startAnyway?: boolean;
  /** The place in line: n of the items that wait in the same lane, status checks or AI work. @req FR:reactor/sweep-driver/queue.reason.each */
  position?: { n: number; of: number };
  /** The subgroup of Queued for AI the item belongs to; none for work Reactor will not act on. @req FR:reactor/sweep-driver/queued.subs */
  sub?: import('@xerilium/catalyst-queue/schema').QueuedSub;
  /** Where an open Autopilot PR without work belongs: a Waiting group with its gate, or the owner with the cause. @req FR:reactor/queue/groups.sweep */
  place?: { group: 'waiting-review' | 'decision' | 'draft-review'; gate?: string; cause?: string };
  /** The place in the processing order of the AI work, 1 first. @req FR:reactor/sweep-driver/queue.rank */
  rank?: number;
  /** Who started it. @req FR:reactor/sweep-driver/queue.tag */
  origin?: 'asked' | 'auto';
  /** When the work entered the queue, and why it sits where it does. @req FR:reactor/sweep-driver/queue.reason */
  since?: string;
  nextReason?: 'request' | 'pinned' | 'blocker' | 'priority' | 'waited';
  /** The PR is an Autopilot PR, and whether it is approved with no blocker. */
  autopilot?: boolean;
  approved?: boolean;
}

/**
 * What is queued, running, and on the board, with the cause for each item that waits.
 * @req FR:reactor/sweep-driver/snapshot.counts
 */
/** Running AI sessions and checks, every held item, and both. */
export interface QueueTotals { inProgress: number; pending: number; total: number }
export interface QueueSnapshot {
  at: string;
  /** The one limiter that keeps work from starting, in one line; absent when none holds. @req FR:reactor/sweep-driver/queue.limiter */
  limiter?: string;
  counts: {
    /** Runs now, and of those, the AI sessions. */
    running: number; runningAi: number;
    /** Requests the owner asked for that wait to start. */
    queuedRequests: number;
    /** Items of the Auto-sweep worklist, and the PRs parked. */
    worklist: number; parked: number;
    /** Items of each subgroup of Queued for AI. @req FR:reactor/sweep-driver/queued.subs */
    subs: Record<import('@xerilium/catalyst-queue/schema').QueuedSub, number>;
    /** The board rows of each group. */
    groups: Record<string, number>;
  };
  /** What holds all new runs, when something does. */
  hold?: string;
  /** The totals the nav, the Sweep flyout, and Monitoring all show. @req FR:reactor/sweep-driver/queue.totals */
  totals: QueueTotals;
  /** At most 200 items, running first. */
  items: QueueItem[];
  /** The last runs that ended, newest first: how each ended and why, so a page can tell done from failed from never started. @req FR:reactor/sweep-driver/queue.reason.each */
  finished: Array<{ key: string; kind: string; outcome: 'done' | 'failed' | 'cancelled'; /** True when a Host notice tells this failure. */ told?: boolean; reason?: string; /** Who ended it, when the host recorded it. */ by?: import('../dispatch').EndedBy; /** True when the host recorded no cause: the page says so and never guesses. @req FR:reactor/sweep-driver/request.trail.by */ noReason?: true; at: string; /** The request this run answered, with the states it went through. @req FR:reactor/sweep-driver/request.trail */ request?: string; trail?: Array<{ at: string; state: string; reason?: string; by?: import('../dispatch').EndedBy }> }>;
  /** Each PR of My WIP, and what puts it there: a run of Reactor, an agent session, or a WIP label. */
  sweepActive: Array<{ key: string; reactorRun: boolean; agent?: string; wipAt?: string }>;
}

export interface DriverView {
  /** The cause that holds runs, by kind, with its words. @req FR:reactor/sweep-driver/status.banner.cause */
  holdCause?: { code: 'network' | 'github-limit' | 'disk' | 'signin' | 'not-installed' | 'usage' | 'overloaded' | 'cannot-start' | 'other'; text: string };
  /** @req FR:reactor/sweep-driver/snapshot.view */
  queue?: QueueSnapshot;
  /** @req FR:reactor/sweep-driver/flyout.data */
  flyout?: FlyoutData;
  /** What limits the work, each with its reason. */
  limiters?: { id: string; what: string; value: string; why: string; dynamic?: boolean }[];
  /** The time of each phase of a run over the last day. */
  phases?: { phase: string; runs: number; p50Sec: number; p90Sec: number }[];
  /** The four Monitoring capacity boxes and their scopes; `hybrid` is the default. @req FR:reactor/sweep-driver/monitor.scope */
  scoped?: { scopes: readonly CapacityScope[]; default: CapacityScope; boxes: CapacityBox[]; /** The machine: its cores and its memory in MB. @req FR:reactor/sweep-driver/monitor.scope.totals */ totals: { cores: number; memMB: number } };
  /** Set while Stop and save waits: the runs that have not stopped yet. @req FR:reactor/sweep-driver/stop.all.save */
  stopping?: { left: number };
  enabled: boolean;
  state: DriverState;
  /** Why the state is `waiting`, or `paused` by the driver itself. */
  reason?: string;
  /** A pause an older build of the driver saved; no longer set. */
  trip?: { failures: number; error?: string; at: string };
  /** The parked worklist PRs. @req FR:reactor/sweep-driver/park */
  parked?: Parked[];
  /** While paused: who paused. `unknown` is a pause an older build saved with no reason. @req FR:reactor/sweep-driver/switch.state.who */
  pausedBy?: PausedBy;
  /** While waiting: what holds new runs. @req FR:reactor/sweep-driver/switch.state.who */
  hold?: Hold;
  /** While held because Claude Code is not signed in: `expired` when this Mac had a sign-in, `none` when it never did or Reactor cannot tell. `signingIn` is set while the sign-in runs. @req FR:reactor/sweep-driver/signin.kind */
  signIn?: 'expired' | 'none';
  signingIn?: boolean;
  /** Set while the app waits to quit: no new run starts, and `left` local runs go on. @req FR:reactor/sweep-driver/run.stop.quit.done */
  draining?: { left: number; /** The sessions the app waits for, so the owner sees what holds the quit. @req FR:reactor/sweep-driver/run.stop.quit.report */ on: { key: string; kind: string }[] };
  /** Set when the runs are done and the app is about to quit: `wait` while the owner works, `countdown` with the seconds left. @req FR:reactor/sweep-driver/run.stop.quit.settle */
  quit?: { stage: 'wait' } | { stage: 'countdown'; left: number };
  /** The folder of the base clones of cloud runs: the one in use, and the default. @req FR:reactor/sweep-driver/cloud.dir */
  cloudDir?: { path: string; default: string; custom: boolean };
  /** The GitHub requests of the last hour and day, and the quota used. @req FR:reactor/sweep-driver/monitor.github */
  github?: import('../github-meter').GithubUse;
  /** While the GitHub quota holds reads and quick runs. @req FR:reactor/sweep-driver/view.quota */
  quota?: { resetAt: string; /** `critical` when the reset is over 15 minutes away or the quota was hit before within the hour. @req FR:reactor/sweep-driver/view.quota.severity */ severity: 'warn' | 'critical'; detail?: string; /** The quota that hit: `core`, `graphql` or `search`. */ resource?: string; remaining?: number; limit?: number };
  /** A setup problem: `full` holds every AI action, `partial` holds one place (such as cloud) and local runs go on. @req FR:reactor/sweep-driver/view.block */
  block?: { kind: 'setup'; level: 'full' | 'partial'; /** The failed check: the id of a preflight check, or `ai` for the AI test. @req FR:reactor/sweep-driver/view.block.check */ check?: 'claude' | 'auth' | 'node' | 'limits' | 'cloud' | 'ai'; label?: string; fix?: string };
  /** The AI actions queued while Auto-sweep is off and Claude Code is not signed in. @req FR:reactor/sweep-driver/view.aiqueued */
  aiQueued?: number;
  capacity: Capacity;
  /** Whether the board may offer AI actions. @req FR:reactor/sweep-driver/ai.view */
  aiActions: AiActions;
  /** The last AI test, and `running` while one runs. @req FR:reactor/sweep-driver/verify.persist */
  verify?: Partial<Verification> & { running?: boolean };
  /** The last cleanups, oldest first. @req FR:reactor/sweep-driver/clean.log */
  cleaned?: Cleanup[];
  /** While a metric is near or over its limit. @req FR:reactor/sweep-driver/governor.cause */
  cause?: Cause;
  /** Each metric near or over its limit, the most pressing first. @req FR:reactor/sweep-driver/governor.cause */
  causes?: Cause[];
  /** The last samples, oldest first. */
  history: HistoryPoint[];
  /** The last holds and resumes, oldest first. */
  events: HoldEvent[];
  /** Each agent session on the machine, Reactor first. @req FR:reactor/sweep-driver/view.sessions */
  sessions?: Session[];
  /** Each dev server on the machine, Reactor first. @req FR:reactor/sweep-driver/view.servers */
  servers?: Server[];
  /** @req FR:reactor/sweep-driver/view.workspace */
  workspace?: Workspace;
  /** The Auto-sweep worklist items that wait to start. @req FR:reactor/sweep-driver/auto.count */
  autoWaiting?: number;
  /** Who the AI platform is signed in as, from the last check. @req FR:reactor/sweep-driver/view.agent */
  agent?: { email?: string; via: string };
  /** The last notes, oldest first. @req FR:reactor/sweep-driver/context.history */
  notes?: Note[];
  /** The open notices, oldest first. @req FR:reactor/sweep-driver/verify.notice */
  notices?: Notice[];
  /** The notices whose cause cleared in the last hour, oldest first, each with `resolved`. @req FR:reactor/sweep-driver/block.resolve */
  resolved?: Notice[];
  /** While a cause blocks runs: the reason of the first. @req FR:reactor/sweep-driver/block.flag */
  blocked?: { reason: string; /** The `id` of the notice of the cause, so the page shows its action. */ notice?: string };
  /** The open setup prompts, oldest first. @req FR:reactor/sweep-driver/cloud.hold */
  prompts?: Prompt[];
}

export type RunKind = 'review' | 'sweep' | 'assist' | 'loop' | 'update-status' | 'server' | 'chat';
export type RunStatus = 'starting' | 'running' | 'done' | 'failed' | 'gaveup' | 'cancelled' | 'timeout';

/** @req FR:reactor/sweep-driver/$run */
/** What Stop and save or Force stop did to one session. @req FR:reactor/sweep-driver/stop.all */
export interface StopResult { id: string; key: string; result: 'saved' | 'stopped' | 'not-stopped'; /** Why, in plain words, for a result that is not `saved`. */ reason?: string }
export interface StopReport { mode: 'save' | 'force'; results: StopResult[] }
export interface Run {
  id: string;
  /** The Claude session of the run, set when it ends, so a later action can resume it. @req FR:reactor/sweep-driver/run.session */
  sessionId?: string;
  /** When the run ended, or started when it runs, as a local date and time with the time zone. @req FR:reactor/sweep-driver/context.history.when */
  when?: string;
  /** `owner/repo#n` */
  key: string;
  kind: RunKind;
  /** `sdk`, `cli`, or another executor name. */
  backend: string;
  pid?: number;
  /** ISO 8601 */
  startedAt: string;
  status: RunStatus;
  /** Percent of one core. */
  cpu?: number;
  memMB?: number;
  /** Servers in its process tree. */
  servers: number;
  /** The try of the request: 1, then 2, up to the retry limit plus one. */
  attempt: number;
  /** Why a failed run failed, in plain words. @req FR:reactor/sweep-driver/run.retry.reason */
  error?: string;
  /** The id of the dispatch request the run serves. */
  request?: string;
  /** Who stopped the run, when the host knows: the owner, a quit, or a limit. @req FR:reactor/sweep-driver/request.trail.by */
  by?: import('../dispatch').EndedBy;
  /** ISO 8601, set when the run ends. */
  endedAt?: string;
  /** The ms each phase took: `prepare` (the folder), `prep` (fetch and rebase), `install`, and `run` (the agent or `catalyst pr`). @req FR:reactor/sweep-driver/run.phases */
  phases?: Record<string, number>;
  /** The exit code of the agent process, when the host knows it. @req FR:reactor/sweep-driver/registry.record */
  exitCode?: number;
  /** The link of a cloud session. @req FR:reactor/sweep-driver/cloud.track.link */
  url?: string;
  /** The file that takes the output of the run, and the start time of its process in ms: a later host adopts the run by them. @req FR:reactor/sweep-driver/run.survive */
  outFile?: string;
  procStart?: number;
  /** The working folder of the run. */
  cwd?: string;
  /** The model and the effort the run used; left out for the Claude Code default. @req FR:reactor/sweep-driver/settings.card.model */
  model?: string;
  effort?: string;
  /** `owner/repo`. @req FR:reactor/sweep-driver/registry.record.pr */
  repo?: string;
  number?: number;
  /** The PR title of the board row, when the board has it. */
  title?: string;
  /** The WIP label Reactor added for this run, until Reactor takes it off; empty once it did. @req FR:reactor/sweep-driver/wip.start */
  wip?: string;
  /** The literal command line, redacted, with only the task line of the prompt. @req FR:reactor/sweep-driver/registry.record.command */
  command?: string;
  /** What ran the run, such as `claude (local CLI)`. @req FR:reactor/sweep-driver/registry.record.with */
  ranWith?: string;
  /** The program and each argument of what ran it, redacted. @req FR:reactor/sweep-driver/registry.record.with */
  ranArgs?: string[];
  /** The first line of the final report of the run. @req FR:reactor/chat/activity.detail */
  outcome?: string;
}

/** A run that ended without success. */
export const isFailed = (r: Pick<Run, 'status'>): boolean => r.status === 'failed' || r.status === 'gaveup' || r.status === 'timeout';

/** The PR and the command of a run, as its session carries them. @req FR:reactor/sweep-driver/view.sessions.run */
export const runFacts = (r: Run): Pick<Session, 'repo' | 'number' | 'title' | 'command' | 'ranWith'> => ({
  ...(r.repo ? { repo: r.repo } : {}), ...(r.number !== undefined ? { number: r.number } : {}), ...(r.title ? { title: r.title } : {}),
  ...(r.command ? { command: r.command } : {}), ...(r.ranWith ? { ranWith: r.ranWith } : {}),
});

/** True while a run holds a session. */
export const isActive = (r: Pick<Run, 'status'>): boolean => r.status === 'starting' || r.status === 'running';

/** How a session started. @req FR:reactor/sweep-driver/view.sessions */
export type SessionKind = 'desktop' | 'cli' | 'reactor' | 'cloud' | 'other';

/** One agent session on the machine, as Monitoring lists it. @req FR:reactor/sweep-driver/view.sessions @req FR:reactor/sweep-driver/$session */
export interface Session {
  /** The run id for a Reactor run, else `pid:{pid}`. */
  id: string;
  /** The session title or its first prompt when the host can read it, else the folder name. */
  name: string;
  kind: SessionKind;
  /** `Claude Desktop`, `CLI`, `Reactor run`, `Cloud`, or `Other`. */
  kindLabel: string;
  /** The last folder name of where it works; empty when not known. */
  folder: string;
  /** ISO 8601, from the process start time. */
  startedAt: string;
  /** Percent of one core, summed over its process tree. @req FR:reactor/sweep-driver/view.sessions.figures */
  cpu: number;
  /** Resident memory of its process tree. */
  memMB: number;
  /** `active` while its tree uses CPU, else `idle`. */
  status: 'active' | 'idle';
  owner: 'reactor' | 'outside';
  pid: number;
  /** True only for a session Reactor started. */
  stoppable: boolean;
  /** The id of the session that started it, when known. */
  parentId?: string;
  /** The link of a cloud session, where it stops. @req FR:reactor/sweep-driver/cloud.track.link */
  url?: string;
  /** True while Save and stop can reach the run of the session. @req FR:reactor/sweep-driver/live.savestop.report */
  canSaveStop?: boolean;
  /** The PR and the command of its run, or the command line of the process. @req FR:reactor/sweep-driver/view.sessions.run */
  repo?: string;
  number?: number;
  title?: string;
  command?: string;
  ranWith?: string;
}

/** One dev server on the machine. @req FR:reactor/sweep-driver/view.servers @req FR:reactor/sweep-driver/$server */
export interface Server {
  pid: number;
  /** The program and the stem, with `…` for the arguments. */
  command: string;
  port?: number;
  /** The last folder name of where it runs. */
  cwd?: string;
  owner: 'reactor' | 'outside';
  /** The session that started it, by `Session.id`, when found up its parent chain. */
  sessionId?: string;
  cpu: number;
  memMB: number;
  /** ISO 8601, from the process start time. */
  startedAt: string;
  /** The PR the server serves, `owner/repo#n`, with its parts; none for a server outside Reactor. @req FR:reactor/sweep-driver/servers.context */
  key?: string;
  repo?: string;
  number?: number;
  /** What it serves: a live test of a PR, the session of a run, or something else. */
  kind?: 'live' | 'session' | 'other';
  /** The address on this machine, from the port. */
  url?: string;
  /** The project folder it runs in. */
  project?: string;
  /** Only a server Reactor started can be stopped. */
  stoppable?: boolean;
}

/** The folders Reactor works in. @req FR:reactor/sweep-driver/view.workspace */
export interface Workspace {
  /** The fixed worktrees root, read-only, with `~` for the home folder. */
  root: string;
  /** Worktrees under the root. */
  worktrees: number;
  /** Run-local branches Reactor made. */
  branches: number;
  /** Disk used by the root and the cache clones. */
  diskMB: number;
  /** Disk used by the worktrees alone, and the size limit that trims them. @req FR:reactor/sweep-driver/monitor.worktrees */
  worktreeMB?: number;
  /** True when the worktrees are counted but not sized, because the tree is too large to size at once. */
  shallow?: boolean;
  limitGB?: number;
  /** The volume that holds the root: used and total size in MB, left out when it cannot be read. @req FR:reactor/sweep-driver/monitor.volume */
  volume?: { usedMB: number; totalMB: number };
}

/** One History entry that is not a run or a hold: follow-up items of a run, or a PR context removed. @req FR:reactor/sweep-driver/context.history @req FR:reactor/sweep-driver/$note */
/** What a click or a check with no AI reports to History. @req FR:reactor/sweep-driver/context.history.complete */
export interface HistoryEntry { key: string; kind: 'action' | 'check'; action: string; what: string; outcome: 'done' | 'failed'; cause?: string; items?: string[] }
export interface Note { at: string; key: string; kind: 'followups' | 'context' | 'status' | 'config' | 'action' | 'check'; text: string; /** An owner click or a step with no AI: its icon, outcome, and PR. @req FR:reactor/sweep-driver/context.history.complete */ action?: string; outcome?: 'done' | 'failed'; cause?: string; repo?: string; number?: number; title?: string; when?: string; items?: string[]; /** The old and the new value of a `config` note. @req FR:reactor/sweep-driver/config.history */ from?: string; to?: string; by?: 'owner'; /** None means `info`. @req FR:reactor/sweep-driver/severity */ level?: 'error' | 'warning' | 'info' }

/**
 * One thing the owner must fix, for the Notifications tray. `id` is stable, so the page shows it once.
 * @req FR:reactor/sweep-driver/verify.notice
 * @req FR:reactor/sweep-driver/$notice
 */
export interface Notice { id: string; at: string; /** Only an owner who must act earns a warning or an error; all else is info. @req FR:reactor/board-page/notify.tone */ kind: 'info' | 'warning' | 'error'; text: string; /** True for a state of the whole driver (sign-in, hold, check, rate limit, pause, stall) that stays until its cause clears, so the page never keys on the id. @req FR:reactor/sweep-driver/notice.persistent */ persistent?: boolean; /** A stable code and the repo, with no PR number, so the page groups by it; a notice from an older host has none. @req FR:reactor/sweep-driver/notice.group */ group?: string; /** The most common reason of the failed runs in the group. @req FR:reactor/sweep-driver/run.reason */ groupReason?: string; /** The title of the group, such as `Status update failed for Hub PRs`. */ groupTitle?: string; fix?: string; /** What the owner may need beyond the short text; a notice with none shows no Details link. @req FR:reactor/board-page/notify.details.flyout */ details?: NoticeDetails; /** The one action that fixes it: the page posts to `path`. @req FR:reactor/sweep-driver/block.notice.action */ action?: NoticeAction; /** A second, quiet action. @req FR:reactor/board-page/notify.cta */ action2?: NoticeAction; /** Set once its cause cleared: when, and what fixed it. @req FR:reactor/sweep-driver/block.resolve */ resolved?: { at: string; outcome: string } }
/** The details of a notice, shown in a flyout so the text stays short. */
export interface NoticeDetails { explain: string; /** The exact refused step, path, or command. */ step?: string; cause?: string; tried?: string; /** The PRs of a group. */ prs?: string[]; /** Offers the run log. */ runLog?: boolean; /** Choice buttons; each posts to `path`. */ choices?: { label: string; path: string }[] }
/** A host route the page posts to, or a page step the page opens. @req FR:reactor/sweep-driver/block.notice.action */
export type NoticeAction = { label: string; path: string; open?: never } | { label: string; open: 'auto-setup' | 'details' | 'storage' | 'focus-suggested' | 'suggested-list' | 'focus-decisions'; path?: never };
/**
 * What the details of a notice show: the notice, its PR, and the output of the command that failed.
 * @req FR:reactor/sweep-driver/status.details
 */
export interface NoticeDetail extends Notice { key?: string; /** The PR by its friendly name, such as `FinOps hubs 1213`. */ label?: string; url?: string; /** The repo as `owner/repo`, its friendly name, and its page, for a notice about a repo or a PR. @req FR:reactor/sweep-driver/notice.details */ repo?: string; repoName?: string; repoUrl?: string; /** The title of the PR, when known. */ title?: string; /** The session link of a cloud run. */ session?: string; /** When the notice came, as an absolute local date and time with the time zone. Relative time is the page's helper only. */ when?: string; /** The last 8 KB of the output, redacted. */ output?: string }

/** The choices of a setup prompt, in order. @req FR:reactor/sweep-driver/cloud.hold.choices */
export type PromptChoiceId = 'setup' | 'local-pr' | 'local-repo' | 'local-collection' | 'local-all';
/**
 * One choice the owner must make before held work runs.
 * @req FR:reactor/sweep-driver/$prompt
 * @req FR:reactor/sweep-driver/cloud.hold.choices
 */
export interface Prompt {
  /** `setup:{owner/repo}`, in lowercase. */
  id: string;
  at: string;
  kind: 'cloud-setup';
  repo: string;
  collection: string;
  /** The held PRs, `owner/repo#n`. */
  keys: string[];
  text: string;
  /** What the setup lacks, in words. */
  missing: string[];
  choices: { id: PromptChoiceId; label: string }[];
  /** True once the owner chose `Set up now`. */
  started?: boolean;
}

/**
 * What a chat needs of the driver: who uses a PR, the session of its last local run, and one run record for the turns of a chat.
 * A chat run skips the session limit, still counts in Monitoring, and holds the PR so no sweep run starts on it.
 * @req FR:reactor/chat/own.one
 * @req FR:reactor/chat/own.never
 * @req FR:reactor/chat/work.count
 */
export interface ChatSeam {
  /** The run that uses the PR now, with its action; a chat run is not listed. */
  busyBy(key: string): { runId: string; action: string } | undefined;
  /** Sends a message to the run of a PR, after stopping its step when `now`. False when no run takes one. */
  tell?(key: string, text: string, now: boolean): boolean;
  /** The session of the last local run of the PR; `cloudOnly` when every run of the PR was a cloud run. */
  /** The keys of the PRs that have a local session, newest first, for the chats the host keeps in the background. @req FR:reactor/chat/tail.all */
  sessionKeys?(): string[];
  /** The local sessions of a PR, oldest first. @req FR:reactor/chat/parity.history.all */
  sessions?(key: string): { sessionId: string; cwd?: string; at: string }[];
  forgetSessions?(key: string): void;
  lastSession(key: string): { sessionId?: string; cwd?: string; /** The run that holds the session. */ runId?: string; cloudOnly: boolean };
  /** Claims the PR for a chat run, or says who uses it. */
  begin(key: string): { ok: true; runId: string; signal: AbortSignal } | { ok: false; busyBy: { runId: string; action: string } };
  /** Keeps the session id, the folder, the model, and the effort of the chat run. */
  update(runId: string, patch: { sessionId?: string; cwd?: string; model?: string; effort?: string }): void;
  /** The turn changes the PR: adds the WIP label. False when the PR has the label of someone else. */
  changed(runId: string): Promise<boolean>;
  /** Frees the PR, takes the WIP label off when Reactor added it, and writes one History note when the turn changed the PR. */
  end(runId: string, o: { ok: boolean; cancelled?: boolean; error?: string; changed: boolean; summary?: string; commits?: string[] }): Promise<void>;
  /** Stops the run that uses the PR. */
  stopRun(runId: string): void;
  /** Calls `fn` when a run starts or ends. */
  subscribe(fn: () => void): () => void;
}
