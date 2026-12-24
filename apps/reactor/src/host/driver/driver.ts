/**
 * The sweep driver: it looks for pending work, asks the governor, and runs each item through an executor. Every edge is injected.
 */
import { readJsonFile } from '../atomic';
import { activityOf, ownerBlocked } from './handled';
import { readFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import type { PrSavedComment, QueueList } from '@xerilium/catalyst-queue/schema';
import { createSaver } from './saver';
import type { AgentDispatcher } from '../dispatch';
import { reactorPath } from '../userdir';
import type { ContextStore } from './context';
import { REACTOR_PREFIX } from './context';
import { SAVE_STOP_PROMPT, PERMISSION_COMPLAINT, type Work, type SweepExecutor, type Outcome, type LiveRun, type SetupNeed, repoOfKey } from './executor';
import type { Governor } from './governor';
import type { ChatSeam } from './types';
import type { Preflight } from './preflight';
import type { Registry } from './registry';
import { DEFAULT_SERVER_PATTERN, type Sampler } from './sampler';
import { UNREADABLE } from './usage';
import type { Proof, Verifier } from './verify';
import { autoMs, type Scheduler } from './scheduler';
import { NoticeLog, OUTCOME } from './resolved';
import { groupOfNotice, type NoticeGroup } from './notice-group';
import { noticeRuleProblem, prNotice } from './notice-text';
import { errorLine } from './errors';
import type { Decisions } from '../decisions';
import { parseSteps, type LiveSteps } from './steps';
import { approxMB, STEP_MS, trim, type Memory } from './memory';
import { UPGRADE_CATALYST_TASK, buildFixTask, STRAY_TASK } from './safety';
import { filesText } from './prep';
import { approvedClean, type DispatchRequest } from '@xerilium/catalyst-queue/schema';
import { queueTotals } from './totals';
import { answerComment, answerProblem, questionSetOf, questionText } from '@xerilium/catalyst-queue/question';
import { AUTO_ACTION, DRAFT_WHY, NOOP_WHY } from './scheduler';
import { QUICK_DEFAULT, drainMin as drainOf, paceOf, phaseSummary, quickPlan as quickPlanOf, type QuickPlan } from './pace';
import { prLabel, repoLabel, settingName } from '@xerilium/catalyst-queue/settings';
import type { RuntimeChange } from '@xerilium/catalyst-queue/poll';
import { cloudMax as cloudLimit } from './executor-cloud';
import { cloudRoot, defaultCloudDir } from './cloud-dir';
import { isActive, isFailed, type HistoryEntry, type AiActions, type Cleanup, type DriverState, type DriverView, type Hold, type Note, type Notice, type NoticeDetail, type FlyoutData, type LiveServerRow, type Idle, CAPACITY_SCOPES, type CapacityBox, type PausedBy, type Prompt, type Server, type Session, type Workspace, type Run, type RunKind, type RunStatus, type StopReport, type StopResult, type Usage, type CacheStat, runFacts } from './types';
import type { RunHandle } from './runner';
import { worktreeCapGB } from './worktree';

/** The edge to time. A test drives it by hand. */
export interface Clock {
  now(): number;
  /** Calls `fn` every `ms`. Answers the stop. */
  every(fn: () => void, ms: number): () => void;
  /** Calls `fn` once after `ms`. Answers the stop. */
  after(fn: () => void, ms: number): () => void;
}
export const realClock: Clock = {
  now: () => Date.now(),
  every(fn, ms) { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); },
  after(fn, ms) { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
};

/** The pause file: `REACTOR_DRIVER_FILE`, else `~/.xe/reactor/driver.json`. @req FR:reactor/sweep-driver/switch.state.persist */
export function driverFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_DRIVER_FILE || reactorPath('driver.json');
}

export interface DriverDeps {
  /** In order of choice; the last one is the UI executor, the default. @req FR:reactor/sweep-driver/arc.seam */
  executors: SweepExecutor[];
  /** Says why GitHub allows few requests now, or nothing when there is room. @req FR:reactor/sweep-driver/quick.cap.rate */
  rateLow?: () => string | undefined;
  /** The requests GitHub still allows now, the least of its budgets; none when unknown. @req FR:reactor/sweep-driver/quick.cap.view */
  rateRemaining?: () => number | undefined;
  /** While the GitHub quota holds reads and quick runs: when it resets. @req FR:reactor/sweep-driver/view.quota */
  /** The GitHub requests and quota for Monitoring. @req FR:reactor/sweep-driver/monitor.github */
  github?: () => import('../github-meter').GithubUse | undefined;
  quota?: () => { resetAt: string; severity?: 'warn' | 'critical'; detail?: string; resource?: string; remaining?: number; limit?: number } | undefined;
  /** True while the sign-in of Claude Code runs. @req FR:reactor/sweep-driver/signin.start */
  signingIn?: () => boolean;
  dispatcher: Pick<AgentDispatcher, 'list' | 'claim' | 'finish' | 'reclaim' | 'release'> & Partial<Pick<AgentDispatcher, 'cancel'>> & Partial<Pick<AgentDispatcher, 'dispatch'>>;
  comments: { list(): PrSavedComment[]; /** Called when a comment run is done. */ consume(c: PrSavedComment): void };
  /** Tells the PR list that a comment or an action of the owner was handled. @req FR:reactor/sweep-driver/ack.row */
  acked?: (key: string, text: string) => void;
  registry: Registry;
  governor: Governor;
  sampler: Sampler;
  /** The pid of the host, whose tree counts as started by Reactor. Defaults to this process. */
  hostPid?: number;
  /** The saved settings. */
  values: () => Record<string, string>;
  clock?: Clock;
  file?: string;
  log?: (event: string, fields: Record<string, unknown>) => void;
  /** Why no run may start now, such as another host that holds the lock; undefined when runs may start. @req FR:reactor/sweep-driver/run.lock.held */
  blocked?: () => string | undefined;
  /** Stops the live runs an earlier host left, by pid. @req FR:reactor/sweep-driver/run.stop.orphan */
  reap?: (pids: number[]) => void;
  /** Takes over a run an earlier host left, when its process still runs. @req FR:reactor/sweep-driver/run.survive */
  adopt?: (run: Run) => RunHandle | undefined;
  /**
   * The WIP label of a PR, which Reactor owns during an AI run. `ensure` answers whether it added the label; `drop` takes it off.
   * @req FR:reactor/sweep-driver/wip
   */
  wip?: { label(): string; /** Whether the PR has the label; a read that never adds it, for a status update. @req FR:reactor/sweep-driver/wip.held.status */ has?(key: string): Promise<boolean>; ensure(key: string): Promise<{ added: boolean }>; drop(key: string): Promise<void> };
  /** Kills the process tree of a run Reactor started, and nothing else. @req FR:reactor/sweep-driver/stop.all.force */
  kill?: (run: Run) => void;
  /** The lazy review briefs. @req FR:reactor/sweep-driver/brief.lazy */
  briefs?: { run(): Promise<void> };
  /** Stops one server process, gracefully. @req FR:reactor/sweep-driver/servers.stop */
  killServer?: (pid: number) => void;
  /** The cores and the memory of this machine in MB, to turn the figures of a run into a percent of the machine. */
  machine?: () => { cores: number; memMB: number };
  /** How long Stop and save waits for the runs to save, in ms. @req FR:reactor/sweep-driver/stop.all.save */
  saveWaitMs?: number;
  /** The last check before runs, kept fresh by the host; undefined before the first. @req FR:reactor/sweep-driver/switch.state.check */
  check?: () => Preflight | undefined;
  /** The AI test and its proof; leave out for a driver that needs no proof. @req FR:reactor/sweep-driver/verify.proof */
  verifier?: Pick<Verifier, 'proof' | 'view' | 'ran' | 'broke'> & Partial<Pick<Verifier, 'needed' | 'run' | 'notice' | 'everProven'>>;
  /** The notices of other parts, such as a status update that failed. @req FR:reactor/sweep-driver/status.history */
  notices?: () => Notice[];
  /** The suggested tasks: fresh sessions in a target repo that the owner approved or a narrow policy started. @req FR:reactor/followups/start */
  followups?: Pick<import('../followups').Followups, 'pending' | 'tick' | 'started' | 'ended' | 'report'>;
  /** Removes the requests and comments that no longer apply, and answers them. @req FR:reactor/sweep-driver/clean.tick */
  clean?: () => Promise<Cleanup[]>;
  /** The status updates due now, as `update-status` work with the id `status:{key}`; `started` begins the cooldown of the PR. @req FR:reactor/sweep-driver/status.run */
  status?: { pending(): Work[]; started(key: string): void };
  /** The sessions no process list shows, such as cloud runs. @req FR:reactor/sweep-driver/cloud.track.link */
  otherSessions?: () => Session[];
  /** The PR title of a board row, by `owner/repo#n`. @req FR:reactor/sweep-driver/registry.record.pr */
  titleOf?: (key: string) => string | undefined;
  /** The worktrees root, its worktrees and branches, and its disk use, read at each sample. @req FR:reactor/sweep-driver/view.workspace */
  workspace?: () => Promise<Workspace>;
  /** Opens the session of a run in Claude Desktop. @req FR:reactor/sweep-driver/talk.desktop */
  desktop?: { open(run: Run | undefined): Promise<import('./desktop').DesktopResult> };
  /** The last board read, with no new read. @req FR:reactor/sweep-driver/snapshot.counts */
  board?: () => QueueList | undefined;
  /** The Auto-sweep worklist: items with the id `auto:{key}`, started with no request. @req FR:reactor/sweep-driver/auto.worklist */
  auto?: Pick<Scheduler, 'pending' | 'explain' | 'started' | 'ended' | 'parked' | 'handled' | 'nextAt' | 'runNow' | 'sweep' | 'reset'> & { fill?: Scheduler['fill'] };
  /** The live-test servers, as the live module reports them. @req FR:reactor/sweep-driver/flyout.servers */
  liveServers?: () => { key: string; state: LiveServerRow['state']; url?: string; note?: string; steps?: string[]; startedAt?: string }[];
  /** Reads every repo again, for Run now. @req FR:reactor/sweep-driver/sweep.now */
  readBoard?: () => Promise<unknown>;
  /** What Reactor itself uses, for the usage on request; sampled once a minute. @req FR:reactor/sweep-driver/memory */
  memory?: Pick<Memory, 'view' | 'sample'>;
  /** The PR context: read before a run, written after it. @req FR:reactor/sweep-driver/context.seam */
  context?: Pick<ContextStore, 'load' | 'save'>;
  /** The decisions Reactor raises on a PR, answered by the owner's normal action. @req FR:reactor/sweep-driver/decision */
  /** The pinned PRs: the snapshot counts them in `pinned`, and nothing else reads them. @req FR:reactor/queue/groups.pinned */
  pinned?: () => string[];
  /** The store of the verdicts of review runs. @req FR:reactor/sweep-driver/review.verdict.store */
  verdicts?: Pick<import('../verdicts').Verdicts, 'record'>;
  /** Finds the cause of a failure of Reactor itself, and fixes what is known. @req FR:reactor/sweep-driver/doctor */
  doctor?: Pick<import('./doctor').Doctor, 'diagnose'>;
  /** Asks a bot to rebase its own PR with the bot's command. Rejects for a PR from a fork. @req FR:reactor/sweep-driver/bot.rebase */
  botRebase?: (key: string, bot: string) => Promise<void>;
  /** Reads whether a PR is open and whether it still conflicts. @req FR:reactor/sweep-driver/bot.rebase.check */
  prInfo?: (key: string) => Promise<{ state: 'open' | 'closed' | 'merged'; mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' }>;
  decisions?: Pick<Decisions, 'raise' | 'open' | 'answer' | 'reopen' | 'clear' | 'list' | 'takeLegacy'> & Partial<Pick<Decisions, 'byId' | 'draft' | 'close'>>;
  /** True when the network answers: any reply from GitHub counts. While the network is down, Host asks every 30 s. @req FR:reactor/sweep-driver/notice.network.probe */
  probe?: () => Promise<boolean>;
  /** Posts a comment on a PR as the owner, for the answer of a decision panel. @req FR:reactor/decisions/submit.comment */
  postComment?: (key: string, text: string) => Promise<void>;
  /** The test steps an AI session derives for a live test. @req FR:reactor/sweep-driver/live.steps.derive */
  steps?: LiveSteps;
  /** The collection of a repo, as the board names it, for a setup prompt. @req FR:reactor/sweep-driver/cloud.hold.choices */
  collectionOf?: (repo: string) => string;
}

export interface Driver {
  /** The seam of the in-app chat. @req FR:reactor/chat/own.one */
  chat: ChatSeam;
  /** Reconciles, then starts the tick and the sampling. */
  start(): void;
  /** The in-memory lists of the driver, with their entries and rough size. @req FR:reactor/sweep-driver/memory */
  caches(sized?: boolean): CacheStat[];
  /** Ends the timers and stops each run, and starts no run after it. A run that stops this way goes back to queued at the next start. Settles when the runs ended. @req FR:reactor/sweep-driver/run.stop */
  stop(): Promise<void>;
  /** Looks for work at once: an action was saved. */
  poke(): void;
  /** One look for work. Two calls at once make one look and one more after it. */
  tick(): Promise<void>;
  /** One sample of the machine and of each run. */
  sample(): Promise<void>;
  view(): DriverView;
  pause(): void;
  /** Clears the pause, the reason, and the failed-run count. @req FR:reactor/sweep-driver/breaker.resume.reset */
  resume(): void;
  /** True while the pause flag is set, whatever the switch says. @req FR:reactor/sweep-driver/breaker.resume.guard */
  paused(): boolean;
  /** Starts no new run while on; the runs and the sweep in flight go on. It is kept in memory only, so a restart starts clean. @req FR:reactor/sweep-driver/run.stop.quit.done */
  drain(on: boolean): void;
  /** True while the driver starts no new run for a quit when done. */
  draining(): boolean;
  /** Whether Auto-sweep is on. */
  autoOn(): boolean;
  /** Sets what the page shows of the quit that waits for the owner; undefined clears it. @req FR:reactor/sweep-driver/run.stop.quit.settle */
  setQuit(s: DriverView['quit']): void;
  /** The owner's answer to that: set by the shell. Answers false when no quit waits. @req FR:reactor/sweep-driver/run.stop.quit.actions */
  quitAction(a: 'now' | 'cancel' | 'snooze'): boolean;
  onQuitAction?: (a: 'now' | 'cancel' | 'snooze') => void;
  /** Stops one run; with `save`, it asks the run to save its work and stop, when the run takes a message. Answers it, or undefined when there is none. @req FR:reactor/sweep-driver/live.savestop */
  cancel(runId: string, opts?: { save?: boolean }): Run | undefined;
  /** Lets go of a PR that is no longer the owner's turn: stops its runs as Stop does, and drops its queued work. @req FR:reactor/sweep-driver/release */
  release(key: string): void;
  /** Stops every run Reactor started: `save` asks each local run to save and stop, then stops what is left after a wait; `force` kills their process trees. Pauses the driver first. @req FR:reactor/sweep-driver/stop.all */
  stopAll(mode: 'save' | 'force'): Promise<StopReport>;
  /** Stops one server that Reactor started; never one outside Reactor. @req FR:reactor/sweep-driver/servers.stop */
  stopServer(pid: number): Promise<{ ok: boolean; reason?: string }>;
  /** Marks a click that takes time as running until the returned function is called. @req FR:reactor/sweep-driver/flyout.quick */
  quick(): () => void;
  /** Takes the WIP label that Reactor added off a PR, after a failed removal. @req FR:reactor/sweep-driver/wip.stale */
  removeWip(key: string): Promise<{ ok: boolean; reason?: string }>;
  /** Calls `fn` after each pass of the sweep: the worklist fill of Auto-sweep, and a manual sweep. @req FR:reactor/tori/run.sweep */
  onPass(fn: () => void | Promise<void>): void;
  /** Reads every repo and runs a look now; false while Auto-sweep is off or paused. @req FR:reactor/sweep-driver/sweep.now */
  sweepNow(): Promise<boolean>;
  /** Pauses and ends the sweep step; running work finishes and nothing is lost. @req FR:reactor/sweep-driver/stop.finish */
  stopFinish(): void;
  /** Clears the cooldown and the park of the work of a PR, so it may start again. @req FR:reactor/sweep-driver/doctor.fix.set */
  clearWait(key: string): void;
  /** Waits until no work waits and none runs; false when the wait ends first. The doctor session takes a slot only then. @req FR:reactor/sweep-driver/doctor.slot */
  whenIdle(signal?: AbortSignal): Promise<boolean>;
  /** Clears the parked, handled, and idle marks and the cooldowns, reads the board once, and writes one History entry; owner click only. @req FR:reactor/sweep-driver/queue.rebuild */
  rebuildQueue(): Promise<void>;
  /** True while Save and stop can reach the run. @req FR:reactor/sweep-driver/live.savestop */
  canSaveStop(runId: string): boolean;
  /** Removes the failed runs from the registry. Answers how many. @req FR:reactor/sweep-driver/monitor.clear */
  clearFailed(): number;
  /** What uses the machine now, read on request with the top 8. @req FR:reactor/sweep-driver/governor.top.@http */
  /** The queue now, and a `driver.snapshot` line in the log. @req FR:reactor/sweep-driver/snapshot.log */
  snapshot(): import('./types').QueueSnapshot;
  /** The work Reactor does or will do, one entry for each piece, with its subgroup of Queued for AI. @req FR:reactor/sweep-driver/queued.subs */
  work(): Array<{ key: string; sub?: import('@xerilium/catalyst-queue/schema').QueuedSub; kind: string; why?: string; since?: string; nextReason?: 'request' | 'pinned' | 'blocker' | 'priority' | 'waited' }>;
  /** Opens the session of a run in Claude Desktop. @req FR:reactor/sweep-driver/talk.desktop */
  desktop(runId: string): Promise<import('./desktop').DesktopResult>;
  /** The usage now; `top` is how many groups to rank, from 1 to 10, 3 when it is left out. @req FR:reactor/sweep-driver/governor.top.count */
  usage(top?: number): Promise<Usage>;
  runs(): Run[];
  /** Calls `fn` when a run, the load, or the state changes. */
  subscribe(fn: () => void): () => void;
  /** Resolves when no run is going. */
  idle(): Promise<void>;
  /** Adds a History note. @req FR:reactor/sweep-driver/context.history */
  note(n: Omit<Note, 'at'>): void;
  /** Adds a click or a check with no AI to History, with the friendly name, the title, and the outcome. @req FR:reactor/sweep-driver/context.history.complete */
  record(e: HistoryEntry): void;
  /** The PRs that hold a comment with only a file name from a cloud session; each gets one notice, and a PR that no longer does loses it. @req FR:reactor/sweep-driver/cloud.track.scan */
  strays(list: { key: string; url?: string }[]): void;
  /** A repo's learned CI run time changed: one History entry, and a notice only past the owner's percent. @req FR:reactor/sweep-driver/runtime.learned */
  runtimeChange(c: RuntimeChange): void;
  /** One open setup prompt, by id. @req FR:reactor/sweep-driver/cloud.hold */
  prompt(id: string): Prompt | undefined;
  /** Marks that the owner chose to set up now; the prompt stays until the repo is ready. @req FR:reactor/sweep-driver/cloud.hold.choices */
  setupStarted(id: string): void;
  /** Queues the action of a cloud run the driver offered to run on this Mac. Answers the request, or undefined when there is no such offer. @req FR:reactor/sweep-driver/cloud.local */
  runLocal(runId: string): DispatchRequest | { comment: string } | undefined;
  /** Names the outcome of a notice the owner resolves now, so the tray says what fixed it. @req FR:reactor/sweep-driver/block.resolve.outcome */
  resolveNotice(id: string, outcome: string): void;
  /** The details of an open or resolved notice, or undefined. @req FR:reactor/sweep-driver/status.details */
  noticeDetail(id: string): NoticeDetail | undefined;
  /** The set with this id, for the panel. @req FR:reactor/decisions/submit.@http.view */
  questionView(id: string): import('@xerilium/catalyst-queue/question').QuestionSet | undefined;
  /** Saves a draft. @req FR:reactor/decisions/draft.save */
  questionDraft(id: string, answers: import('@xerilium/catalyst-queue/question').Answer[]): boolean;
  /** Posts the answer as one PR comment and resumes the AI. @req FR:reactor/decisions/submit.@http.answer */
  questionAnswer(id: string, answers: import('@xerilium/catalyst-queue/question').Answer[], opts?: { stale?: boolean }): Promise<{ status: number; message?: string; posted?: boolean; commentUrl?: string }>;
  /** Closes a set with no comment and no run. @req FR:reactor/decisions/submit.@http.dismiss */
  questionDismiss(id: string): boolean;
  /** Clears the wait of the work a notice is about, so the AI tries again; false when the notice has no PR. */
  retryNotice(id: string): boolean;
  /** Raises or updates one notice of the tray by id, with its cause and what was tried; the same id updates it in place. @req FR:reactor/tori/activity.notice */
  raise(n: { id: string; text: string; kind?: 'info' | 'warning' | 'error'; explain: string; tried?: string }): void;
}

/** A status update starts no agent, so it goes first; the rest go oldest first. @req FR:reactor/sweep-driver/run.order.tier */
/** The most actions with no AI that run at once. @req FR:reactor/sweep-driver/quick.cap */
/** Updates of Auto-sweep that start for each review when both lanes have work. @req FR:reactor/sweep-driver/run.order.balance */
export const UPDATE_REVIEW_RATIO = 2;
/** The last tier of updates: no board row, or another update. @req FR:reactor/sweep-driver/run.order.tier */
const UPDATE_TIERS = 5;
/** Auto-sweep work that waited this long goes before the rest, so no PR starves. @req FR:reactor/sweep-driver/run.order.starve */
export const STARVE_MS = 4 * 3_600_000;
/** A status update past this wall clock stops, so a hung one never holds one of the few status places. @req FR:reactor/sweep-driver/run.timeout.status */
export const STATUS_LIMIT_MS = 10 * 60_000;
const runKind = (w: Work): RunKind => (w.kind === 'comment' ? 'assist' : w.kind);
const TICK_MS = 10_000;
/** A local date and time with the time zone, for an entry of History. @req FR:reactor/sweep-driver/context.history.when */
export const whenOf = (iso: string): string => new Date(iso).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
/**
 * A run that uses an AI session of Reactor's cap on parallel AI runs; a check with no AI never counts as a session, and a chat the owner opened does.
 * @req FR:reactor/sweep-driver/governor.sessions.ai
 * @req FR:reactor/chat/work.count
 */
const isAiRun = (r: { kind: string; backend: string }): boolean => r.kind !== 'server' && r.kind !== 'update-status' && r.backend !== 'check';
/** The cleanups the view and the file keep. @req FR:reactor/sweep-driver/clean.log */
const KEEP_CLEANED = 50;
const SAMPLE_MS = 5_000;
/** How often the queue snapshot goes to the log. @req FR:reactor/sweep-driver/snapshot.log */
const SNAPSHOT_MS = 60_000;
const SNAPSHOT_ITEMS = 200;
/** A snapshot with no change still goes to the log this often. */
export const HEARTBEAT_MS = 5 * 60_000;
/** The notes the view and the file keep. @req FR:reactor/sweep-driver/context.history */
const KEEP_NOTES = 200;
/** A repeat of the same action on the same PR within this time updates its note. @req FR:reactor/sweep-driver/context.history.merge */
const MERGE_MS = 60_000;
/** The backend name of a cloud run, which lists its own sessions. */
const CLOUD_BACKEND = 'cloud';
/** How long Stop and save waits for the runs to save. */
const SAVE_WAIT_MS = 120_000;
/** The groups a usage read on request ranks. @req FR:reactor/sweep-driver/governor.top.reactor */
const TOP_ON_ASK = 3;
/** How often the sessions and servers are read. */
const INVENTORY_MS = 15_000;

/** @req FR:reactor/sweep-driver/switch.config */
export const isOn = (values: Record<string, string>): boolean => /^(true|on|yes|1)$/i.test((values['queue.agent.auto'] ?? '').trim());

/** The wall clock of a run, in ms. @req FR:reactor/sweep-driver/run.timeout.flag */
export function timeoutMs(values: Record<string, string>): number {
  const n = Number(values['queue.agent.timeoutMin']);
  return (Number.isInteger(n) && n >= 1 && n <= 240 ? n : 15) * 60_000;
}

/** The wall clock of a run on this Mac, in ms: `queue.agent.localTimeoutMin`, 5 to 1440, default 60. A safety stop for a hung agent. @req FR:reactor/sweep-driver/run.timeout.local */
export function localTimeoutMs(values: Record<string, string>): number {
  const n = Number(values['queue.agent.localTimeoutMin']);
  return (Number.isInteger(n) && n >= 5 && n <= 1440 ? n : 60) * 60_000;
}

/** The retries after the first try: `queue.agent.maxRetries`, 0 to 5, default 3. @req FR:reactor/sweep-driver/run.retry */
export function maxRetries(values: Record<string, string>): number {
  const v = values['queue.agent.maxRetries']?.trim();
  const n = Number(v);
  return v && Number.isInteger(n) && n >= 0 && n <= 5 ? n : 3;
}
/** An error that says the network is down. */
const NETWORK_ERROR = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|getaddrinfo|network is unreachable|could not resolve host|could not be reached|could not reach|fetch failed|ETIMEDOUT|ECONNRESET/i;
/** The kind of a systemic cause, for the page. @req FR:reactor/sweep-driver/status.banner.cause */
export function fatalCode(error: string | undefined): 'network' | 'github-limit' | 'disk' | 'signin' | 'not-installed' | 'usage' | 'overloaded' | 'cannot-start' | 'other' | undefined {
  if (!fatalReason(error)) return undefined;
  const e = error!;
  if (/not logged in|please run \/login|not signed in|invalid api key|authentication_error/i.test(e)) return 'signin';
  if (/Claude Code is not installed|`claude` command was not found|spawn claude ENOENT/i.test(e)) return 'not-installed';
  if (/no backend could start|did not start/i.test(e)) return 'cannot-start';
  if (/ENOSPC|no space left|disk is full/i.test(e)) return 'disk';
  if (/API rate limit exceeded|secondary rate limit|GitHub quota/i.test(e)) return 'github-limit';
  if (NETWORK_ERROR.test(e)) return 'network';
  if (/usage limit/i.test(e)) return 'usage';
  if (/overloaded|rate_limit_error|\b529\b|no capacity/i.test(e)) return 'overloaded';
  return 'other';
}

/**
 * A systemic cause in a failure, as the words the owner reads: one that holds every run, not one PR. Undefined for a failure of one PR or one repo.
 * A cause that names one repo, such as Catalyst not installed in it, is not systemic.
 * @req FR:reactor/sweep-driver/breaker.fatal
 */
export function fatalReason(error: string | undefined): string | undefined {
  if (!error) return undefined;
  if (/not logged in|please run \/login|not signed in|invalid api key|authentication_error/i.test(error)) return 'Claude Code is not signed in. Sign in and Reactor retries.';
  if (/Claude Code is not installed|`claude` command was not found|spawn claude ENOENT/i.test(error)) return 'Claude Code is not installed. Install it and Reactor retries.';
  if (/no backend could start|did not start/i.test(error)) return `Runs cannot start: ${error.replace(/\.$/, '')}.`;
  if (/ENOSPC|no space left|disk is full/i.test(error)) return 'The disk is full. Free some space and Reactor retries.';
  if (/API rate limit exceeded|secondary rate limit|GitHub quota/i.test(error)) return 'GitHub rate limit reached. Reactor retries when it resets.';
  if (NETWORK_ERROR.test(error)) return 'No network. Reactor retries when it is back.';
  // A usage limit is the owner's own quota, and the output may say when it resets; no capacity is Claude's load. @req FR:reactor/sweep-driver/breaker.fatal
  if (/usage limit/i.test(error)) { const at = /resets?\s+(?:at\s+|in\s+)?([^.\n]{1,40})/i.exec(error)?.[1]?.trim(); return at ? `Your Claude usage limit is reached. It resets ${at}. Reactor retries every ${RECHECK_MS / 60_000} min.` : `Your Claude usage limit is reached. Reactor retries every ${RECHECK_MS / 60_000} min.`; }
  if (/overloaded|rate_limit_error|\b529\b|no capacity/i.test(error)) return `Claude cannot take more runs now. Reactor retries in ${RECHECK_MS / 60_000} min.`;
  return undefined;
}

/** The most offers to run locally that stay. @req FR:reactor/sweep-driver/memory.caps */
const MAX_OFFERS = 50;

/**
 * The sentence of a cloud setup prompt, from the steps left and the PRs waiting.
 * @req FR:reactor/sweep-driver/block.notice.names
 */
export function promptText(name: string, missing: readonly string[], waiting?: number): string {
  const head = `${name} needs cloud setup. Steps left: ${missing.join(', ')}.`;
  return waiting === undefined ? head : `${head} ${plural(waiting, '1 PR is waiting', '{n} PRs are waiting')}.`;
}

/** The wait before one run tries again while a systemic cause holds. @req FR:reactor/sweep-driver/breaker.recheck */
export const RECHECK_MS = 5 * 60_000;

/** The wait before a retry. @req FR:reactor/sweep-driver/run.retry.backoff */
export const BACKOFF_MS = 30_000;
/** The most resolve runs for one PR before the owner decides. @req FR:reactor/sweep-driver/prep.resolve.limit */
/** Resolve sessions for one PR before the AI gives up; the third runs at the highest effort. @req FR:reactor/sweep-driver/prep.resolve.limit */
const MAX_RESOLVES = 3;
/** The wait before the first new resolve session; it doubles for each one after. */
/** The notices of the whole driver: sign-in, hold, check, AI test, rate limit, pause, and stall. @req FR:reactor/sweep-driver/notice.persistent */
/**
 * The notice of a systemic cause that holds every run. Reactor retries a limit or an overload by itself, so that is info.
 * A cause only the owner can fix is an error with the action that fixes it.
 * @req FR:reactor/board-page/notify.tone
 * @req FR:reactor/sweep-driver/status.banner.cause
 */
const breakerNotice = (sys: { reason: string; code?: string; error?: string; at: string }): Notice => {
  const code = sys.code ?? 'other';
  const base = { id: 'breaker', at: sys.at, text: sys.reason, details: { explain: `Auto-sweep started no new runs. ${sys.reason}`, ...(sys.error ? { cause: sys.error } : {}), runLog: true } };
  if (code === 'usage' || code === 'overloaded' || code === 'github-limit') return { ...base, kind: 'info' };
  if (code === 'not-installed') return { ...base, kind: 'error', action: { label: 'Open setup', open: 'auto-setup' } };
  if (code === 'disk') return { ...base, kind: 'error', action: { label: 'Open storage', open: 'storage' } };
  return { ...base, kind: 'error', action: { label: 'Open run log', open: 'details' } };
};

const PERSISTENT = /^(signin|network|breaker|check|verify:ai|rate-?limit|pause|paused|driver-stall)$/;
const RESOLVE_WAIT_MS = 60_000;
/** How long a bot has to rebase its own PR before Reactor resolves it. @req FR:reactor/sweep-driver/bot.rebase */
const BOT_REBASE_WAIT_MS = 10 * 60_000;
/** How often Driver reads a bot PR to see whether the bot rebased it. */
const BOT_POLL_MS = 60_000;
/** How long a PR rests after the AI gave up on its conflict. @req FR:reactor/sweep-driver/decision.rebase.fail */
const RESOLVE_REST_MS = 30 * 60_000;
/** The question a resolve session leaves for the owner. @req FR:reactor/sweep-driver/decision.rebase.ask */

/** The words of the first fix, by check. @req FR:reactor/sweep-driver/ai.view.reason */
const FIX: Partial<Record<Preflight['checks'][number]['id'], string>> = { claude: 'Install Claude Code', auth: 'Sign in to Claude Code', limits: 'Fix the Auto-sweep limits', cloud: 'Set up cloud runs' };

/**
 * The outcome of a notice if its cause clears with no hint from the owner.
 * @req FR:reactor/sweep-driver/block.resolve.outcome
 */
export function outcomeOf(n: Pick<Notice, 'id'>, checks: string[], prompts: ReadonlyMap<string, Pick<Prompt, 'started'>>): string {
  if (n.id === 'breaker') return OUTCOME.resumed;
  if (n.id === 'signin') return OUTCOME.signedIn;
  if (n.id === 'check') return checks.length !== 1 ? OUTCOME.checks : checks[0] === 'auth' ? OUTCOME.signedIn : checks[0] === 'claude' ? OUTCOME.installed : checks[0] === 'limits' ? OUTCOME.limits : checks[0] === 'cloud' ? OUTCOME.cloud : OUTCOME.checks;
  if (n.id.startsWith('verify:')) return OUTCOME.verified;
  if (prompts.has(n.id)) return prompts.get(n.id)!.started ? OUTCOME.cloud : OUTCOME.gone;
  if (n.id.startsWith('local:')) return OUTCOME.runEnded;
  if (n.id.startsWith('status:')) return OUTCOME.status;
  return OUTCOME.other;
}

/** The error of an AI test that is about the sign-in, and the part of it that says it ran out. @req FR:reactor/sweep-driver/signin.notice */
const SIGNIN_ERROR = /not (logged|signed) in|\/login|oauth|session expired|token (has )?expired|could not be refreshed|unauthorized|authentication/i;
const EXPIRED_ERROR = /expired|could not be refreshed/i;

/** The required checks that failed and block runs. */
const failedChecks = (p: Preflight | undefined) => (p && !p.ok ? p.checks.filter((c) => !c.ok && !c.optional && c.id in FIX) : []);

/**
 * Whether the board may offer AI actions: when every required check passes and a test or a real run proved they work, whatever Auto-sweep says.
 * @req FR:reactor/sweep-driver/ai.view
 * @req FR:reactor/sweep-driver/ai.view.ready
 * @req FR:reactor/sweep-driver/ai.view.reason
 * @req FR:reactor/sweep-driver/verify.proof
 */
export function aiActionsOf(check?: Preflight, proof: Proof = { ok: true }): AiActions {
  const failed = failedChecks(check)[0];
  // The cloud check names its own fix. @req FR:reactor/sweep-driver/cloud.ready
  const fix = failed ? (failed.id === 'cloud' && failed.reason ? failed.reason : FIX[failed.id]) : undefined;
  // The Auto-sweep state does not matter: a click runs now. @req FR:reactor/sweep-driver/ai.view.ready
  // A failed check names its fix in the reason; the page offers no setup action. @req FR:reactor/sweep-driver/ai.view
  if (fix) return { ready: false, reason: fix };
  // Queued is not enough: only a proof that runs end well offers the actions. @req FR:reactor/sweep-driver/verify.proof
  return proof.ok ? { ready: true } : { ready: false, reason: proof.reason ?? 'Run a test to confirm AI actions work', fix: 'verify' };
}

/** The choices of a setup prompt, in order. @req FR:reactor/sweep-driver/cloud.hold.choices */
export const promptChoices = (repo: string, collection: string, names?: string): Prompt['choices'] => [
  { id: 'setup', label: 'Set up now' },
  { id: 'local-pr', label: 'Run this PR locally' },
  { id: 'local-repo', label: `Run ${repoLabel(repo, names)} locally` },
  ...(collection ? [{ id: 'local-collection' as const, label: `Run ${collection} locally` }] : []),
  { id: 'local-all', label: 'Run all repos locally' },
];
/** The id of the setup prompt of a repo. */
export const promptId = (repo: string): string => `setup:${repo.toLowerCase()}`;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('{n}', String(n)));

/** Why no run starts after the driver stopped. */
const STOP_REASON = 'Reactor is stopping its runs. Restart Reactor to run them again.';

/** The server pattern of the settings, or the default. @req FR:reactor/sweep-driver/governor.tree.server */
export function serverPattern(values: Record<string, string>): RegExp {
  const p = values['queue.agent.serverPattern']?.trim();
  if (!p) return DEFAULT_SERVER_PATTERN;
  try { return new RegExp(p, 'i'); } catch { return DEFAULT_SERVER_PATTERN; }
}

/** The most of an error the registry keeps. @req FR:reactor/sweep-driver/run.retry.reason */
/** One setting a save changed; an empty value is not set. */
export interface ConfigChange { key: string; from: string; to: string }
/**
 * The History note of one changed setting, by the owner.
 * @req FR:reactor/sweep-driver/config.history
 */
export function configNote(c: ConfigChange): Omit<Note, 'at'> {
  const short = (v: string) => (v.length > 60 ? `${v.slice(0, 59)}…` : v);
  const text = !c.to ? `You cleared ${settingName(c.key)}.` : !c.from ? `You set ${settingName(c.key)} to ${short(c.to)}.` : `You changed ${settingName(c.key)} from ${short(c.from)} to ${short(c.to)}.`;
  return { key: c.key, kind: 'config', text, from: c.from, to: c.to, by: 'owner' };
}

/** Ends text with one full stop and never cuts a word. */
const sentence = (s: string): string => { const t = s.replace(/\s+/g, ' ').trim(); return /[.!?]$/.test(t) ? t : `${t}.`; };
const clip = (s: string | undefined): string | undefined => { const t = s?.replace(/\s+/g, ' ').trim(); return t ? (t.length > 200 ? `${t.slice(0, 199)}…` : t) : undefined; };

/** A pause an older build of the driver saved. */
interface Trip { failures: number; error?: string; at: string }
/** A systemic cause that holds new runs, its last error, and when one run may try again. @req FR:reactor/sweep-driver/breaker.fatal */
interface Cause { reason: string; /** The kind, for the page. */ code?: NonNullable<ReturnType<typeof fatalCode>>; error?: string; at: string; until: number }

interface Entry { runId: string; key: string; runKind: RunKind; ac: AbortController; why?: 'timeout' | 'cancel' | 'shutdown'; request?: string; done: Promise<void>; /** The channel to the running agent, when it takes messages. @req FR:reactor/sweep-driver/live.send */ live?: LiveRun }

/**
 * @req FR:reactor/sweep-driver/run.now
 * @req FR:reactor/sweep-driver/switch.state
 * @req FR:reactor/sweep-driver/switch.state.persist
 * @req FR:reactor/sweep-driver/switch.state.pause
 * @req FR:reactor/sweep-driver/switch.state.keep
 * @req FR:reactor/sweep-driver/switch.audit
 * @req FR:reactor/sweep-driver/run.input
 * @req FR:reactor/sweep-driver/run.order.tier
 * @req FR:reactor/sweep-driver/run.claim
 * @req FR:reactor/sweep-driver/run.claim.once
 * @req FR:reactor/sweep-driver/run.claim.reconcile
 * @req FR:reactor/sweep-driver/run.tick
 * @req FR:reactor/sweep-driver/run.tick.single
 * @req FR:reactor/sweep-driver/run.comment
 * @req FR:reactor/sweep-driver/run.timeout.flag
 * @req FR:reactor/sweep-driver/run.retry
 * @req FR:reactor/sweep-driver/run.retry.count
 * @req FR:reactor/sweep-driver/run.retry.giveup
 * @req FR:reactor/sweep-driver/run.retry.backoff
 * @req FR:reactor/sweep-driver/run.retry.reason
 * @req FR:reactor/sweep-driver/monitor.clear
 * @req FR:reactor/sweep-driver/run.cancel
 * @req FR:reactor/sweep-driver/run.cancel.comment
 * @req FR:reactor/sweep-driver/run.stop
 * @req FR:reactor/sweep-driver/run.stop.orphan
 * @req FR:reactor/sweep-driver/run.lock.held
 * @req FR:reactor/sweep-driver/run.output
 * @req FR:reactor/sweep-driver/arc.seam
 * @req FR:reactor/sweep-driver/arc.seam.same
 * @req FR:reactor/sweep-driver/governor.nokill
 * @req FR:reactor/sweep-driver/governor.tree
 * @req FR:reactor/sweep-driver/verify.proof.drop
 * @req FR:reactor/sweep-driver/verify.persist
 * @req FR:reactor/sweep-driver/clean.tick
 * @req FR:reactor/sweep-driver/clean.log
 * @req NFR:reactor/sweep-driver/cost
 * @req FR:reactor/sweep-driver/live.send
 * @req FR:reactor/sweep-driver/live.send.note
 * @req FR:reactor/sweep-driver/live.savestop
 * @req FR:reactor/sweep-driver/live.savestop.fallback
 * @req FR:reactor/sweep-driver/live.savestop.report
 */
export function createDriver(d: DriverDeps): Driver {
  const clock = d.clock ?? realClock;
  const file = d.file ?? driverFile();
  const log = d.log ?? (() => undefined);
  const subs = new Set<() => void>();
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Entry>();
  let paused = false;
  // The tries of each open request, kept across restarts. @req FR:reactor/sweep-driver/run.retry.count
  // The reason an older build of the driver saved with its pause; cleared at start. @req FR:reactor/sweep-driver/breaker.migrate
  let why = '';
  let trip: Trip | undefined;
  // The systemic cause that holds new runs. @req FR:reactor/sweep-driver/breaker.fatal
  let sys: Cause | undefined;
  // Who paused. @req FR:reactor/sweep-driver/switch.state.who
  let by: PausedBy = 'unknown';
  const tries = new Map<string, number>();
  const failedAt = new Map<string, number>();
  // The saved comments the owner stopped; an edit gives the comment a new id. @req FR:reactor/sweep-driver/run.cancel.comment
  const halted = new Set<string>();
  // True from stop() to the next start(), so a run that ends at shutdown starts no other. @req FR:reactor/sweep-driver/run.stop
  let stopped = false;
  let draining = false;
  let quitView: DriverView['quit'];
  // The last cleanups, oldest first. @req FR:reactor/sweep-driver/clean.log
  let cleaned: Cleanup[] = [];
  // The History notes, oldest first. @req FR:reactor/sweep-driver/context.history
  /** The wait of work that was cancelled with nothing run; saved, so a restart does not start it again at once. @req FR:reactor/sweep-driver/run.retry.cancel.persist */
  let saveWaits: () => void = () => undefined;
  const cancelledAt = new (class extends Map<string, { until: number; n: number; logged: boolean }> {
    override set(k: string, v: { until: number; n: number; logged: boolean }) { super.set(k, v); saveWaits(); return this; }
    override delete(k: string) { const r = super.delete(k); if (r) saveWaits(); return r; }
    override clear() { if (this.size) { super.clear(); saveWaits(); } }
  })();
  /** Work that failed the same way twice, or that a WIP label holds: parked until the PR changes, and kept across a restart. @req FR:reactor/sweep-driver/park.persist */
  const repeats = new Map<string, { key: string; kind: string; src: 'request' | 'worklist' | 'status'; sig: string; n: number; error: string; fp?: string; at: number; parked: boolean; wip?: boolean; asked?: number }>();
  /** The PRs of bots that were asked to rebase: the wait is saved, so a restart asks no bot twice. @req FR:reactor/sweep-driver/bot.rebase.persist */
  const botWait = new Map<string, { entry: { key: string; files: string[]; repoClass: Work['repoClass']; at: string; orig?: Work; notBefore?: number; answer?: string }; label: string; bot: string; until: number; next: number }>();
  let notes: Note[] = [];
  // The sessions, the servers, and the workspace of the last sample. @req FR:reactor/sweep-driver/view.sessions @req FR:reactor/sweep-driver/view.servers @req FR:reactor/sweep-driver/view.workspace
  let inv: { sessions: Session[]; servers: Server[] } | undefined;
  let wsReading = false;
  let ws: Workspace | undefined;
  let invAt = 0;
  // The notices of runs: a status update that failed, by PR, and a run past its wall clock, by run. @req FR:reactor/sweep-driver/status.history @req FR:reactor/sweep-driver/run.timeout.flag
  const runNotices = new Map<string, Notice>();
  const groups = new Map<string, NoticeGroup>();
  /** The runs Stop and save waits on. */
  let saving: Entry[] | undefined;
  // The setup prompts, by repo in lowercase, recomputed at each look. @req FR:reactor/sweep-driver/cloud.hold
  let prompts = new Map<string, Prompt>();
  // @req FR:reactor/sweep-driver/block.resolve
  const noticeLog = new NoticeLog(() => clock.now());
  // The PR and the output of each notice, for its details. @req FR:reactor/sweep-driver/status.details.keep
  const details = new Map<string, { key: string; output?: string }>();
  // The cloud runs the owner may run on this Mac, by run id. @req FR:reactor/sweep-driver/cloud.local
  const offers = new Map<string, Work>();
  // The saved comments the owner sent to this Mac. @req FR:reactor/sweep-driver/cloud.local
  const localIds = new Set<string>();
  try {
    const j = readJsonFile(file) as { paused?: unknown; tries?: unknown; why?: unknown; trip?: unknown; stopped?: unknown; by?: unknown; cleaned?: unknown; notes?: unknown };
    if (Array.isArray((j as { waits?: unknown }).waits)) for (const w of (j as { waits: { id?: unknown; until?: unknown; n?: unknown }[] }).waits) if (w && typeof w.id === 'string' && typeof w.until === 'number' && typeof w.n === 'number' && w.until > clock.now()) Map.prototype.set.call(cancelledAt, w.id, { until: w.until, n: w.n, logged: false });
    if (Array.isArray((j as { parks?: unknown }).parks)) for (const p of (j as { parks: ({ id?: unknown } & Record<string, unknown>)[] }).parks) if (p && typeof p.id === 'string' && typeof p.key === 'string' && typeof p.kind === 'string' && typeof p.at === 'number' && typeof p.sig === 'string') { const { id, ...rest } = p; repeats.set(id, { ...rest, parked: true } as never); }
    if (Array.isArray((j as { botWait?: unknown }).botWait)) for (const b of (j as { botWait: { k?: unknown; entry?: unknown; label?: unknown; bot?: unknown; until?: unknown }[] }).botWait) if (b && typeof b.k === 'string' && b.entry && typeof b.label === 'string' && typeof b.bot === 'string' && typeof b.until === 'number') botWait.set(b.k, { entry: b.entry as never, label: b.label, bot: b.bot, until: b.until, next: 0 });
    if (Array.isArray(j.notes)) notes = (j.notes as Note[]).filter((n) => n && typeof n.at === 'string' && typeof n.key === 'string' && typeof n.kind === 'string' && typeof n.text === 'string').slice(-KEEP_NOTES);
    if (Array.isArray(j.cleaned)) cleaned = (j.cleaned as Cleanup[]).filter((c) => c && typeof c.at === 'string' && typeof c.key === 'string' && typeof c.kind === 'string' && typeof c.reason === 'string').slice(-KEEP_CLEANED);
    paused = j.paused === true;
    if (paused && typeof j.why === 'string') why = j.why;
    // An older build saved no `by`: a reason means the driver paused, none means it is not known.
    by = j.by === 'owner' || j.by === 'driver' ? j.by : why ? 'driver' : 'unknown';
    const tp = j.trip as Partial<Trip> | undefined;
    if (paused && why && tp && typeof tp.failures === 'number' && typeof tp.at === 'string') trip = { failures: tp.failures, at: tp.at, ...(typeof tp.error === 'string' ? { error: tp.error } : {}) };
    if (j.tries && typeof j.tries === 'object') for (const [k, v] of Object.entries(j.tries as Record<string, unknown>)) if (typeof v === 'number' && v > 0) tries.set(k, v);
    if (Array.isArray(j.stopped)) for (const v of j.stopped) if (typeof v === 'string' && v.startsWith('comment:')) halted.add(v);
  } catch { /* not paused */ }
  // A run an older build left counts too, so a request that failed in a loop is not tried again.
  for (const r of d.registry.list()) if (r.request && isFailed(r) && (tries.get(r.request) ?? 0) < r.attempt) tries.set(r.request, r.attempt);
  const saver = createSaver(file);
  const save = () => { try { saver.save({ paused, ...(paused ? { by } : {}), ...(why ? { why } : {}), ...(trip ? { trip } : {}), tries: Object.fromEntries(tries), ...(halted.size ? { stopped: [...halted] } : {}), ...(cleaned.length ? { cleaned } : {}), ...(notes.length ? { notes } : {}), ...(cancelledAt.size ? { waits: [...cancelledAt].map(([id, w]) => ({ id, until: w.until, n: w.n })) } : {}), ...([...repeats].some(([, p]) => p.parked) ? { parks: [...repeats].filter(([, p]) => p.parked).map(([id, p]) => ({ id, ...p })) } : {}), ...(botWait.size ? { botWait: [...botWait].map(([k, b]) => ({ k, entry: b.entry, label: b.label, bot: b.bot, until: b.until })) } : {}) }); } catch { /* the flag lives until restart */ } };
  saveWaits = () => save();
  /** Writes what waits in the files, at stop. @req FR:reactor/sweep-driver/nfr.writes */
  const flushFiles = () => { saver.flush(); d.registry.flush?.(); };
  // Only the owner pauses: a pause the driver saved is cleared, and a pause by the owner stays. @req FR:reactor/sweep-driver/breaker.migrate
  if (paused && by === 'driver') { log('driver.unpause', { reason: why }); paused = false; why = ''; trip = undefined; by = 'unknown'; save(); }
  // A collection has one entry that its next edit updates in place. @req FR:reactor/sweep-driver/config.history.collection
  const addNote = (n: Omit<Note, 'at'>) => {
    const now = clock.now();
    const same = (x: Note) => (n.key.startsWith('collection:') ? x.key === n.key : !!n.action && x.key === n.key && x.action === n.action && x.kind === n.kind && now - Date.parse(x.at) < MERGE_MS);
    notes = [...notes.filter((x) => !same(x)), { at: new Date(now).toISOString(), ...n }].slice(-KEEP_NOTES); save(); emit();
  };
  const record = (e: HistoryEntry) => {
    const names = d.values()['queue.names'];
    const pr = e.key.includes('#');
    const repo = pr ? e.key.slice(0, e.key.indexOf('#')) : /^[^/\s]+\/[^/\s]+$/.test(e.key) ? e.key : undefined;
    const label = pr ? prLabel(e.key, names) : repo ? repoLabel(repo, names) : '';
    const title = pr ? d.titleOf?.(e.key) : undefined;
    const failed = e.outcome === 'failed';
    const cause = clip(e.cause);
    const text = `${label ? `${label}: ` : ''}${e.what}${failed ? ` failed${cause ? `: ${cause}` : ''}` : ''}`;
    addNote({ key: e.key, kind: e.kind, action: e.action, outcome: e.outcome, level: failed ? 'error' : 'info', text, ...(failed && cause ? { cause } : {}), ...(repo ? { repo } : {}), ...(pr ? { number: Number(e.key.slice(e.key.indexOf('#') + 1)) } : {}), ...(title ? { title } : {}), ...(e.items?.length ? { items: e.items } : {}) });
  };
  /** @req FR:reactor/sweep-driver/runtime.learned */
  const runtimeChange = (c: RuntimeChange) => {
    const name = repoLabel(c.repo, d.values()['queue.names']);
    const min = (ms: number) => Math.max(1, Math.round(ms / 60_000));
    const text = c.from ? `CI in ${name} now takes about ${min(c.to.p80)} min, from ${min(c.from.p80)} min.` : `CI in ${name} takes about ${min(c.to.p80)} min.`;
    addNote({ key: c.repo, kind: 'status', level: 'info', text, ...(c.from ? { from: String(c.from.p80), to: String(c.to.p80) } : {}) });
    // A change in CI time is no cause the owner must fix, so it is a History entry only. @req FR:reactor/sweep-driver/runtime.learned
    runNotices.delete(`runtime:${c.repo.toLowerCase()}`);
    emit();
  };
  const limit = () => maxRetries(d.values()) + 1;
  let stops: (() => void)[] = [];
  let looking: Promise<void> | undefined;
  let again = false;
  let sampling: Promise<void> | undefined;
  // What uses the machine, read only while a metric is near or over. @req FR:reactor/sweep-driver/governor.top.idle
  let used: Usage | undefined;

  const emit = () => { settleSweep(); for (const fn of subs) fn(); };
  // Only the runs of Reactor count; the servers and sessions it did not start never do. @req FR:reactor/sweep-driver/governor.census.limit
  // A cloud run uses nothing of this Mac. @req FR:reactor/sweep-driver/cloud.capacity
  const remote = new Set(d.executors.filter((x) => x.place === 'cloud').map((x) => x.name));
  // The one census of what Reactor runs on this Mac: the governor, the KPIs, and the lists all read it, so they always match. @req FR:reactor/sweep-driver/flyout.census
  const census = () => {
    const active = d.registry.active().filter((r) => !remote.has(r.backend));
    // Local and cloud sessions make up the one max. @req FR:reactor/sweep-driver/cloud.capacity
    const sessions = d.registry.active().filter(isAiRun);
    const live = (d.liveServers?.() ?? []).filter((s) => s.state === 'starting' || s.state === 'running');
    const tree = active.filter((r) => r.servers > 0);
    return { active, sessions, live, tree, servers: live.length + tree.reduce((a, r) => a + r.servers, 0) };
  };
  const usage = () => { const c = census(); return { sessions: c.sessions.length, servers: c.servers }; };
  /**
   * The data of the flyout. Sessions and servers count what Reactor started against what it did not.
   * @req FR:reactor/sweep-driver/flyout.data
   */
  const flyoutData = (): FlyoutData => {
    const cap = d.governor.capacity(usage());
    const m = d.machine?.() ?? { cores: Math.max(1, cpus().length), memMB: totalmem() / 1048576 };
    const lim = (k: string) => cap.meters.find((x) => x.kind === k)?.limit ?? 0;
    const load = d.governor.load();
    const mine = d.registry.active().filter((r) => !remote.has(r.backend));
    const round = (n: number) => Math.round(n * 10) / 10;
    const split = (used: number, limit: number, machineLoad: number) => {
      const reactor = Math.min(100, Math.max(0, used));
      const outside = Math.max(0, Math.min(100, machineLoad) - reactor);
      const of = (x: number) => (limit > 0 ? round((x / limit) * 100) : 0);
      return { reactor: round(reactor), outside: round(outside), limit, reactorOfLimit: of(reactor), outsideOfLimit: of(outside) };
    };
    const outside = (list: { owner: string }[] | undefined) => (list ?? []).filter((x) => x.owner === 'outside').length;
    const by = new Map<string, FlyoutData['active'][number]>();
    for (const r of d.registry.active().filter(isAiRun)) {
      const repo = r.key.includes('#') ? r.key.slice(0, r.key.indexOf('#')) : r.key;
      const g = by.get(repo.toLowerCase()) ?? { repo, name: repoLabel(repo, d.values()['queue.names']), runs: [] };
      g.runs.push({ id: r.id, ...(r.number !== undefined ? { number: r.number } : {}), kind: r.kind, cloud: remote.has(r.backend), ...(r.number !== undefined ? { url: `https://github.com/${repo}/pull/${r.number}` } : {}), ...(remote.has(r.backend) && r.url ? { session: r.url } : {}) });
      by.set(repo.toLowerCase(), g);
    }
    const sessions = { reactor: census().sessions.length, outside: outside(inv?.sessions), limit: lim('sessions'), items: census().sessions.map((r) => ({ id: r.id, key: r.key, kind: r.kind, cloud: remote.has(r.backend) })) };
    const cpu = split(mine.reduce((a, r) => a + (r.cpu ?? 0), 0) / m.cores, lim('cpu'), load.cpu);
    const mem = split((mine.reduce((a, r) => a + (r.memMB ?? 0), 0) / m.memMB) * 100, lim('mem'), load.mem);
    // Yellow past 90% of a threshold, red over it. @req FR:reactor/sweep-driver/flyout.gauge
    const worst = Math.max(cpu.reactorOfLimit + cpu.outsideOfLimit, mem.reactorOfLimit + mem.outsideOfLimit);
    const used = sessions.reactor + sessions.outside;
    const max = Math.max(sessions.limit, used);
    const gauge: FlyoutData['gauge'] = { used, max, segments: [...Array(sessions.reactor).fill('reactor'), ...Array(sessions.outside).fill('outside'), ...Array(Math.max(0, max - used)).fill('free')], tone: worst > 100 ? 'over' : worst > 90 ? 'warn' : 'ok' };
    const cloudNow = d.registry.active().filter((r) => remote.has(r.backend)).length;
    return {
      sessions,
      servers: { reactor: census().servers, outside: outside(inv?.servers), limit: lim('servers'), items: [...census().live.map((s) => ({ key: s.key, kind: 'live' as const, count: 1, name: prLabel(s.key, d.values()['queue.names']), ...(s.url ? { url: s.url } : {}) })), ...census().tree.map((r) => ({ key: r.key, kind: 'session' as const, count: r.servers, name: prLabel(r.key, d.values()['queue.names']) }))], list: serversNow() },
      cpu, mem, gauge,
      cloud: { sessions: cloudNow, limit: cloudLimit(d.values()) },
      active: [...by.values()],
      liveServers: (d.liveServers?.() ?? []).map((s) => {
        const repo = s.key.slice(0, s.key.indexOf('#'));
        const number = Number(s.key.slice(s.key.indexOf('#') + 1));
        const title = d.titleOf?.(s.key);
        return { key: s.key, repo, name: repoLabel(repo, d.values()['queue.names']), number, ...(title ? { title } : {}), tests: s.steps?.length ?? 0, ...(s.url ? { url: s.url } : {}), prUrl: `https://github.com/${repo}/pull/${number}`, state: s.state, ...(s.startedAt ? { startedAt: s.startedAt } : {}), ...(s.note ? { note: s.note } : {}) };
      }),
      quick: quickOf(),
      quickSlots: quickPlanNow(),
      nav: navFromItems(),
      sweepRun: sweepRunOf(),
      sweep: { state: !enabled() ? 'disabled' : paused ? 'paused' : 'running', intervalMs: autoMs(d.values()), ...(d.auto?.nextAt ? { nextAt: new Date(Math.max(d.auto.nextAt(), clock.now())).toISOString() } : {}) },
      ...idleOf(),
    };
  };
  // A click that takes time counts as quick work while it runs. @req FR:reactor/sweep-driver/flyout.quick
  let quickNow = 0;
  const checksRunning = () => d.registry.active().filter((r) => !isAiRun(r) && r.kind === 'update-status').length;
  const checksQueued = () => (d.status?.pending() ?? []).filter((w) => !busy(w.key)).length;
  const quickOf = () => ({ running: checksRunning() + quickNow, queued: checksQueued() });
  /** @req FR:reactor/sweep-driver/flyout.nav */
  const navFromItems = () => { const t = queueNow().totals; return { active: t.inProgress, queued: t.pending }; };
  const navOf = () => ({ active: d.registry.active().filter((r) => r.kind !== 'server').length + quickNow, queued: d.dispatcher.list().filter((r) => r.status === 'queued').length + waitingAuto() + checksQueued() });
  /** Why nothing runs while Auto-sweep is on. @req FR:reactor/sweep-driver/flyout.idle */
  /** The sweep: running from the click, with its counts, and the last result. @req FR:reactor/sweep-driver/sweep.state */
  let sweeping = false;
  /** The live step of the sweep, in plain words: the phase of `sweepNow`, so the flyout never shows a bare spinner. @req FR:reactor/sweep-driver/sweep.status */
  let sweepPhase: { kind: 'read' | 'find' | 'found' | 'queue'; text?: string; total?: number } | undefined;
  let sweepId = 0;
  const endSweep = () => { sweepId++; sweeping = false; sweepPhase = undefined; };
  /** The queue step ends with the queue: nothing waits and no AI run is active, or the driver paused or stopped. */
  function settleSweep() { if (sweeping && sweepPhase?.kind === 'queue' && (paused || stopped || (!pending().length && !d.registry.active().some(isAiRun)))) endSweep(); }
  const sweepText = (): string | undefined => {
    if (!sweeping || !sweepPhase) return undefined;
    if (sweepPhase.kind !== 'queue') return sweepPhase.text;
    const act = d.registry.active().filter(isAiRun);
    const left = pending().length + act.length;
    const total = Math.max(sweepPhase.total ?? 0, left);
    const n = Math.min(total, total - left + 1);
    const cur = act[0];
    return cur ? `Running ${n} of ${total}: ${prLabel(cur.key, d.values()['queue.names'])} ${cur.kind}` : `${left} of ${total} queued`;
  };
  /** Run now: starts that pass the load limits once, as many as were queued at the click. @req FR:reactor/sweep-driver/run.now.override */
  let override = { left: 0, at: 0 };
  const overridden = (): boolean => { if (override.left > 0 && clock.now() - override.at < 120_000) { override.left--; return true; } override.left = 0; return false; };
  const sweepRunOf = (): FlyoutData['sweepRun'] => {
    const s = d.auto?.sweep?.();
    const p = s?.progress ?? { running: false, checked: 0, total: 0, changed: 0, checksDone: 0 };
    const status = sweepText();
    return { ...p, drainMin: drainNow(), running: p.running || sweeping, ...(status ? { status } : {}), ...(s?.last ? { last: s.last } : {}) };
  };
  /** The kind of sign-in problem while Claude Code is not signed in. @req FR:reactor/sweep-driver/signin.kind */
  const signInOf = (checks: ReturnType<typeof failing>, ai: string | undefined): { signIn?: 'expired' | 'none'; signingIn?: boolean } => {
    const auth = checks.find((c) => c.id === 'auth');
    const aiAuth = !auth && !!ai && (SIGNIN_ERROR.test(ai) || /sign in to claude/i.test(ai));
    if (!auth && !aiAuth) return {};
    const kind = auth?.signIn ?? (EXPIRED_ERROR.test(ai ?? '') || d.verifier?.everProven?.() ? 'expired' : 'none');
    return { signIn: kind, ...(d.signingIn?.() ? { signingIn: true } : {}) };
  };
  /** The setup problem that holds AI actions: `full` holds all of them, `partial` only a place (cloud), and local runs go on. Sign-in has `signIn`. @req FR:reactor/sweep-driver/view.block */
  const blockOf = (checks: ReturnType<typeof failing>, ai: string | undefined): DriverView['block'] => {
    const setup = checks.filter((c) => c.id !== 'auth');
    if (setup.length) return { kind: 'setup', level: 'full', check: setup[0]!.id, label: FIX[setup[0]!.id] ?? 'Fix the setup', fix: setup.map((c) => c.reason).join(' ') };
    if (ai && !signInOf(checks, ai).signIn) return { kind: 'setup', level: 'full', check: 'ai', label: 'Fix the AI test', fix: ai };
    const optional = (d.check?.()?.checks ?? []).filter((c) => !c.ok && c.optional && c.id !== 'auth');
    return optional.length ? { kind: 'setup', level: 'partial', check: optional[0]!.id, label: FIX[optional[0]!.id] ?? 'Fix the setup', fix: optional.map((c) => c.reason).join(' ') } : undefined;
  };
  /** The AI actions that wait while Auto-sweep is off and Claude Code is not signed in. @req FR:reactor/sweep-driver/view.aiqueued */
  const aiQueuedN = (): number => d.dispatcher.list().filter((r) => r.status === 'queued').length;
  const idleOf = (): { idle: Idle } | Record<string, never> => {
    if (!isOn(d.values()) || paused || d.registry.active().length) return {};
    const queued = d.dispatcher.list().filter((r) => r.status === 'queued').length + autoItems().length;
    const when = (ms: number) => new Date(ms).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    const nextAt = d.auto?.nextAt?.();
    const park = d.auto?.parked?.().map((p) => Date.parse(p.retryAt)).filter((t) => Number.isFinite(t) && t > clock.now()).sort((a, b) => a - b)[0];
    const check = nextAt !== undefined ? { nextCheckAt: new Date(Math.max(nextAt, clock.now())).toISOString() } : {};
    const sweep = park !== undefined ? { nextSweepAt: new Date(park).toISOString() } : {};
    if (queued) return { idle: { why: 'queued', queued, text: `${queued} ${queued === 1 ? 'action is' : 'actions are'} queued and none runs yet.${nextAt !== undefined ? ` Next check ${when(Math.max(nextAt, clock.now()))}.` : ''}`, ...check, ...sweep } };
    return { idle: { why: 'nothing', queued: 0, text: `Nothing to sweep.${nextAt !== undefined ? ` Next check ${when(Math.max(nextAt, clock.now()))}.` : ''}${park !== undefined ? ` A parked PR may run again ${when(park)}.` : ''}`, ...check, ...sweep } };
  };
  /** The four capacity boxes, each with a value for every scope. @req FR:reactor/sweep-driver/monitor.scope */
  const capacityOf = (f: FlyoutData): NonNullable<DriverView['scoped']> => {
    const box = (id: CapacityBox['id'], x: { reactor: number; outside: number; limit: number }): CapacityBox => ({ id, limit: x.limit, reactor: x.reactor, outside: x.outside, system: Math.round((x.reactor + x.outside) * 10) / 10 });
    const mm = d.machine?.() ?? { cores: Math.max(1, cpus().length), memMB: totalmem() / 1048576 };
    return { scopes: CAPACITY_SCOPES, default: 'hybrid', totals: { cores: mm.cores, memMB: Math.round(mm.memMB) }, boxes: [box('sessions', f.sessions), box('servers', f.servers), box('cpu', f.cpu), box('mem', f.mem)] };
  };
  const enabled = () => isOn(d.values());
  const blocked = () => d.blocked?.();
  // A failed required check holds runs, so none starts only to fail. @req FR:reactor/sweep-driver/switch.state.check
  const failing = () => failedChecks(d.check?.());
  // A failed AI check holds runs until a later check passes. @req FR:reactor/sweep-driver/verify.auto
  const unproved = (): string | undefined => { const p = d.verifier?.proof(); return p && !p.ok ? p.reason ?? 'The AI test failed.' : undefined; };
  // A cause holds runs until its next try. @req FR:reactor/sweep-driver/breaker.recheck
  const holding = () => !!sys && clock.now() < sys.until;
  const state = (): DriverState => (!enabled() ? 'off' : paused ? 'paused' : stopped || blocked() || failing().length || unproved() || holding() || d.governor.held() ? 'waiting' : 'running');
  const keyOf = (key: string, kind: RunKind) => `${key.toLowerCase()}|${kind}`;
  const busy = (key: string) => [...inflight.values()].some((e) => e.key.toLowerCase() === key.toLowerCase());

  const autoItems = (): Work[] => d.auto?.pending() ?? [];
  const isAuto = (id: string) => id.startsWith('auto:');
  /** The pending work: status updates first, then the rest oldest first, of any kind. @req FR:reactor/sweep-driver/run.order.tier */
  const pending = (): Work[] => {
    const requests = d.dispatcher.list();
    tidy([...requests.filter((r) => r.status === 'queued' || r.status === 'claimed').map((r) => r.id), ...autoItems().map((w) => w.id), ...(d.steps?.wanting() ?? []).map((k) => `steps:${k}`)]);
    // A request may name its own place. @req FR:reactor/sweep-driver/cloud.local
    const out: Work[] = requests.filter((r) => r.status === 'queued').map((r) => ({ id: r.id, key: r.key, kind: r.kind, repoClass: r.repoClass, ...(r.command ? { command: r.command } : {}), ...(r.runIn ? { runIn: r.runIn } : {}), ...(r.lean ? { lean: true } : {}), ...(r.asked ? { asked: r.asked } : {}), ...decisionWork(r.key, r.kind), at: r.at }));
    const comments = d.comments.list();
    // A comment a rerun carries is never offered twice. @req FR:reactor/sweep-driver/prep.resolve.rerun
    const carried = new Set([...reruns.values()].map((w) => baseId(w.id)));
    for (const c of comments) { const id = `comment:${c.key}:${c.at}`; if (!halted.has(id) && !carried.has(id)) out.push({ id, key: c.key, kind: 'comment', repoClass: 'other', comment: c.text, at: c.at, ...(localIds.has(id) ? { runIn: 'local' as const } : {}) }); }
    // A status update runs with no agent, whatever Auto-sweep says, and is never tried again: its cooldown brings it back. @req FR:reactor/sweep-driver/status.run
    for (const w of d.status?.pending() ?? []) if (w.kind === 'update-status' && w.id === `status:${w.key}`) out.push(w);
    // The test steps of a live test come from an AI session on the PR, with the capacity rules of any session. @req FR:reactor/sweep-driver/live.steps.derive
    for (const key of d.steps?.wanting() ?? []) out.push({ id: `steps:${key}`, key, kind: 'assist', repoClass: 'other', steps: true, at: new Date(0).toISOString() });
    // A request that used its tries stays out, and one that failed lately waits. @req FR:reactor/sweep-driver/run.retry.giveup
    // A pause holds the retries, which run on their own, and leaves a first try the owner asked for. @req FR:reactor/sweep-driver/switch.state.pause
    const ok = (w: Work) => (tries.get(w.id) ?? 0) < limit() && !(paused && (tries.get(w.id) ?? 0) > 0) && !(failedAt.has(w.id) && clock.now() - failedAt.get(w.id)! < BACKOFF_MS);
    // A PR with another person is not the owner's turn: Reactor queues nothing for it. @req FR:reactor/sweep-driver/release
    const away = awayKeys();
    const ready = out.filter(ok);
    // The backlog starts whenever the driver is not paused, with Auto-sweep on or off; an owner action goes first. @req FR:reactor/sweep-driver/auto.drain
    // A PR with a draft review of the owner gets no worklist item to run. @req FR:reactor/sweep-driver/auto.draft
    const drafted = new Set((d.board?.()?.rows ?? []).filter((r) => r.detail?.draftReview).map((r) => `${r.repo}#${r.number}`.toLowerCase()));
    if (!paused) ready.push(...autoItems().filter((w) => ok(w) && !drafted.has(w.key.toLowerCase())));
    if (!paused) for (const w of reruns.values()) ready.push(w);
    if (!paused) for (const r of resolves.values()) if (!r.notBefore || clock.now() >= r.notBefore) ready.push({ id: `resolve:${r.key}`, key: r.key, kind: 'assist', repoClass: r.repoClass, resolve: r.files, at: r.at, level: (resolveRuns.get(r.key.toLowerCase()) ?? 0) + 1, ...(r.answer ? { answer: r.answer } : {}), ...(r.orig ? { folderKind: r.orig.kind } : {}) });
    // The owner's comment on a PR with an open question of the AI is the answer: the AI goes on with it. @req FR:reactor/sweep-driver/decision.rebase.ask
    for (const w of out) if (w.kind === 'comment' && d.decisions?.open(w.key)?.kind === 'ai-question') { w.resolve = d.decisions.open(w.key)!.files ?? []; w.decision = true; w.answer = w.comment; }
    // While a resolve run waits or runs for a PR, or its rebase decision is open, no other work of the PR is offered. @req FR:reactor/sweep-driver/prep.resolve.first
    const held = heldKeys();
    // Work cancelled with nothing run waits before it starts again. @req FR:reactor/sweep-driver/run.retry.cancel
    const free = ready.filter((w) => {
      if (away.has(w.key.toLowerCase())) return false;
      if (repeatHeld(w)) return false;
      if (!/^(resolve|rerun):/.test(w.id) && !w.decision && held.has(w.key.toLowerCase())) return false;
      const c = cancelledAt.get(w.id);
      if (c && clock.now() < c.until) { if (!c.logged) { c.logged = true; log('driver.loop', { key: w.key, request: w.id, times: c.n, waitMs: c.until - clock.now() }); } return false; }
      return true;
    });
    // A request the owner made goes before the worklist, then the oldest; a resolve run and its rerun go first. @req FR:reactor/sweep-driver/quick.cap
    // A suggested task starts after the work of an open PR that waits. @req FR:reactor/followups/start.cap.order
    return [...inOrder(free), ...(d.followups?.pending() ?? [])];
  };

  /**
   * Keeps the marks and the counts true to what is pending. A comment that used its tries stays stopped until the owner edits it,
   * and a mark or a count of a request or a comment that is gone is dropped.
   * @req FR:reactor/sweep-driver/run.retry.prune
   * @req FR:reactor/sweep-driver/run.retry.giveup.comment
   */
  // A branch that did not rebase has an AI session resolve it; the files wait here until it starts. @req FR:reactor/sweep-driver/prep.resolve
  const resolves = new Map<string, { key: string; files: string[]; repoClass: Work['repoClass']; at: string; orig?: Work; notBefore?: number; answer?: string }>();
  /** A PR the AI gave up on: no other work of it starts until this time. @req FR:reactor/sweep-driver/decision.rebase.fail */
  const gaveUp = new Map<string, number>();
  // The original action runs again once its resolve run succeeded. @req FR:reactor/sweep-driver/prep.resolve.rerun
  const reruns = new Map<string, Work>();
  /** The id of a run again: one `rerun:` prefix, never more, so a loop cannot grow the id. @req FR:reactor/sweep-driver/prep.resolve.limit */
  const rerunOf = (id: string): string => `rerun:${id.replace(/^(rerun:)+/, '')}`;
  /** The resolve runs that began for a PR since its last good run; two is the most. @req FR:reactor/sweep-driver/prep.resolve.limit */
  const resolveRuns = new Map<string, number>();
  const resolveOrigin = new Map<string, Work>();
  /** The work id without the `rerun:` prefix. */
  const baseId = (id: string): string => id.replace(/^(rerun:)+/, '');
  /** A resolve run and its rerun go before other work. */
  const isResolve = (w: Work): boolean => /^(resolve|rerun):/.test(w.id);
  const byAge = (a: Work, b: Work): number => a.at.localeCompare(b.at);
  /** The highest use of CPU or memory against its limit, 0 to 1 and over. */
  const pressure = (): number => d.governor.capacity(usage()).meters.filter((m) => m.kind === 'cpu' || m.kind === 'mem').reduce((a, m) => Math.max(a, m.limit > 0 ? m.used / m.limit : 1), 0);
  /** Minutes to clear the queue at the pace of recent runs. @req FR:reactor/sweep-driver/pace.drain */
  const drainNow = (): number => {
    const list = pending();
    const n = Number(d.values()['queue.agent.quickSlots']);
    const base = Number.isInteger(n) && n >= 1 && n <= 12 ? n : QUICK_DEFAULT;
    const runs = d.registry.list();
    return drainOf({ checks: list.filter((w) => w.kind === 'update-status').length, ai: list.filter((w) => w.kind !== 'update-status').length, checkSlots: base, aiSlots: d.governor.capacity(usage()).meters.find((m) => m.kind === 'sessions')?.limit ?? 1, checkPace: paceOf(runs, 'check'), aiPace: paceOf(runs, 'ai') });
  };
  /** The plan of the places for actions with no AI, with the reason. @req FR:reactor/sweep-driver/quick.cap.view */
  const quickPlanNow = (): QuickPlan => {
    const m = d.governor.capacity(usage()).meters;
    const ratio = (k: string) => { const x = m.find((q) => q.kind === k); return x && x.limit > 0 ? x.used / x.limit : 0; };
    const left = d.rateRemaining?.();
    return quickPlanOf({ ...(d.values()['queue.agent.quickSlots'] ? { setting: d.values()['queue.agent.quickSlots'] } : {}), auto: !/^(false|off|no|0)$/i.test((d.values()['queue.agent.quickSlotsAuto'] ?? '').trim()), cpu: ratio('cpu'), mem: ratio('mem'), nearRatio: Number(d.values()['queue.driver.nearPercent'] ?? 85) / 100 || 0.85, drainMin: drainNow(), periodMin: autoMs(d.values()) / 60_000, rateLow: !!d.rateLow?.(), ...(left !== undefined ? { quotaRemaining: left } : {}) });
  };
  /** The places for actions with no AI now: the setting or 6, up to 12 while the queue outlasts the sweep period, less under CPU or memory pressure. @req FR:reactor/sweep-driver/quick.cap */
  const quickSlots = (): number => quickPlanNow().effective;
  /** Updates of Auto-sweep started since the last review: with `UPDATE_REVIEW_RATIO` of them, a review is next. @req FR:reactor/sweep-driver/run.order.balance */
  let updatesSinceReview = 0;
  /**
   * The processing order: status checks, then resolve runs and their reruns, then what the owner asked for, then the worklist of Auto-sweep in two lanes, updates and reviews, each oldest first (updates by tier), mixed by the ratio of updates to reviews.
   * @req FR:reactor/sweep-driver/run.order.tier
   * @req FR:reactor/sweep-driver/run.order.balance
   */
  const inOrder = (free: Work[]): Work[] => {
    const rows = new Map((d.board?.()?.rows ?? []).map((r) => [`${r.repo}#${r.number}`.toLowerCase(), r]));
    const tier = (w: Work): number => {
      const r = rows.get(w.key.toLowerCase());
      if (!r) return UPDATE_TIERS;
      const autopilot = r.group === 'sweep';
      return autopilot && approvedClean(r) ? 2 : !autopilot && r.detail?.approved ? 3 : autopilot ? 4 : 5;
    };
    // What the owner cares about first: work that waited too long, pinned PRs, then release blockers and priorities; age breaks a tie. @req FR:reactor/sweep-driver/run.order.urgency
    const pins = new Set((d.pinned?.() ?? []).map((k) => k.toLowerCase()));
    const urgency = (w: Work): number => {
      if (clock.now() - Date.parse(w.at) > STARVE_MS) return 0;
      if (pins.has(w.key.toLowerCase())) return 1;
      const fl = rows.get(w.key.toLowerCase())?.detail?.flags ?? [];
      return fl.includes('blocker') || fl.includes('priority') ? 2 : 3;
    };
    const byUrgency = (a: Work, b: Work): number => urgency(a) - urgency(b) || byAge(a, b);
    const checks = free.filter((w) => w.kind === 'update-status').sort(byUrgency);
    const resolves = free.filter((w) => w.kind !== 'update-status' && isResolve(w)).sort(byAge);
    const rest = free.filter((w) => w.kind !== 'update-status' && !isResolve(w));
    const asked = rest.filter((w) => !isAuto(w.id)).sort(byAge);
    // A PR with a run now takes no slot: it goes last, so the cycle counts only work that can start.
    const auto = rest.filter((w) => isAuto(w.id) && !busy(w.key));
    const reviews = auto.filter((w) => w.kind === 'review').sort(byUrgency);
    const updates = auto.filter((w) => w.kind !== 'review').sort((a, b) => urgency(a) - urgency(b) || tier(a) - tier(b) || byAge(a, b));
    const idle = rest.filter((w) => isAuto(w.id) && busy(w.key)).sort(byAge);
    // Both lanes get slots: a review is next after UPDATE_REVIEW_RATIO updates, and a lane with no work gives every slot to the other.
    const mixed: Work[] = [];
    let s = updatesSinceReview;
    while (updates.length || reviews.length) {
      if (reviews.length && (s >= UPDATE_REVIEW_RATIO || !updates.length)) { mixed.push(reviews.shift()!); s = 0; } else { mixed.push(updates.shift()!); s++; }
    }
    return [...checks, ...resolves, ...asked, ...mixed, ...idle];
  };
  /** Work cancelled with nothing run: when it may start again, how often in a row, and whether the loop was logged. @req FR:reactor/sweep-driver/run.retry.cancel */
  const CANCEL_WAIT_MS = 60_000;
  /**
   * The PRs that hold all work but their resolve run: a resolve run waits or runs, or a rebase decision is open.
   * The original action of a resolve that nothing waits on any more is dropped.
   * @req FR:reactor/sweep-driver/prep.resolve.first
   * @req FR:reactor/sweep-driver/prep.resolve.held
   */
  const heldKeys = (): Set<string> => {
    const decided = new Set((d.decisions?.list() ?? []).filter((x) => x.kind === 'ai-question').map((x) => x.key.toLowerCase()));
    for (const [k, until] of [...gaveUp]) { if (clock.now() >= until) { gaveUp.delete(k); resolveRuns.delete(k); } else decided.add(k); }
    for (const k of [...resolveOrigin.keys()]) if (!resolves.has(k) && !decided.has(k) && ![...inflight.values()].some((e) => e.key.toLowerCase() === k)) resolveOrigin.delete(k);
    return new Set([...resolves.keys(), ...resolveOrigin.keys(), ...decided]);
  };
  /**
   * The owner's Assist on a PR with an open decision is the ack: it runs the fix of that decision.
   * @req FR:reactor/sweep-driver/decision.fix
   */
  const decisionWork = (key: string, kind: string): Partial<Work> => {
    const dec = kind === 'assist' ? d.decisions?.open(key) : undefined;
    if (!dec) return {};
    switch (dec.kind) {
      case 'wrong-catalyst': return { fixCatalyst: true, decision: true };
      case 'no-live-test': return { ack: true };
      case 'old-catalyst': case 'catalyst-build': return { fixCatalyst: true, decision: true, ...(dec.task ? { task: dec.task } : {}) };
      case 'ai-question': return { resolve: dec.files ?? [], decision: true };
      case 'stray-comment': return { decision: true, ...(dec.task ? { task: dec.task } : {}) };
      case 'cloud-stopped': return { decision: true, runIn: 'local', ...(dec.work ? { kind: dec.work.kind, repoClass: dec.work.repoClass, ...(dec.work.command ? { command: dec.work.command } : {}) } : {}) };
      default: return {};
    }
  };
  const tidy = (open: string[]) => {
    const comments = new Set(d.comments.list().map((c) => `comment:${c.key}:${c.at}`));
    const live = new Set([...open, ...comments]);
    let changed = false;
    for (const id of halted) if (!comments.has(id)) { halted.delete(id); changed = true; }
    // A comment sent to this Mac that is gone leaves the set. @req FR:reactor/sweep-driver/memory.caps
    for (const id of localIds) if (!comments.has(id)) localIds.delete(id);
    for (const [id, n] of tries) {
      if (!live.has(id)) { tries.delete(id); failedAt.delete(id); changed = true; }
      else if (comments.has(id) && n >= limit()) { halted.add(id); tries.delete(id); failedAt.delete(id); changed = true; }
    }
    if (changed) save();
  };


  const end = (w: Work, e: Entry, status: Exclude<RunStatus, 'starting' | 'running'>, error?: string, exitCode?: number, noRetry?: boolean, more: { setup?: SetupNeed; offerLocal?: boolean; wipHeld?: boolean; refused?: boolean } = {}) => {
    // A PR that has someone else's WIP label holds the work: no try, back to pending, and a wait that doubles. @req FR:reactor/sweep-driver/wip.held
    if (more.wipHeld) {
      const label = d.wip?.label() ?? 'WIP';
      const n = (cancelledAt.get(w.id)?.n ?? 0) + 1;
      if (!parkable(w)) cancelledAt.set(w.id, { until: clock.now() + Math.min(CANCEL_WAIT_MS * 2 ** (n - 1), 30 * 60_000), n, logged: false });
      d.registry.finish(e.runId, 'cancelled', { error: `${prLabel(w.key, d.values()['queue.names'])} has the ${label} label, so no run started. It tries again later.` });
      if (e.why !== 'shutdown' && !isAuto(w.id) && !w.id.startsWith('comment:') && !w.id.startsWith('status:')) d.dispatcher.release(w.id);
      log('driver.wip', { key: w.key, request: w.id, run: e.runId, what: 'held by the WIP label' });
      // The same hold twice parks the work with its cause, until the label goes. @req FR:reactor/sweep-driver/park.repeat
      repeatSeen(w, e.runId, 'failed', `${prLabel(w.key, d.values()['queue.names'])} has the ${label} label, and Reactor did not add it. Remove the label and Reactor starts the work.`, undefined, true);
      return;
    }
    // A place that needs setup holds the work: no try, no breaker, back to pending; the next look raises the prompt. @req FR:reactor/sweep-driver/cloud.hold.start @req FR:reactor/sweep-driver/cloud.hold.breaker
    if (more.setup && status === 'failed') {
      d.registry.finish(e.runId, 'cancelled', { error: clip(promptText(repoLabel(more.setup.repo, d.values()['queue.names']), more.setup.missing))! });
      if (e.why !== 'shutdown' && !isAuto(w.id) && !w.id.startsWith('comment:') && !w.id.startsWith('status:')) d.dispatcher.release(w.id);
      log('driver.setup', { key: w.key, request: w.id, run: e.runId, missing: more.setup.missing });
      return;
    }
    // A systemic cause holds every run and is no fault of this action: no try, back to pending, and one run tries again later. @req FR:reactor/sweep-driver/breaker.fatal
    const fatal = (status === 'failed' || status === 'timeout') && e.why !== 'shutdown' ? fatalReason(error) : undefined;
    if (fatal) {
      d.verifier?.broke(fatal);
      const first = !sys;
      sys = { reason: fatal, ...(fatalCode(error) ? { code: fatalCode(error)! } : {}), ...(clip(error) ? { error: clip(error)! } : {}), at: sys?.at ?? new Date(clock.now()).toISOString(), until: clock.now() + RECHECK_MS };
      d.registry.finish(e.runId, 'failed', { ...(clip(error) ? { error: clip(error)! } : {}), ...(exitCode !== undefined ? { exitCode } : {}) });
      if (!w.id.startsWith('status:') && !isAuto(w.id) && !w.id.startsWith('comment:')) d.dispatcher.release(w.id);
      log(first ? 'driver.hold' : 'driver.failure', { key: w.key, request: w.id, run: e.runId, reason: fatal, ...(clip(error) ? { error: clip(error) } : {}) });
      clock.after(() => { emit(); void api.tick(); }, RECHECK_MS);
      emit();
      return;
    }
    // A run with no systemic cause lifts the hold. @req FR:reactor/sweep-driver/breaker.recheck
    if (sys && (status === 'done' || status === 'failed' || status === 'timeout')) { log('driver.unhold', { reason: sys.reason }); sys = undefined; emit(); }
    // The steps run has no request: it tries again up to the limit, then says why it has no steps. @req FR:reactor/sweep-driver/live.steps.derive
    if (w.steps) {
      const failed = status === 'failed' || status === 'timeout';
      const n = failed ? (tries.get(w.id) ?? 0) + 1 : 0;
      if (failed && n < limit() && !noRetry) { tries.set(w.id, n); failedAt.set(w.id, clock.now()); }
      else { tries.delete(w.id); failedAt.delete(w.id); if (failed) d.steps?.put(w.key, { error: clip(error) ?? 'The AI session did not finish.' }); }
      d.registry.finish(e.runId, status, { ...(clip(error) ? { error: clip(error)! } : {}), ...(exitCode !== undefined ? { exitCode } : {}) });
      log(status === 'done' ? 'driver.stop' : 'driver.failure', { key: w.key, request: w.id, run: e.runId, status, ...(clip(error) ? { error: clip(error) } : {}) });
      return;
    }
    repeatSeen(w, e.runId, status, error, e.why);
    // A status update has no request, no retry, and no part in the breaker. @req FR:reactor/sweep-driver/status.cooldown
    if (w.id.startsWith('status:')) {
      d.registry.finish(e.runId, status, { ...(clip(error) ? { error: clip(error)! } : {}), ...(exitCode !== undefined ? { exitCode } : {}) });
      log(status === 'done' ? 'driver.stop' : 'driver.failure', { key: w.key, request: w.id, run: e.runId, status, ...(clip(error) ? { error: clip(error) } : {}) });
      return;
    }
    // A suggested task session has no request and no retry: it ends done or Failed, and the owner may try again. @req FR:reactor/followups/start.fail
    if (w.followup) {
      d.registry.finish(e.runId, status, { ...(clip(error) ? { error: clip(error)! } : {}), ...(exitCode !== undefined ? { exitCode } : {}) });
      d.followups?.ended(w.followup, { status, ...(error ? { error } : {}) });
      if (status === 'done') d.verifier?.ran();
      log(status === 'done' ? 'driver.stop' : 'driver.failure', { key: w.key, request: w.id, run: e.runId, status, ...(clip(error) ? { error: clip(error) } : {}) });
      return;
    }
    const cid = baseId(w.id);
    const comment = cid.startsWith('comment:');
    const failed = status === 'failed' || status === 'timeout';
    // Only a try that ran counts; a stop by the owner or by shutdown does not. @req FR:reactor/sweep-driver/run.retry.count
    const n = failed ? (tries.get(w.id) ?? 0) + 1 : (tries.get(w.id) ?? 0);
    // A cloud run with no result is not tried again: a retry starts a second session. @req FR:reactor/sweep-driver/cloud.track.timeout
  const gaveUp = failed && (n >= limit() || !!noRetry);
    if (failed) { tries.set(w.id, n); failedAt.set(w.id, clock.now()); } else if (status === 'done' || status === 'cancelled') { tries.delete(w.id); failedAt.delete(w.id); }
    if (gaveUp) { tries.delete(w.id); failedAt.delete(w.id); if (comment) halted.add(cid); }
    if (comment && status === 'cancelled' && e.why === 'cancel') halted.add(cid);
    // Work cancelled with nothing run waits 60 s, then twice as long each time in a row, so it never spins. @req FR:reactor/sweep-driver/run.retry.cancel
    if (status === 'cancelled' && e.why !== 'shutdown' && e.why !== 'cancel') { const n = (cancelledAt.get(w.id)?.n ?? 0) + 1; cancelledAt.set(w.id, { until: clock.now() + Math.min(CANCEL_WAIT_MS * 2 ** (n - 1), 30 * 60_000), n, logged: false }); }
    else if (status === 'done') cancelledAt.delete(w.id);
    save();
    const final = gaveUp ? 'gaveup' : status;
    d.registry.finish(e.runId, final, { ...(clip(error) ? { error: clip(error)! } : {}), ...(failed ? { attempt: n } : {}), ...(exitCode !== undefined ? { exitCode } : {}) });
    if (e.why !== 'shutdown') {
      // A request with tries left goes back to queued, and a saved comment stays. @req FR:reactor/sweep-driver/run.retry
      // A worklist item has no request: it stays for a retry, and leaves the worklist once it ends for good. @req FR:reactor/sweep-driver/auto.retries
      if (isAuto(w.id)) { if (!(failed && !gaveUp)) d.auto?.ended(w.key, gaveUp ? 'gaveup' : status === 'done' ? 'done' : 'cancelled', clip(error)); }
      else if (!comment) { if (failed && !gaveUp) d.dispatcher.release(w.id); else d.dispatcher.finish(w.id, status === 'done' ? 'done' : status === 'cancelled' ? 'cancelled' : 'failed'); }
      else if (status === 'done') { const c = d.comments.list().find((x) => x.key === w.key && `comment:${x.key}:${x.at}` === cid); if (c) { d.comments.consume(c); d.acked?.(w.key, 'Your comment was handled.'); } }
    }
    // A failed action parks and holds no other PR; only the owner pauses. @req FR:reactor/sweep-driver/breaker @req FR:reactor/sweep-driver/park
    // A run that ended well proves AI actions work. @req FR:reactor/sweep-driver/verify.proof.drop
    if (status === 'done') d.verifier?.ran();
    // A run that ended done handled the PR: it comes back only once the PR changes. @req FR:reactor/sweep-driver/auto.handled.any
    if (status === 'done' && w.kind !== 'update-status' && e.why !== 'shutdown') d.auto?.handled?.(w.key);
    // A cloud run the owner may run on this Mac asks in a notice in its place. @req FR:reactor/sweep-driver/cloud.local.breaker
    if (gaveUp && !more.offerLocal && !more.refused && e.why !== 'shutdown') addNote({ key: w.key, kind: 'status', level: 'error', text: `Reactor stopped trying ${prLabel(w.key, d.values()['queue.names'])} after repeated failures. Auto-sweep tries again later.`, ...(clip(error) ? { items: [clip(error)!] } : {}) });
    if (gaveUp && more.offerLocal && e.why !== 'shutdown') offer(w, e.runId, error);
    if (status === 'done') for (const [id, o] of offers) if (o.key.toLowerCase() === w.key.toLowerCase()) { offers.delete(id); runNotices.delete(`local:${id}`); }
    if (failed && !gaveUp) log('driver.retry', { key: w.key, request: w.id, run: e.runId, attempt: n, ...(clip(error) ? { error: clip(error) } : {}) });
    log(status === 'done' ? 'driver.stop' : gaveUp ? 'driver.giveup' : failed ? 'driver.failure' : 'driver.stop', { key: w.key, request: w.id, run: e.runId, status: final, ...(clip(error) ? { error: clip(error) } : {}) });
  };

  /**
   * Offers to run a cloud action on this Mac, in a notice; the owner chooses. @req FR:reactor/sweep-driver/cloud.track.blocked @req FR:reactor/sweep-driver/cloud.local
   */
  const offer = (w: Work, runId: string, error?: string) => {
    offers.set(runId, w);
    // The oldest offers go, with their notices. @req FR:reactor/sweep-driver/memory.caps
    for (const id of offers.keys()) { if (offers.size <= MAX_OFFERS) break; offers.delete(id); runNotices.delete(`local:${id}`); }
    // One notice for a PR: a newer offer replaces the older one. @req FR:reactor/sweep-driver/notice.once
    for (const [id, o] of offers) if (id !== runId && o.key.toLowerCase() === w.key.toLowerCase()) { offers.delete(id); runNotices.delete(`local:${id}`); }
    // A cloud run that stopped is a Needs decision row; Assist runs the action on this Mac. @req FR:reactor/sweep-driver/decision.cloud
    if (d.decisions && w.kind !== 'update-status') {
      const label = prLabel(w.key, d.values()['queue.names']);
      d.decisions.raise({ key: w.key, kind: 'cloud-stopped', tag: 'Run locally', ask: `Run ${label} on this Mac`, problem: `The cloud run of ${label} stopped${clip(error) ? `: ${clip(error)!.replace(/\.$/, '')}.` : ' with no result.'}`, proposal: 'Run Assist on this PR to run the action on this Mac.', work: { kind: w.kind as 'review' | 'sweep' | 'assist' | 'comment', repoClass: w.repoClass, ...(w.command ? { command: w.command } : {}) } });
      runNotices.delete(`local:${runId}`);
      emit();
      return;
    }
    // Short text; the cause and the fix go in the details. @req FR:reactor/board-page/notify.pr.short
    runNotices.set(`local:${runId}`, { id: `local:${runId}`, at: new Date(clock.now()).toISOString(), kind: 'error', text: prNotice(prLabel(w.key, d.values()['queue.names']), 'Cloud run stopped.'), details: { explain: `The cloud run of ${prLabel(w.key, d.values()['queue.names'])} stopped${clip(error) ? `: ${clip(error)!.replace(/\.$/, '')}.` : ' with no result.'} Run it on this Mac, or open the session to take over.`, ...(clip(error) ? { cause: clip(error)! } : {}), runLog: true }, fix: 'Run it locally, or open the session to take over.', action: { label: 'Run locally', path: `/api/runs/${encodeURIComponent(runId)}/local` } });
    emit();
  };

  /**
   * After a run that ended well: the report goes to the PR context and a History note; a status update gets its note.
   * @req FR:reactor/sweep-driver/context.write
   * @req FR:reactor/sweep-driver/run.followups
   * @req FR:reactor/sweep-driver/status.history
   */
  const after = (w: Work, out: Outcome) => {
    const n = w.key.slice(w.key.indexOf('#') + 1);
    // The answer of the session that derived the steps. @req FR:reactor/sweep-driver/live.steps.derive
    if (w.steps) {
      const r = parseSteps(out.report);
      d.steps?.put(w.key, r ?? { error: 'The AI session gave no steps.' });
      record({ key: w.key, kind: 'check', action: 'live', what: r?.none ? 'No live test needed' : 'Wrote the live test steps', outcome: r ? 'done' : 'failed', ...(r?.steps ? { items: r.steps } : r?.none ? { items: [r.none] } : {}) });
      return;
    }
    // The suggested task lines of the report, of a suggested task session too. @req FR:reactor/followups/report.parse @req FR:reactor/followups/start.session.nospawn
    if (d.followups && out.report) void d.followups.report(w.key, out.report, w.followup ? { followup: w.followup } : {}).catch((x: unknown) => log('driver.followups', { key: w.key, error: x instanceof Error ? x.message : String(x) }));
    if (w.kind === 'update-status') {
      netAt = undefined;
      runNotices.delete(`status:${w.key}`);
      // A passed check settles a credential decision that the same check raised. @req FR:reactor/sweep-driver/decision.credential
      if (d.decisions?.list().some((x) => x.kind === 'credential' && x.key.toLowerCase() === w.key.toLowerCase())) d.decisions.clear(w.key);
      record({ key: w.key, kind: 'check', action: 'update-status', what: out.skipped ? 'Status update skipped' : 'Status update', outcome: 'done', ...(out.skipped ? { items: [out.skipped] } : out.report ? { items: [out.report] } : {}) });
      return;
    }
    // The verdict of a review run, with the head the board showed when it ended. @req FR:reactor/sweep-driver/review.verdict.store
    if (w.kind === 'review') {
      const row = d.board?.()?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === w.key.toLowerCase());
      const v = d.verdicts?.record(w.key, out.report, row?.detail?.head);
      if (v) { log('driver.verdict', { key: w.key, verdict: v }); void d.readBoard?.().catch(() => undefined); }
    }
    if (!d.context || !out.report || !w.key.includes('#')) return;
    void d.context.save(w.key, { report: out.report, ...(out.sessionId ? { sessionId: out.sessionId } : {}) }).then(
      (c) => addNote(c.followups.length ? { key: w.key, kind: 'followups', text: `Saved ${c.followups.length} suggested tasks to the PR context.`, items: [...c.followups] } : { key: w.key, kind: 'context', text: 'Saved the run report to the PR context.' }),
      (x: unknown) => log('driver.context', { key: w.key, error: x instanceof Error ? x.message : String(x) }),
    );
  };
  /** A status update that failed: a History note and a notice. @req FR:reactor/sweep-driver/status.history */
  /** When a status update last failed for want of a network; the network notice shows while it is recent. @req FR:reactor/sweep-driver/notice.network */
  let netAt: number | undefined;
  const NET_MS = 10 * 60_000;
  const netDown = () => (netAt !== undefined && clock.now() - netAt < NET_MS) || (!!sys && holding() && sys.code === 'network');
  // The hold clears only when a run ends, and a held driver starts none, so a probe says when the network is back. @req FR:reactor/sweep-driver/notice.network.probe
  const PROBE_MS = 30_000;
  let probing = false;
  let probedAt = -Infinity;
  const probeNetwork = () => {
    if (!d.probe || probing || !(netAt !== undefined || (sys && sys.code === 'network'))) return;
    if (clock.now() - probedAt < PROBE_MS) return;
    probing = true;
    probedAt = clock.now();
    void d.probe().then((up) => {
      if (!up) return;
      // Back: drop the hold and every wait at once, and run what was parked for the network. @req FR:reactor/sweep-driver/notice.network.retry
      if (sys?.code === 'network') sys = undefined;
      netAt = undefined;
      failedAt.clear();
      for (const p of d.auto?.parked?.() ?? []) if (NETWORK_ERROR.test(p.error ?? '')) d.auto?.reset?.(p.key);
      log('driver.network.up', {});
      emit();
      api.poke();
    }, () => undefined).finally(() => { probing = false; });
  };
  const statusFailed = (w: Work, error?: string, output?: string) => {
    const id = `status:${w.key}`;
    details.delete(id);
    details.set(id, { key: w.key, ...(output ? { output } : {}) });
    // Only the newest 50 stay, so the details never grow without end.
    for (const k of details.keys()) { if (details.size <= 50) break; details.delete(k); }
    const n = w.key.slice(w.key.indexOf('#') + 1);
    // With no error text, the first error line of the output says why. @req FR:reactor/sweep-driver/status.history.plain
    error ||= errorLine(output);
    // With no network every PR fails the same way: the one network notice says it, and no PR gets a note. @req FR:reactor/sweep-driver/notice.network
    if (NETWORK_ERROR.test(`${error ?? ''} ${output ?? ''}`)) { netAt = clock.now(); runNotices.delete(id); log('driver.network', { key: w.key }); return; }
    // The notice names the PR by its friendly name, says the first error line, and opens the log for the rest. @req FR:reactor/sweep-driver/status.history.plain @req FR:reactor/sweep-driver/block.notice.names.pr
    // A registry that refuses the sign-in needs a credential only the owner has: one Needs decision row names it, never a notice. @req FR:reactor/sweep-driver/decision.credential
    const registry = /^The package registry (\S+) denied access\.$/.exec(error ?? '')?.[1];
    if (d.decisions && /^The package registry .*denied access\.$/.test(error ?? '')) {
      const label = prLabel(w.key, d.values()['queue.names']);
      d.decisions.raise({ key: w.key, kind: 'credential', tag: 'Registry access', ask: `Give Reactor access to the package registry${registry ? ` ${registry}` : ''}`, problem: `${error} Reactor tried the token of the signed-in gh for the install of ${label}, and the registry still refused it.`, proposal: `Give the signed-in gh account read access to the packages of ${repoOfKey(w.key)} (for GitHub Packages, run gh auth refresh -s read:packages). The next status update clears this row.` });
      record({ key: w.key, kind: 'check', action: 'update-status', what: 'Status update', outcome: 'failed', ...(error ? { cause: error } : {}) });
      runNotices.delete(`status:${w.key}`);
      return;
    }
    const text = prNotice(prLabel(w.key, d.values()['queue.names']), 'Status update failed.');
    runNotices.set(`status:${w.key}`, { id: `status:${w.key}`, at: new Date(clock.now()).toISOString(), kind: 'info', text, details: { explain: `The status update of ${prLabel(w.key, d.values()['queue.names'])} failed. Reactor tries again at the next status update.`, ...(error ? { cause: clip(error)! } : {}), runLog: true }, fix: 'Reactor tries again at the next status update.', action: { label: 'Open run log', open: 'details' } });
    record({ key: w.key, kind: 'check', action: 'update-status', what: `Status update`, outcome: 'failed', ...(error ? { cause: error } : {}) });
  };

  /**
   * One error notice for a repo whose folder has no Catalyst of ours; its details hold the versions.
   * @req FR:reactor/sweep-driver/status.deps.version
   */
  const buildTried = new Set<string>();
  const noCatalystNotice = (w: Work, n: NonNullable<Outcome['noCatalyst']>, error?: string) => {
    const repo = repoOfKey(w.key);
    // An old Catalyst is a fact of one PR branch, which may be behind the default branch; the notice is the PR's. @req FR:reactor/sweep-driver/status.deps.branch
    const branchOld = n.kind === 'old' && w.key.includes('#');
    const id = `catalyst:${(branchOld ? w.key : repo).toLowerCase()}`;
    const name = repoLabel(repo, d.values()['queue.names']);
    const have = /^Catalyst (\S+) in /.exec(error ?? '')?.[1];
    const text = n.kind === 'build' ? (error ?? `Catalyst could not build itself in ${repo}. Reactor did not run.`).replaceAll(repo, name) : n.need ? `${name} needs Catalyst ${n.need} or later to read ${prLabel(w.key, d.values()['queue.names'])}. Reactor did not update its status.` : branchOld ? `The branch of ${prLabel(w.key, d.values()['queue.names'])} uses Catalyst${have ? ` ${have}` : ''}, which has no pr command. Reactor did not update its status.` : n.kind === 'wrong' ? `Catalyst in ${name} is not the Catalyst package. Reactor did not run.` : n.kind === 'old' ? `Catalyst in ${name} is too old to update PRs. Reactor did not run.` : `Catalyst is not installed in ${name}. Reactor did not run.`;
    details.set(id, { key: w.key, output: n.details ?? error ?? text });
    // A build that fails is tried once more; the second failure is a Needs decision row with the cause. @req FR:reactor/sweep-driver/decision.build
    if (n.kind === 'build' && d.decisions && !buildTried.has(repo.toLowerCase())) {
      buildTried.add(repo.toLowerCase());
      reruns.set(w.key.toLowerCase(), { ...w, id: rerunOf(w.id), at: new Date(clock.now()).toISOString() });
      addNote({ key: w.key, kind: 'status', level: 'warning', text: `${text} Reactor tries once more.`, ...(n.details ? { items: [n.details] } : {}) });
      emit();
      return;
    }
    // Each of these is a Needs decision row, never a notice; the owner's Assist is the ack that runs the fix by AI. @req FR:reactor/sweep-driver/decision @req FR:reactor/sweep-driver/decision.fix
    if (d.decisions && (n.kind === 'wrong' || n.kind === 'missing' || n.kind === 'old' || n.kind === 'build')) {
      buildTried.delete(repo.toLowerCase());
      const cause = n.details ? ` ${n.details}` : '';
      const row = n.kind === 'build'
        ? { kind: 'catalyst-build' as const, tag: 'Catalyst build', ask: `Fix the Catalyst build in ${name}`, proposal: 'Reactor runs an AI session that fixes the build when you run Assist on this PR.', task: buildFixTask(`${text}${cause}`) }
        : n.kind === 'old'
          ? { kind: 'old-catalyst' as const, tag: 'Upgrade Catalyst', ask: `Upgrade Catalyst for ${branchOld ? prLabel(w.key, d.values()['queue.names']) : name}`, proposal: 'Reactor runs an AI session that upgrades Catalyst when you run Assist on this PR.', task: UPGRADE_CATALYST_TASK }
          : { kind: 'wrong-catalyst' as const, tag: 'Fix Catalyst', ask: n.kind === 'missing' ? `Add Catalyst to ${name}` : 'Replace the wrong Catalyst package', proposal: n.kind === 'missing' ? 'Reactor adds @xerilium/catalyst when you run Assist on this PR.' : 'Replace it with @xerilium/catalyst. Reactor does this when you run Assist on this PR.' };
      d.decisions.raise({ key: w.key, problem: text, ...row });
      if (!notes.some((x) => x.key === w.key && x.text === text)) addNote({ key: w.key, kind: 'status', level: 'warning', text: `${text} Needs your decision on the PR.`, ...(n.details ? { items: [n.details] } : {}) });
      runNotices.delete(id);
      emit();
      return;
    }
    runNotices.set(id, { id, at: new Date(clock.now()).toISOString(), kind: 'error', text: prNotice(branchOld ? prLabel(w.key, d.values()['queue.names']) : name, 'Catalyst is not ready. Open the run log.'), details: { explain: text, ...(n.details ? { cause: n.details } : {}), runLog: true }, action: { label: 'Open run log', open: 'details' } });
    if (!notes.some((x) => x.key === w.key && x.text === text)) addNote({ key: w.key, kind: 'status', level: 'error', text, ...(n.details ? { items: [n.details] } : {}) });
    emit();
  };

  /** A label step that failed: the run goes on, with one warning in the log and in History. @req FR:reactor/sweep-driver/wip.fail */
  const wipFailed = (key: string, what: string, x: unknown) => {
    const cause = clip(x instanceof Error ? x.message : String(x));
    // A label that Reactor added and could not remove is a fault of Reactor: one error notice, with a Remove action. @req FR:reactor/sweep-driver/wip.stale
    if (/^Removing/.test(what) && key.includes('#')) {
      const nid = `wip:${key.toLowerCase()}`;
      const label = prLabel(key, d.values()['queue.names']);
      details.set(nid, { key, output: cause ?? '' });
      runNotices.set(nid, { id: nid, at: new Date(clock.now()).toISOString(), kind: 'error', text: prNotice(label, 'Reactor could not remove its WIP label.'), details: { explain: `Reactor added the WIP label to ${label} for a run and could not take it off.${cause ? ` ${sentence(cause)}` : ''}` }, action: { label: 'Remove label', path: '/api/driver/wip/remove' } } as never);
    }
    log('driver.wip', { key, what, ...(cause ? { error: cause } : {}) });
    const pr = key.includes('#');
    addNote({ key, kind: 'action', action: 'wip', outcome: 'failed', level: 'warning', text: `${prLabel(key, d.values()['queue.names'])}: ${what} failed${cause ? `: ${cause}` : ''}`, ...(cause ? { cause } : {}), ...(pr ? { repo: key.slice(0, key.indexOf('#')), number: Number(key.slice(key.indexOf('#') + 1)) } : {}) });
  };

  /**
   * Adds the WIP label before an AI run. Answers true when the PR has the label and Reactor did not add it, so the run must not start.
   * A failed add never blocks the run.
   * @req FR:reactor/sweep-driver/wip.start
   * @req FR:reactor/sweep-driver/wip.held
   */
  const wipOn = async (w: Work, e: Entry): Promise<boolean> => {
    if (!d.wip || !w.key.includes('#')) return false;
    // A status update never adds the label, but it never runs on a PR that someone else holds with it. @req FR:reactor/sweep-driver/wip.held.status
    if (w.kind === 'update-status') { try { return (await d.wip.has?.(w.key)) === true; } catch { return false; } }
    try {
      const r = await d.wip.ensure(w.key);
      if (!r.added) return true;
      d.registry.update(e.runId, { wip: d.wip.label() });
    } catch (x) { wipFailed(w.key, `Adding the ${d.wip.label()} label`, x); }
    return false;
  };

  /**
   * Takes the WIP label off when this run added it and no other run of Reactor is live on the PR; another live run takes the label over.
   * A failed removal keeps the record, so the next start tries again.
   * @req FR:reactor/sweep-driver/wip.end
   * @req FR:reactor/sweep-driver/wip.survive
   */
  const wipOff = async (runId: string): Promise<void> => {
    const r = d.registry.get(runId);
    if (!d.wip || !r?.wip) return;
    const other = d.registry.active().find((x) => x.id !== runId && x.kind !== 'server' && x.key.toLowerCase() === r.key.toLowerCase());
    if (other) { d.registry.update(other.id, { wip: r.wip }); d.registry.update(runId, { wip: '' }); return; }
    try { await d.wip.drop(r.key); d.registry.update(runId, { wip: '' }); } catch (x) { wipFailed(r.key, `Removing the ${r.wip} label`, x); }
  };

  const execute = async (w: Work, ex: SweepExecutor, e: Entry): Promise<void> => {
    // @req FR:reactor/sweep-driver/cloud.track.timeout
    // A cloud run past its wall clock ends only its tracking. A run on this Mac has a generous safety limit: a slow run is normal, but a hung agent never holds a slot. @req FR:reactor/sweep-driver/run.timeout.flag @req FR:reactor/sweep-driver/run.timeout.local
    const wall = ex.place === 'cloud' ? (ex.timeoutMs?.() ?? timeoutMs(d.values())) : w.kind === 'update-status' ? Math.min(STATUS_LIMIT_MS, localTimeoutMs(d.values())) : localTimeoutMs(d.values());
    const stopTimer = clock.after(() => { e.why = 'timeout'; e.ac.abort(); }, wall);
    let status: Exclude<RunStatus, 'starting' | 'running'> = 'failed';
    let error: string | undefined;
    let exitCode: number | undefined;
    let noRetry: boolean | undefined;
    let refused: import('./runner').Refusal[] | undefined;
    let output: string | undefined;
    let more: { setup?: SetupNeed; offerLocal?: boolean } = {};
    let noCatalyst: Outcome['noCatalyst'];
    let detached = false;
    // A PR with a WIP label of someone else is not worked on: the work goes back to pending and waits. @req FR:reactor/sweep-driver/wip.held
    if (await wipOn(w, e)) { stopTimer(); end(w, e, 'failed', undefined, undefined, undefined, { wipHeld: true }); return; }
    try {
      let out: Outcome;
      // The time of each phase of the run, so the dominant cost is measurable. @req FR:reactor/sweep-driver/run.phases
      const phases: Record<string, number> = {};
      let phaseNow: string | undefined;
      let phaseAt = clock.now();
      const phaseEnd = () => { if (phaseNow) phases[phaseNow] = (phases[phaseNow] ?? 0) + (clock.now() - phaseAt); phaseNow = undefined; };
      const phaseMark = (name: string) => { phaseEnd(); phaseNow = name; phaseAt = clock.now(); };
      // The context of the PR goes in the prompt; a run on this Mac may resume its session. @req FR:reactor/sweep-driver/context.prompt @req FR:reactor/sweep-driver/context.resume
      let run = w;
      if (w.decision) d.decisions?.answer(w.key);
      if (d.context && w.kind !== 'update-status' && w.key.includes('#')) {
        const c = await d.context.load(w.key).catch((x: unknown) => { log('driver.context', { key: w.key, error: x instanceof Error ? x.message : String(x) }); return undefined; });
        if (c) run = { ...w, context: c, ...(c.sessionId && ex.place !== 'cloud' ? { resume: c.sessionId } : {}) };
      }
      try {
        out = await ex.run(run, { signal: e.ac.signal, runId: e.runId, phase: phaseMark, live: (l) => { e.live = l; emit(); }, session: (sid) => { d.registry.update(e.runId, { sessionId: sid }); emit(); }, spawned: (i) => { d.registry.update(e.runId, { backend: i.backend, status: 'running', ...(i.pid !== undefined ? { pid: i.pid } : {}), ...(i.url ? { url: i.url } : {}), ...(i.command ? { command: i.command } : {}), ...(i.ranWith ? { ranWith: i.ranWith } : {}), ...(i.outFile ? { outFile: i.outFile } : {}), ...(i.procStart !== undefined ? { procStart: i.procStart } : {}), ...(i.cwd ? { cwd: i.cwd } : {}), ...(i.model ? { model: i.model } : {}), ...(i.effort ? { effort: i.effort } : {}) }); } });
      } catch (x) { out = { status: 'failed', error: x instanceof Error ? x.message : String(x) }; }
      phaseEnd();
      if (Object.keys(phases).length) { d.registry.update(e.runId, { phases }); log('driver.phases', { key: w.key, run: e.runId, kind: w.kind, ms: phases }); }
      error = out.error;
      exitCode = out.exitCode;
      // A refused step is no try: the doctor looks at the cause, and nothing runs again until it fixed it. @req FR:reactor/sweep-driver/run.refused.noretry
      noRetry = out.noRetry || !!out.refused?.length;
      refused = out.refused;
      output = out.output;
      noCatalyst = out.noCatalyst;
      detached = !!out.detached;
      more = { ...(out.setup ? { setup: out.setup } : {}), ...(out.offerLocal ? { offerLocal: true } : {}), ...(out.refused?.length ? { refused: true } : {}) };
      status = e.ac.signal.aborted ? (e.why === 'timeout' ? 'timeout' : 'cancelled') : out.status;
      if (status === 'timeout' && ex.place !== 'cloud' && !error) error = `The run went past its time limit of ${Math.round(wall / 60_000)} min, so Reactor stopped it.`;
      // Nothing ran: no try, no park, and one notice for the repo. @req FR:reactor/sweep-driver/status.deps.version
      if (noCatalyst && status === 'failed') { status = 'cancelled'; noCatalystNotice(w, noCatalyst, error); }
      // A branch that did not rebase: an AI session resolves it; when that fails, one Needs decision row lists the files. @req FR:reactor/sweep-driver/prep.resolve @req FR:reactor/sweep-driver/decision.rebase
      if (out.conflicts && status === 'failed' && !w.resolve) {
        status = 'cancelled';
        const kept = d.decisions?.open(w.key)?.kind === 'ai-question' || gaveUp.has(w.key.toLowerCase());
        // A branch that still conflicts after three resolve sessions is a fault of Reactor, never a task for the owner. @req FR:reactor/sweep-driver/prep.resolve.limit
        const tried = resolveRuns.get(w.key.toLowerCase()) ?? 0;
        if (!kept && tried >= MAX_RESOLVES) resolveFailed(w, out.conflicts, `The conflicts came back after ${tried} resolve sessions.`);
        else if (!kept) resolveOrAskBot(w, out.conflicts);
      }
      if (w.resolve) {
        const label = prLabel(w.key, d.values()['queue.names']);
        if ((status as string) === 'done') {
          const orig = resolveOrigin.get(w.key.toLowerCase());
          resolveOrigin.delete(w.key.toLowerCase());
          // A resolved branch is a change of state: the rerun may start at once. @req FR:reactor/sweep-driver/run.retry.cancel
          if (orig) cancelledAt.delete(rerunOf(orig.id));
          if (orig) { const { resolve: _r, resolvePush: _p, folderKind: _f, ...rest } = orig; reruns.set(w.key.toLowerCase(), { ...rest, ...(out.kept ? { resolved: true } : {}), id: rerunOf(orig.id), at: new Date(clock.now()).toISOString() }); }
          d.decisions?.clear(w.key); record({ key: w.key, kind: 'check', action: 'rebase', what: 'Resolve the rebase conflicts', outcome: 'done' }); }
        else if (status === 'failed' && out.refused?.length) { resolveOrigin.delete(w.key.toLowerCase()); }
        else if (status === 'failed') {
          const k = w.key.toLowerCase();
          const tried = resolveRuns.get(k) ?? 1;
          // The block, else the whole text, so the owner reads the full question. @req FR:reactor/decisions/format.parse
          const qs = questionSetOf(w.key, out.report, w.id);
          const ask = qs ? questionText(out.report)!.rest : undefined;
          // A choice only the owner can make is one precise question. @req FR:reactor/sweep-driver/decision.rebase.ask
          if (ask && d.decisions) {
            d.decisions.raise({ key: w.key, kind: 'ai-question', files: w.resolve, tag: 'Decide', ...(qs ? { set: qs.set } : {}), ask: clip(qs!.set.summary)!, problem: `The AI cannot resolve the rebase of ${label} without a choice of yours. ${ask}`, proposal: 'Reply with a comment on the PR. The AI then goes on with your answer.' });
            record({ key: w.key, kind: 'check', action: 'rebase', what: 'Resolve the rebase conflicts', outcome: 'failed', cause: 'The AI asked a question.' });
          } else if (tried < MAX_RESOLVES) {
            // Another fresh session, after a wait that doubles. @req FR:reactor/sweep-driver/prep.resolve.limit
            const orig = resolveOrigin.get(k);
            resolves.set(k, { key: w.key, files: w.resolve, repoClass: w.repoClass, at: new Date(clock.now()).toISOString(), notBefore: clock.now() + RESOLVE_WAIT_MS * 2 ** (tried - 1), ...(orig ? { orig } : {}) });
          } else resolveFailed(w, w.resolve, error);
        } else if ((status as string) !== 'done' && w.decision) d.decisions?.reopen(w.key);
      }
      // A run that replaces the package settles its decision. @req FR:reactor/sweep-driver/decision.replace
      if (w.decision) { if (status === 'done') d.decisions?.clear(w.key); else d.decisions?.reopen(w.key); }
      // The run went on despite the problem. @req FR:reactor/sweep-driver/severity @req FR:reactor/sweep-driver/context.resume.lost
      if (out.warning) addNote({ key: w.key, kind: 'context', level: 'warning', text: out.warning });
      // The action ran: the count of resolve runs starts again. @req FR:reactor/sweep-driver/prep.resolve.limit
      if (status === 'done' && !w.resolve) resolveRuns.delete(w.key.toLowerCase());
      if (out.sessionId) d.registry.update(e.runId, { sessionId: out.sessionId });
      if (status === 'done') after(w, out);
    } finally { stopTimer(); }
    // A run let go at quit keeps working: the registry keeps it active, and the next host adopts it. @req FR:reactor/sweep-driver/run.survive
    if (detached && e.why === 'shutdown') { log('driver.detached', { key: w.key, request: w.id, run: e.runId }); return; }
    if (w.kind === 'update-status' && status !== 'done' && status !== 'cancelled') statusFailed(w, error, output);
    // The label goes before the run counts as handled, so its removal is no change of the PR. @req FR:reactor/sweep-driver/wip.end
    await wipOff(e.runId);
    end(w, e, status, error, exitCode, noRetry, more);
    if (refused?.length && status === 'failed') void doctorRefused(w, e.runId, refused, error);
  };

  /**
   * Tracks a run an earlier host left: it ends as any run does, with the result from its output file.
   * @req FR:reactor/sweep-driver/run.survive
   */
  const adopt = (r: Run, h: RunHandle) => {
    const w: Work = { id: r.request ?? `adopt:${r.id}`, key: r.key, kind: (r.kind === 'update-status' || r.kind === 'server' ? 'review' : r.kind) as Work['kind'], repoClass: 'catalyst', at: r.startedAt };
    const e: Entry = { runId: r.id, key: r.key, runKind: r.kind, ac: new AbortController(), ...(r.request ? { request: r.request } : {}), done: Promise.resolve() };
    e.live = { open: () => h.open?.() ?? false, send: (t) => h.send?.(t) ?? false };
    inflight.set(keyOf(r.key, r.kind), e);
    entries.set(r.id, e);
    e.ac.signal.addEventListener('abort', () => (e.why === 'shutdown' ? h.release?.() : h.cancel()), { once: true });
    // An adopted run has the same safety limit, counted from the adoption. @req FR:reactor/sweep-driver/run.timeout.local
    const wall = localTimeoutMs(d.values());
    const stopTimer = clock.after(() => { e.why = 'timeout'; e.ac.abort(); }, wall);
    log('driver.adopt', { key: r.key, run: r.id, pid: r.pid });
    e.done = h.done.then((res) => {
      if (e.why === 'shutdown') { stopTimer(); return; }
      // A refused step, or a report that asks the owner to allow one, is a fault of Reactor: no retry, and the doctor looks at it. @req FR:reactor/sweep-driver/run.survive.refused
      const complaint = res.ok && res.report ? PERMISSION_COMPLAINT.exec(res.report)?.[0] : undefined;
      const refused = res.refused?.length ? res.refused : complaint ? [{ tool: 'Bash', target: complaint.slice(0, 160) }] : undefined;
      const error = e.why === 'timeout' ? `The run went past its time limit of ${Math.round(wall / 60_000)} min, so Reactor stopped it.` : complaint ? 'The AI reported that a step was blocked by permissions, so Reactor treats the run as failed. Reactor looks at the cause.' : res.error;
      stopTimer();
      const status = e.ac.signal.aborted ? (e.why === 'timeout' ? 'timeout' : 'cancelled') : res.cancelled ? 'cancelled' : res.ok && !refused ? 'done' : 'failed';
      if (res.sessionId) d.registry.update(r.id, { sessionId: res.sessionId });
      if (status === 'done') after(w, { status: 'done', ...(res.report ? { report: res.report } : {}), ...(res.sessionId ? { sessionId: res.sessionId } : {}) });
      // The label an earlier host added for this run goes when the run ends. @req FR:reactor/sweep-driver/wip.survive
      return wipOff(r.id).then(() => { end(w, e, status, error, res.exitCode, !!refused, refused ? { refused: true } : {}); if (refused && status === 'failed') void doctorRefused(w, r.id, refused as never, error); });
    }).catch((x: unknown) => { d.registry.finish(r.id, 'failed'); log('driver.failure', { key: r.key, run: r.id, error: x instanceof Error ? x.message : String(x) }); }).finally(() => { inflight.delete(keyOf(r.key, r.kind)); entries.delete(r.id); emit(); if (!stopped) void api.tick(); });
  };

  const begin = (w: Work, ex: SweepExecutor): void => {
    const rk = runKind(w);
    if (w.id.startsWith('status:')) d.status?.started(w.key);
    else if (isAuto(w.id)) { d.auto?.started(w.key); updatesSinceReview = w.kind === 'review' ? 0 : updatesSinceReview + 1; }
    else if (w.id.startsWith('resolve:')) { resolveRuns.set(w.key.toLowerCase(), (resolveRuns.get(w.key.toLowerCase()) ?? 0) + 1); const r = resolves.get(w.key.toLowerCase()); if (r?.orig) resolveOrigin.set(w.key.toLowerCase(), r.orig); resolves.delete(w.key.toLowerCase()); }
    else if (w.id.startsWith('rerun:')) reruns.delete(w.key.toLowerCase());
    else if (w.id.startsWith('steps:') || w.id.startsWith('followup:')) { /* no request: the steps state or the suggested task store holds it */ }
    else if (!w.id.startsWith('comment:') && !d.dispatcher.claim(w.id)) return;
    const title = d.titleOf?.(w.key);
    const run = d.registry.start({ key: w.key, kind: rk, backend: ex.name, request: w.id, attempt: (tries.get(w.id) ?? 0) + 1, ...(title ? { title } : {}) });
    if (w.followup) d.followups?.started(w.followup, run.id);
    log('driver.claim', { key: w.key, request: w.id, run: run.id, kind: w.kind });
    log('driver.start', { key: w.key, request: w.id, run: run.id, executor: ex.name });
    const e: Entry = { runId: run.id, key: w.key, runKind: rk, ac: new AbortController(), request: w.id, done: Promise.resolve() };
    inflight.set(keyOf(w.key, rk), e);
    entries.set(run.id, e);
    e.done = execute(w, ex, e).catch((x: unknown) => { d.registry.finish(run.id, 'failed'); log('driver.failure', { key: w.key, request: w.id, error: x instanceof Error ? x.message : String(x) }); }).then(() => { const r = d.registry.get(run.id); return r && !isActive(r) ? wipOff(run.id) : undefined; }).finally(() => {
      inflight.delete(keyOf(w.key, rk));
      entries.delete(run.id);
      emit();
      // A freed slot may let the next item start, unless the driver stopped.
      if (!stopped) void api.tick();
    });
  };

  /** Removes what no longer applies, at each look, also while Auto-sweep is off. @req FR:reactor/sweep-driver/clean.tick */
  const tidyQueue = async () => {
    if (!d.clean) return;
    const out = await d.clean();
    if (!out.length) return;
    for (const c of out) log('driver.clean', { key: c.key, kind: c.kind, reason: c.reason });
    cleaned = [...cleaned, ...out].slice(-KEEP_CLEANED);
    save();
    emit();
  };

  /**
   * Sends each new saved comment to the live run of its PR, and consumes it. A run that takes no message leaves the comment pending.
   * @req FR:reactor/sweep-driver/live.send
   * @req FR:reactor/sweep-driver/live.send.note
   */
  const deliver = () => {
    for (const c of d.comments.list()) {
      const id = `comment:${c.key}:${c.at}`;
      if (halted.has(id)) continue;
      const e = [...inflight.values()].find((x) => x.key.toLowerCase() === c.key.toLowerCase() && x.request !== id && x.live?.open());
      if (!e?.live?.send(c.text)) continue;
      d.comments.consume(c);
      log('driver.send', { key: c.key, run: e.runId });
      addNote({ key: c.key, kind: 'context', text: `Sent a comment to the live run of ${c.key}.` });
    }
  };

  /**
   * Finds the pending work whose place needs setup, and keeps one prompt per repo for it. A prompt whose repo is ready, or whose work left, goes.
   * Answers the ids of the held work.
   * @req FR:reactor/sweep-driver/cloud.hold
   * @req FR:reactor/sweep-driver/cloud.hold.clear
   */
  const holdForSetup = (work: Work[]): Set<string> => {
    const held = new Set<string>();
    const next = new Map<string, Prompt>();
    for (const w of work) {
      const need = d.executors.find((x) => x.canRun(w))?.setup?.(w);
      if (!need) continue;
      held.add(w.id);
      const id = promptId(need.repo);
      const cur = next.get(id) ?? prompts.get(id);
      const keys = [...new Set([...(next.get(id)?.keys ?? []), w.key])];
      const collection = d.collectionOf?.(need.repo) ?? '';
      // The owner reads the friendly name of the repo. @req FR:reactor/sweep-driver/block.notice.names
      const names = d.values()['queue.names'];
      const text = promptText(repoLabel(need.repo, names), need.missing, keys.length);
      next.set(id, { id, at: cur?.at ?? new Date(clock.now()).toISOString(), kind: 'cloud-setup', repo: need.repo, collection, keys, text, missing: need.missing, choices: promptChoices(need.repo, collection, names), ...(cur?.started ? { started: true } : {}) });
    }
    const before = JSON.stringify([...prompts.values()].map((p) => [p.id, p.text, p.started]));
    const after = JSON.stringify([...next.values()].map((p) => [p.id, p.text, p.started]));
    for (const p of next.values()) if (!prompts.has(p.id)) log('driver.setup', { repo: p.repo, missing: p.missing, keys: p.keys.length });
    prompts = next;
    if (before !== after) emit();
    return held;
  };

  /**
   * A backlog that nothing runs, with no cap and no hold, for 5 minutes: log the queue and keep draining; tell the owner after 15.
   * @req FR:reactor/sweep-driver/auto.drain.stall
   */
  let backlogNow = 0;
  let stallSince: number | undefined;
  let stallLoggedAt = 0;
  let stallNoticed = false;
  /** The watchdog acts when queued work waits this long with free slots; a second try after the same time is a failure notice. @req FR:reactor/sweep-driver/auto.drain.stall */
  const STALL_LOG_MS = 3 * 60_000;
  let stallRecovered = false;
  const watchStall = () => {
    const backlog = stopped || draining || paused ? 0 : backlogNow;
    const stuck = backlog > 0 && !d.registry.active().length && !lastWhy.size && !blocked() && !failing().length && !holding() && !d.governor.held() && !unproved();
    if (!stuck) { stallSince = undefined; stallNoticed = false; stallRecovered = false; return; }
    stallSince ??= clock.now();
    const for_ = clock.now() - stallSince;
    // At 3 minutes: log why each item waits, clear the cooldown and the park of each, and let the next tick claim them again.
    if (!stallRecovered && for_ >= STALL_LOG_MS) {
      stallRecovered = true;
      stallLoggedAt = clock.now();
      const q = queueNow();
      const blocked = q.items.filter((i) => i.state !== 'running');
      log('driver.stall', { backlog, minutes: Math.floor(for_ / 60_000), counts: q.counts, totals: q.totals, items: blocked.slice(0, 20).map((i) => ({ key: i.key, kind: i.kind, why: i.why })) });
      for (const i of blocked) {
        const k = i.key.toLowerCase();
        for (const id of [...cancelledAt.keys()]) if (id.toLowerCase().includes(k)) cancelledAt.delete(id);
        for (const id of [...failedAt.keys()]) if (id.toLowerCase().includes(k)) failedAt.delete(id);
        gaveUp.delete(k);
        d.auto?.reset?.(i.key);
      }
      api.poke();
      return;
    }
    // Still stuck 3 minutes after the recovery: a fault of Reactor, with the queue in the log.
    if (stallRecovered && !stallNoticed && for_ >= 2 * STALL_LOG_MS) {
      stallNoticed = true;
      const q = queueNow();
      log('driver.stall', { backlog, minutes: Math.floor(for_ / 60_000), recovered: true, counts: q.counts, totals: q.totals, items: q.items.slice(0, 20) });
      addNote({ key: 'driver-stall', kind: 'status', level: 'error', text: `No run started in ${Math.floor(for_ / 60_000)} min, and Reactor found no cause. Restart Reactor. If it happens again, send feedback with the log.` });
    }
  };
  /** Says once why queued work does not start, so a silent wait leaves a trace in the log. @req FR:reactor/sweep-driver/run.wait.log */
  let lastWait = '';
  /** One reason for each class of held item: the cause of the hold, a setup choice, a run on the PR, a retry wait, a parked PR. @req FR:reactor/sweep-driver/run.wait.log */
  const waitClasses = (all: Work[], held: Set<string>, why: Map<string, string>): string => {
    if (!all.length) return '';
    const by = new Map<string, number>();
    const add = (k: string) => by.set(k, (by.get(k) ?? 0) + 1);
    for (const x of all) {
      if (held.has(x.id)) {
        let k = why.get(x.id) ?? 'waiting for a setup choice';
        // A load hold names the share of Reactor and of the rest. @req FR:reactor/sweep-driver/run.wait.log
        if (/^(CPU|Memory)/.test(k)) { const f = flyoutData(); const m = /^CPU/.test(k) ? f.cpu : f.mem; k = `${k.replace(/\.$/, '')} (Reactor ${m.reactor}%, other ${m.outside}%)`; }
        add(k);
      } else if (busy(x.key)) add('a run on the PR');
    }
    const retrying = [...failedAt.keys()].filter((id) => clock.now() - failedAt.get(id)! < BACKOFF_MS).length;
    if (retrying) by.set('waiting after a failed try', retrying);
    const parked = d.auto?.parked?.().length ?? 0;
    if (parked) by.set('parked until the PR changes', parked);
    return [...by].map(([k, n]) => `${n} ${n === 1 ? 'item' : 'items'}: ${k}`).join('; ');
  };
  /** The holds of the last look, by work id: the cause a governor or a gate gave. */
  let lastWhy = new Map<string, string>();
  const draftNoted = new Set<string>();
  const kindOfRow = (r: { group?: string }) => !!r.group && (r.group in AUTO_ACTION || r.group === 'changes');
  /**
   * The queue now: counts, each running item, each waiting item with its cause, and the PRs of Sweep in progress.
   * @req FR:reactor/sweep-driver/snapshot.counts
   * @req FR:reactor/sweep-driver/snapshot.why
   */
  /**
   * A run that was refused a step: no retry. The doctor finds the cause; a known fix applies to the next runs, and the work comes back as normal pending work once the fix is recorded.
   * @req FR:reactor/sweep-driver/doctor.refused
   */
  const doctorRefused = async (w: Work, runId: string, refused: import('./runner').Refusal[], error?: string) => {
    const k = w.key.toLowerCase();
    const f = { key: w.key, kind: 'refused' as const, refused, ...(error ? { error } : {}), runId };
    const res = await (d.doctor?.diagnose(f) ?? Promise.resolve(undefined)).catch((x: unknown) => { log('driver.failure', { error: x instanceof Error ? x.message : String(x) }); return undefined; });
    if (res?.action === 'fixed') {
      // The work returns to its group: a resolve session again, a worklist item free of its park, a saved comment unhalted.
      if (w.resolve) resolves.set(k, { key: w.key, files: w.resolve, repoClass: w.repoClass, at: new Date(clock.now()).toISOString() });
      else if (isAuto(w.id)) d.auto?.reset?.(w.key);
      else if (baseId(w.id).startsWith('comment:')) halted.delete(baseId(w.id));
      cancelledAt.delete(w.id); failedAt.delete(w.id); tries.delete(w.id);
      log('driver.doctor', { key: w.key, run: runId, result: 'work back in its group' });
      emit();
      api.poke();
      return;
    }
    failureNotice(w, runId, error, res?.cause ?? error, res?.question, refused[0] ? [refused[0].tool, refused[0].target ?? refused[0].command].filter(Boolean).join(' ') : undefined);
  };
  /** One plain notice for a run that failed for a cause of Reactor: what failed, why, and the run log. @req FR:reactor/sweep-driver/doctor.escalate @req FR:reactor/sweep-driver/notice.copy */
  const failureNotice = (w: Work, runId: string, error: string | undefined, cause: string | undefined, question?: string, step?: string) => {
    const id = `doctor:${w.key.toLowerCase()}`;
    const verb = w.resolve ? 'rebase' : w.kind === 'review' ? 'review' : baseId(w.id).startsWith('comment:') ? 'answer a comment on' : 'update';
    const label = prLabel(w.key, d.values()['queue.names']);
    details.set(id, { key: w.key, output: error ?? '' });
    // One short line; the full cause, the exact step, and the choices are in the details. @req FR:reactor/board-page/notify.pr.short @req FR:reactor/board-page/notify.details.flyout
    const noun = w.resolve ? 'Rebase' : w.kind === 'review' ? 'Review' : baseId(w.id).startsWith('comment:') ? 'Answer' : 'Update';
    const text = prNotice(label, step ? `${noun} stopped. The AI needs your OK for one step.` : `${noun} failed.`);
    runNotices.set(id, { id, at: new Date(clock.now()).toISOString(), kind: 'error', text, details: { explain: `Reactor could not ${verb} ${label}. ${sentence(cause ?? error ?? 'The AI session did not finish.')}`, ...(step ? { step } : {}), ...(cause ? { cause: sentence(cause) } : {}), tried: 'Reactor ran the update, then looked for the cause of the failure.', runLog: true, choices: [...(question ? [{ label: 'Allow the step', path: `/api/driver/notices/${encodeURIComponent(id)}/retry` }] : [])] }, ...(question ? { fix: question } : {}), group: `run.failed:${repoOfKey(w.key)}`, groupTitle: `Runs failed in ${repoLabel(repoOfKey(w.key), d.values()['queue.names'])}`, action: { label: 'Open run log', open: 'details' } });
    record({ key: w.key, kind: 'check', action: 'doctor', what: 'Reactor looked for the cause of a failed run', outcome: 'failed', cause: cause ?? error });
    log('driver.doctor', { key: w.key, run: runId, result: 'told the owner' });
    emit();
  };
  /** The AI gave up on a conflict and asked nothing: a Reactor failure with the run log, and the PR rests. @req FR:reactor/sweep-driver/decision.rebase.fail */
  const resolveFailed = (w: Work, files: string[], error?: string) => {
    const k = w.key.toLowerCase();
    const label = prLabel(w.key, d.values()['queue.names']);
    const id = `resolve:${k}`;
    details.set(id, { key: w.key, output: error ?? '' });
    runNotices.set(id, { id, at: new Date(clock.now()).toISOString(), kind: 'error', text: prNotice(label, 'Rebase failed.'), details: { explain: `Reactor could not rebase ${label}. The AI session did not resolve the conflict in ${filesText(files)}.`, ...(clip(error) ? { cause: clip(error)! } : {}), runLog: true }, fix: 'Open the run log, or answer on the PR.', group: `run.failed:${repoOfKey(w.key)}`, groupTitle: `Runs failed in ${repoLabel(repoOfKey(w.key), d.values()['queue.names'])}`, action: { label: 'Open run log', open: 'details' } });
    record({ key: w.key, kind: 'check', action: 'rebase', what: 'Resolve the rebase conflicts', outcome: 'failed', ...(error ? { cause: error } : {}) });
    gaveUp.set(k, clock.now() + RESOLVE_REST_MS);
    resolveOrigin.delete(k);
    emit();
  };
  /** The question of a PR the AI gave up on: what happened, and what the owner can say. @req FR:reactor/sweep-driver/queue.waiting.gone */

  const queueNow = (): import('./types').QueueSnapshot => {
    const items: import('./types').QueueItem[] = [];
    const sourceOf = (id: string): import('./types').QueueItem['source'] => (id.startsWith('auto:') ? 'worklist' : id.startsWith('status:') ? 'status' : id.startsWith('comment:') ? 'comment' : id.startsWith('steps:') ? 'steps' : 'request');
    // The runs of Reactor, an AI session or a check, each in its subgroup. @req FR:reactor/sweep-driver/queued.subs
    for (const r of d.registry.active().filter((x) => x.kind !== 'server')) items.push({ key: r.key, kind: r.kind, source: r.request ? sourceOf(r.request) : 'request', state: 'running', sub: isAiRun(r) ? 'running' : 'checking' });
    const all = pending();
    const ids = new Set(all.map((w) => w.id));
    const running = new Set(d.registry.active().map((r) => r.request));
    // The place of each AI work in the processing order; a status check starts apart, so it has none. @req FR:reactor/sweep-driver/queue.rank
    const rankOf = new Map(all.filter((w) => w.kind !== 'update-status' && !running.has(w.id)).map((w, i) => [w.id, i + 1]));
    const boardRows = new Map((d.board?.()?.rows ?? []).map((r) => [`${r.repo}#${r.number}`.toLowerCase(), r]));
    // The tag of an item: who started it, and the Autopilot marks of its PR. @req FR:reactor/sweep-driver/queue.tag
    // The reason the order put the work where it is. @req FR:reactor/sweep-driver/queue.reason
    const pinSet = new Set((d.pinned?.() ?? []).map((k) => k.toLowerCase()));
    const reasonOf = (w: Work): 'request' | 'pinned' | 'blocker' | 'priority' | 'waited' | undefined => {
      if (!isAuto(w.id) && !w.id.startsWith('status:')) return 'request';
      if (clock.now() - Date.parse(w.at) > STARVE_MS) return 'waited';
      if (pinSet.has(w.key.toLowerCase())) return 'pinned';
      const fl = boardRows.get(w.key.toLowerCase())?.detail?.flags ?? [];
      return fl.includes('blocker') ? 'blocker' : fl.includes('priority') ? 'priority' : undefined;
    };
    const tagOf = (key: string, auto: boolean) => { const r = boardRows.get(key.toLowerCase()); const ap = r?.group === 'sweep'; return { origin: auto ? 'auto' as const : 'asked' as const, ...(ap ? { autopilot: true, approved: approvedClean(r) } : {}) }; };
    // The PRs whose author replied to a thread of the owner. @req FR:reactor/sweep-driver/auto.replied
    const replied = new Set((d.board?.()?.rows ?? []).filter((r) => r.detail?.authorReplied).map((r) => `${r.repo}#${r.number}`.toLowerCase()));
    const global = blocked() ? 'another host runs the driver' : failing().length ? 'a required check fails' : holding() ? sys!.reason : draining ? 'the app waits to quit' : undefined;
    for (const w of all) {
      if (running.has(w.id)) continue;
      const why = global ?? lastWhy.get(w.id) ?? (busy(w.key) ? 'a run on the PR' : failedAt.has(w.id) && clock.now() - failedAt.get(w.id)! < BACKOFF_MS ? 'waiting after a failed try' : 'starts at the next look');
      const check = w.kind === 'update-status';
      // The subgroup is the action type: a review, or an update of any other kind. @req FR:reactor/sweep-driver/queued.subs
      const sub: import('@xerilium/catalyst-queue/schema').QueuedSub = check ? 'checking' : w.kind === 'review' ? 'review' : 'update';
      const nr = reasonOf(w);
      items.push({ key: w.key, kind: w.kind, source: sourceOf(w.id), state: 'waiting', why, sub, ...(rankOf.has(w.id) ? { rank: rankOf.get(w.id)! } : {}), since: w.at, ...(nr ? { nextReason: nr } : {}), ...tagOf(w.key, isAuto(w.id)) });
    }
    // A worklist item that is left out of the pending work, with the cause.
    for (const w of autoItems()) {
      if (ids.has(w.id)) continue;
      // A draft review puts the PR in Needs review > Draft review, and a pause shows only in the flyout state: neither is an item. A failed try keeps the item where it was. @req FR:reactor/sweep-driver/queue.waiting.gone
      const draft = (d.board?.()?.rows ?? []).some((r) => r.detail?.draftReview && `${r.repo}#${r.number}`.toLowerCase() === w.key.toLowerCase());
      if (draft || paused) continue;
      items.push({ key: w.key, kind: w.kind, source: 'worklist', state: 'waiting', why: 'waiting after a failed try', sub: w.kind === 'review' ? 'review' as const : 'update' as const, ...tagOf(w.key, true) });
    }
    // Parked work is no item to run: it shows with its cause and is no count. @req FR:reactor/sweep-driver/park.repeat
    for (const p of repeats.values()) if (p.parked && !ids.has(`${p.src === 'worklist' ? 'auto:' : ''}${p.key}`)) items.push({ key: p.key, kind: p.kind, source: p.src === 'worklist' ? 'worklist' : p.src === 'status' ? 'status' : 'request', state: 'waiting', why: p.wip ? 'held by the WIP label' : `parked: ${p.error}` });
    const rows = d.board?.()?.rows ?? [];
    const groups: Record<string, number> = {};
    const pinned = new Set((d.pinned?.() ?? []).map((k) => k.toLowerCase()));
    for (const r of rows) {
      const g = pinned.delete(`${r.repo}#${r.number}`.toLowerCase()) ? 'pinned' : r.group;
      if (g) groups[g] = (groups[g] ?? 0) + 1;
    }
    // A board row the sweep acts on, with no item of its own, says why not. @req FR:reactor/sweep-driver/snapshot.why
    for (const r of rows) {
      const why = d.auto?.explain?.(r);
      // A PR the next look will act on is not queued: the worklist is the queue, so Queued for AI is exactly what starts when a place is free. @req FR:reactor/sweep-driver/queue.one
      if (why && /^waits for/.test(why)) continue;
      // Only a PR Reactor will act on goes in Queued for AI: a parked one waits, one for the next look is next; no change and a cooldown stay on the board.
      if (why && why !== 'in the worklist' && r.detail?.authorReplied && why !== 'a run on the PR') {
        // An author reply the AI waits to handle is Author replied; one it gave up on, or handled with no answer, goes to the owner.
                const next = /^waits for/.test(why);
        items.push({ key: `${r.repo}#${r.number}`, kind: r.group ?? '', source: 'board', state: 'waiting', why, ...(next ? { sub: 'update' as const, ...tagOf(`${r.repo}#${r.number}`, true) }: {}) });
      } else if (why && why !== 'in the worklist') {
        const parked = why.startsWith('parked');
        // The draft-review guard puts the PR in Needs review > Draft review; it has no item. @req FR:reactor/sweep-driver/queue.waiting.gone
        if (why === DRAFT_WHY) continue;
        const key = `${r.repo}#${r.number}`;
        // A parked PR is the owner's, with a precise question. @req FR:reactor/sweep-driver/queue.waiting.gone
        if (parked) { items.push({ key, kind: r.group ?? '', source: 'board', state: 'waiting', why }); continue; }
        // A run that changed nothing on a PR with blockers is no question of the owner: the code asks none, and only an AI REACTOR-QUESTION does. @req FR:reactor/sweep-driver/auto.resolve.pass
        if (why === NOOP_WHY) continue;
        // A PR with no change since its last run waits for CI, a review, or a merge: it is no work, so it stays in its own group and out of Queued for AI. @req FR:reactor/sweep-driver/queue.totals.idle
        if (why.startsWith('no change')) continue;
        // The next look of Auto-sweep acts on it: a review or an update by its action. @req FR:reactor/sweep-driver/queued.subs
        const sub = /^waits for/.test(why) ? (r.action === 'review' ? 'review' as const : 'update' as const) : undefined;
        items.push({ key, kind: r.group ?? '', source: 'board', state: 'waiting', why, ...(sub ? { sub, ...tagOf(key, true) } : {}) });
      }
    }
    const active = d.registry.active();
    const sweepActive = rows.filter((r) => r.group === 'my-wip' || r.group === 'waiting-wip').map((r) => {
      const key = `${r.repo}#${r.number}`;
      return { key, reactorRun: active.some((x) => x.key.toLowerCase() === key.toLowerCase()), ...(r.detail?.agent ? { agent: r.detail.agent } : {}), ...(r.detail?.wipAt ? { wipAt: r.detail.wipAt } : {}) };
    });
    const runs = [...inflight.values()];
    const subs = { running: 0, checking: 0, review: 0, update: 0, wip: 0 };
    for (const i of items) if (i.sub) subs[i.sub]++;
    return {
      at: new Date(clock.now()).toISOString(),
      counts: { running: runs.length, runningAi: runs.filter((e) => e.runKind !== 'update-status').length, queuedRequests: d.dispatcher.list().filter((r) => r.status === 'queued').length, worklist: autoItems().length, parked: d.auto?.parked?.().length ?? 0, subs, groups },
      ...(global ? { hold: global } : {}),
      totals: queueTotals(items),
      items: items.slice(0, SNAPSHOT_ITEMS),
      sweepActive,
    };
  };
  /** Writes the queue to the log as one line. @req FR:reactor/sweep-driver/snapshot.log */
  /** The snapshot goes to the log when the queue changed, and as a heartbeat every 5 minutes. @req FR:reactor/sweep-driver/nfr.snapshot.log */
  let lastShape = '';
  let lastLogAt = -Infinity;
  const logQueue = (force = false) => { const q = queueNow(); const shape = JSON.stringify([q.counts, q.hold, q.sweepActive, q.items.slice(0, 60).map((i) => [i.key, i.state, i.kind, i.sub, i.why])]); const t = clock.now(); if (!force && shape === lastShape && t - lastLogAt < HEARTBEAT_MS) return q; lastShape = shape; lastLogAt = t; log('driver.snapshot', { counts: q.counts, ...(q.hold ? { hold: q.hold } : {}), items: q.items.slice(0, 60), more: Math.max(0, q.items.length - 60), sweepActive: q.sweepActive, phases: phaseSummary(d.registry.list()), quickSlots: quickPlanNow() }); return q; };
  const waiting = (reason: () => string, queued: () => number) => {
    const text = reason();
    if (text === lastWait) return;
    lastWait = text;
    if (text) log('driver.wait', { reason: text, queued: queued() });
  };
  /** Resolves that wait for a bot to rebase its own PR: the PR is read every minute, and the resolve starts only if it still conflicts at the end. */
  async function watchBots(): Promise<void> {
    for (const [k, b] of [...botWait]) {
      if (clock.now() < b.next) continue;
      b.next = clock.now() + BOT_POLL_MS;
      const info = await d.prInfo?.(b.entry.key).catch(() => undefined);
      if (!botWait.has(k)) continue;
      if (info && (info.state !== 'open' || info.mergeable === 'MERGEABLE')) {
        botWait.delete(k); save();
        record({ key: b.entry.key, kind: 'check', action: 'bot-rebase', what: info.state === 'open' ? `${b.bot} rebased ${b.label}, so Reactor resolves nothing` : `${b.label} is ${info.state}, so Reactor resolves nothing`, outcome: 'done' });
      } else if (clock.now() >= b.until) {
        botWait.delete(k); save();
        if (info?.mergeable === 'CONFLICTING') { resolves.set(k, b.entry); record({ key: b.entry.key, kind: 'check', action: 'bot-rebase', what: `${b.bot} did not rebase ${b.label}, so Reactor resolves it`, outcome: 'done', items: [`${b.bot} stops managing the PR after a push.`] }); }
        else record({ key: b.entry.key, kind: 'check', action: 'bot-rebase', what: `Could not tell whether ${b.bot} rebased ${b.label}`, outcome: 'failed', cause: 'GitHub did not say yet. The next status check asks again.' });
      }
    }
  }
  /**
   * A conflict on a bot PR goes to the bot first, with the bot's own command. The AI resolve waits for the bot, and runs when the bot did not rebase, or at once when the bot cannot be asked, such as for a fork.
   * @req FR:reactor/sweep-driver/bot.rebase
   */
  function resolveOrAskBot(w: Work, files: string[]): void {
    const k = w.key.toLowerCase();
    const at = new Date(clock.now()).toISOString();
    const bot = (d.board?.()?.rows ?? []).find((r) => `${r.repo}#${r.number}`.toLowerCase() === k)?.detail?.author;
    if (!d.botRebase || !bot || !/^(dependabot|renovate)\[bot\]$/.test(bot)) { resolves.set(k, { key: w.key, files, repoClass: w.repoClass, at, orig: w }); return; }
    // A restart keeps the wait: the bot was asked already, and is not asked again. @req FR:reactor/sweep-driver/bot.rebase.persist
    if (botWait.has(k)) return;
    const label = prLabel(w.key, d.values()['queue.names']);
    const entry = { key: w.key, files, repoClass: w.repoClass, at, orig: w };
    // With a way to read the PR, the resolve waits in botWait and starts only if the PR still conflicts at the end. @req FR:reactor/sweep-driver/bot.rebase.check
    if (d.prInfo) { botWait.set(k, { entry, label, bot, until: clock.now() + BOT_REBASE_WAIT_MS, next: clock.now() + BOT_POLL_MS }); save(); }
    else resolves.set(k, { ...entry, notBefore: clock.now() + BOT_REBASE_WAIT_MS });
    void d.botRebase(w.key, bot).then(
      () => record({ key: w.key, kind: 'check', action: 'bot-rebase', what: `Asked ${bot} to rebase ${label}`, outcome: 'done', items: [`If it does not in ${BOT_REBASE_WAIT_MS / 60_000} minutes, Reactor resolves it. ${bot} stops managing the PR after a push.`] }),
      (x: unknown) => {
        if (botWait.delete(k)) { resolves.set(k, entry); save(); }
        else { const r = resolves.get(k); if (r) resolves.set(k, { ...r, notBefore: 0 }); }
        record({ key: w.key, kind: 'check', action: 'bot-rebase', what: `Could not ask ${bot} to rebase ${label}`, outcome: 'failed', cause: x instanceof Error ? x.message : String(x), items: [`Reactor resolves it. ${bot} stops managing the PR after a push.`] });
        void api.tick();
      },
    );
  }
  /**
   * The same failure twice on one PR and action parks the work: the signature is the error with its numbers and hashes taken out. The work waits until the PR shows a change, or four hours pass.
   * The owner's own request is never parked.
   * @req FR:reactor/sweep-driver/park.repeat
   */
  const REPEAT_TRIES = 2;
  const REPEAT_WAIT_MS = 4 * 60 * 60_000;
  const sigOf = (error?: string): string => (error ?? '').toLowerCase().replace(/\b[0-9a-f]{7,40}\b/g, '#').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 160);
  const rowFpOf = (key: string): string | undefined => { const r = d.board?.()?.rows.find((x) => `${x.repo}#${x.number}`.toLowerCase() === key.toLowerCase()); return r ? activityOf(r) : undefined; };
  const repeatId = (w: Work) => `${w.key}|${w.kind}`.toLowerCase();
  // A saved comment has its own stop, and a resolve or a rerun its own ladder. A request of the owner parks too, with its cause shown, so it never starts again and again. @req FR:reactor/sweep-driver/park.repeat
  const parkable = (w: Work) => !w.id.startsWith('comment:') && !/^(resolve|rerun|steps):/.test(w.id);
  const srcOf = (w: Work): 'request' | 'worklist' | 'status' => (isAuto(w.id) ? 'worklist' : w.id.startsWith('status:') ? 'status' : 'request');
  function repeatSeen(w: Work, runId: string, status: string, error: string | undefined, why?: string, wip = false): void {
    const id = repeatId(w);
    if (status === 'done') { if (repeats.delete(id)) save(); return; }
    if ((status !== 'failed' && status !== 'timeout') || why === 'shutdown' || !parkable(w) || !error) return;
    const sig = sigOf(error);
    const prev = repeats.get(id);
    // A hold by the WIP label parks at the first hold: the label is someone else's, and a second try would change nothing. @req FR:reactor/sweep-driver/wip.held.park
    const n = wip ? REPEAT_TRIES : prev && prev.sig === sig && !prev.parked ? prev.n + 1 : 1;
    const label = prLabel(w.key, d.values()['queue.names']);
    const fp = rowFpOf(w.key);
    repeats.set(id, { key: w.key, kind: w.kind, src: srcOf(w), sig, n, error: clip(error) ?? error, ...(fp !== undefined ? { fp } : {}), at: clock.now(), parked: n >= REPEAT_TRIES, ...(wip ? { wip: true, asked: w.asked ?? 0 } : {}) });
    if (n < REPEAT_TRIES) return;
    save();
    // A hold by someone else's WIP label is expected, never a failure: a quiet History line, no notice, no doctor. @req FR:reactor/sweep-driver/wip.held.quiet
    if (wip) {
      log('driver.wip', { key: w.key, request: w.id, what: 'held by the WIP label' });
      record({ key: w.key, kind: 'check', action: 'park', what: `${label} is held by the WIP label`, outcome: 'done', items: ['Reactor starts the work when the label goes, or when you ask again.'] });
      emit();
      return;
    }
    log('driver.repeat-park', { key: w.key, request: w.id, kind: w.kind, times: n, error: clip(error) });
    record({ key: w.key, kind: 'check', action: 'park', what: `Parked ${label}: the same failure ${n} times`, outcome: 'failed', cause: clip(error) ?? error, items: ['Reactor tries again when the PR changes, or in 4 hours.'] });
    if (!w.id.startsWith('status:')) failureNotice(w, runId, error, clip(error), undefined);
    emit();
  }
  /** True while parked work has no reason to run: the PR shows no change. A change lets it go. */
  function repeatHeld(w: Work): boolean {
    if (!parkable(w)) return false;
    const id = repeatId(w);
    const p = repeats.get(id);
    if (!p?.parked) return false;
    const fp = rowFpOf(w.key);
    // A new request of the owner for the same work ends a hold by the WIP label. @req FR:reactor/sweep-driver/wip.held.park
    const asked = p.wip === true && (w.asked ?? 0) !== (p.asked ?? 0);
    if (asked || (fp !== undefined && p.fp !== undefined && fp !== p.fp) || clock.now() - p.at >= REPEAT_WAIT_MS) {
      repeats.delete(id);
      save();
      runNotices.delete(`doctor:${w.key.toLowerCase()}`);
      record({ key: w.key, kind: 'check', action: 'park', what: `Unparked ${prLabel(w.key, d.values()['queue.names'])}: ${asked ? 'you asked again' : fp !== p.fp ? 'the PR changed' : 'the wait is over'}`, outcome: 'done' });
      return false;
    }
    return true;
  }
  /** The PRs that an assignee other than the owner holds, in lower case. @req FR:reactor/sweep-driver/release */
  function awayKeys(): Set<string> {
    return new Set((d.board?.()?.rows ?? []).filter((r) => r.detail?.assignee).map((r) => `${r.repo}#${r.number}`.toLowerCase()));
  }
  let filledAt = -Infinity;
  let passFn: (() => void | Promise<void>) | undefined;
  const passed = () => { try { void Promise.resolve(passFn?.()).catch(() => undefined); } catch { /* a watcher never stops the sweep */ } };
  const look = async () => {
    await watchBots();
    // A PR the sweep acts on starts when a place is free, not at the next timed look: the worklist fills from the board each minute. @req FR:reactor/sweep-driver/auto.idle.never
    if (d.auto?.fill && enabled() && !paused && !draining && !holding() && clock.now() - filledAt >= 60_000 && inflight.size < (d.governor.capacity(usage()).meters.find((m) => m.kind === 'sessions')?.limit ?? Infinity) && !d.auto.pending().length) { filledAt = clock.now(); await d.auto.fill().catch(() => undefined); passed(); }
    // The brief of the next three Focus cards is asked once, never for the whole board. @req FR:reactor/sweep-driver/brief.lazy
    if (d.briefs && !paused && enabled()) await d.briefs.run().catch(() => undefined);
    // A hold ends on evidence: a run that passes, or the end of the wait with nothing queued to prove it, so the notice never outlives its cause. @req FR:reactor/sweep-driver/breaker.clear
    if (sys && !holding() && !inflight.size && !stopped && !pending().length) { log('driver.unhold', { reason: sys.reason, why: 'expired' }); sys = undefined; emit(); }
    // A run on a PR that went to another person ends as Stop does, and its WIP label comes off when the run ends. @req FR:reactor/sweep-driver/release
    if (!stopped) for (const k of awayKeys()) if (busy(k)) api.release(k);
    if (!stopped) await tidyQueue().catch((x: unknown) => log('driver.failure', { error: x instanceof Error ? x.message : String(x) }));
    // A request the owner asks for runs at once, whatever Auto-sweep says; Pause holds only the background sweeps. @req FR:reactor/sweep-driver/run.now
    // A quit when done starts nothing new. @req FR:reactor/sweep-driver/run.stop.quit.done
    if (stopped || draining) return;
    deliver();
    // The steps of the suggested tasks: clone, auto-start, restart, and drop. @req FR:reactor/followups/policy
    d.followups?.tick();
    // A PR held for a draft review of the owner is told once, in the History. @req FR:reactor/sweep-driver/auto.draft
    const heldNow = new Set((d.board?.()?.rows ?? []).filter((r) => r.detail?.draftReview && kindOfRow(r)).map((r) => `${r.repo}#${r.number}`));
    for (const key of heldNow) if (!draftNoted.has(key)) { draftNoted.add(key); record({ key, kind: 'check', action: 'draft-review', what: 'Held: you have a draft review, so no AI action runs until you publish or delete it', outcome: 'done' }); }
    for (const key of draftNoted) if (!heldNow.has(key)) draftNoted.delete(key);
    // Work whose place needs setup waits for the owner's choice, and starts on a later look. @req FR:reactor/sweep-driver/cloud.hold
    const setupHeld = holdForSetup(pending());
    // A systemic cause holds every run until its next try. @req FR:reactor/sweep-driver/breaker.recheck
    if (blocked() || failing().length || holding()) { waiting(() => (blocked() ? 'another host runs the driver' : failing().length ? 'a required check fails' : sys!.reason), () => d.dispatcher.list().filter((r) => r.status === 'queued').length + autoItems().length); return; }
    // The host checks the AI connection by itself before the first run that needs it. @req FR:reactor/sweep-driver/verify.auto
    const v = d.verifier;
    if (v && pending().length) {
      if (v.needed?.() && v.run) { waiting(() => 'the AI connection is being checked', () => pending().length); void v.run().then(() => api.poke(), () => undefined); return; }
      if (unproved()) { waiting(() => 'the AI test failed', () => pending().length); return; }
    }
    // A held item is passed over, so a full cloud limit does not hold a run on this Mac, nor the other way. @req FR:reactor/sweep-driver/cloud.capacity
    const held = new Set<string>(setupHeld);
    const why = new Map<string, string>();
    lastWhy = why;
    // A worklist item passes the governor as any other run. @req FR:reactor/sweep-driver/auto.governor
    // An action the owner asked for never waits for a status update on its PR: the check stops, and the action starts when it ends. @req FR:reactor/sweep-driver/run.now.preempt
    for (const w of pending()) {
      if (held.has(w.id) || isAuto(w.id) || w.kind === 'update-status' || /^(status|rerun|resolve|comment|steps):/.test(w.id)) continue;
      const mine = [...inflight.values()].filter((e) => e.key.toLowerCase() === w.key.toLowerCase());
      if (!mine.length || mine.some((e) => e.runKind !== 'update-status')) continue;
      for (const e of mine) {
        if (e.ac.signal.aborted) continue;
        e.why = 'cancel';
        e.ac.abort();
        log('driver.preempt', { key: w.key, run: e.runId, request: w.id });
        addNote({ key: w.key, kind: 'check', level: 'info', text: `Stopped the status update of ${prLabel(w.key, d.values()['queue.names'])} so the action you asked for starts now.` });
      }
    }
    for (;;) {
      // One run per PR at a time, of any kind. @req FR:reactor/sweep-driver/run.claim.once
      const all = pending();
      backlogNow = all.length;
      const w = all.find((x) => !held.has(x.id) && !busy(x.key));
      if (!w) { waiting(() => waitClasses(all, held, why), () => all.length); return; }
      // The owner accepted that no live test is needed: no AI, the host settles it. @req FR:reactor/sweep-driver/live.steps.none
      if (w.ack) {
        if (d.dispatcher.claim(w.id)) { const r = d.steps?.get(w.key); if (r) d.steps!.put(w.key, { ...r, accepted: true }); d.decisions?.clear(w.key); d.dispatcher.finish(w.id, 'done'); record({ key: w.key, kind: 'action', action: 'live', what: 'No live test needed', outcome: 'done' }); emit(); }
        continue;
      }
      const ex = d.executors.find((x) => x.canRun(w));
      if (!ex) { log('driver.skip', { key: w.key, request: w.id, reason: 'no executor' }); return; }
      // Actions with no AI wait for a free place of three, and for room in the GitHub quota. @req FR:reactor/sweep-driver/quick.cap
      const quick = w.kind === 'update-status' && ex.place !== 'cloud';
      const quickGate = quick ? ([...inflight.values()].filter((e) => e.runKind === 'update-status').length >= quickSlots() ? `${quickSlots()} status updates run at once` : d.rateLow?.()) : undefined;
      const gate = quickGate ?? (ex.place === 'cloud' ? ex.admit?.() || (usage().sessions >= (d.governor.capacity(usage()).meters.find((m) => m.kind === 'sessions')?.limit ?? Infinity) && !overridden() ? 'the session limit is reached' : undefined) : (() => { const a = d.governor.admit(usage(), { ai: w.kind !== 'update-status' }); return a.ok || overridden() ? undefined : a.reason; })());
      if (gate) { held.add(w.id); why.set(w.id, gate); continue; }
      lastWait = '';
      const before = inflight.size;
      begin(w, ex);
      // A claim another process won leaves nothing started; stop the loop rather than spin.
      if (inflight.size === before) return;
    }
  };

  /** Each server with its PR, kind, address, and origin. @req FR:reactor/sweep-driver/servers.context */
  const serversNow = (): Server[] => {
    const runs = new Map(d.registry.active().map((r) => [r.id, r]));
    const live = d.liveServers?.() ?? [];
    return (inv?.servers ?? []).map((s) => {
      const url = s.port ? `http://localhost:${s.port}` : undefined;
      const lv = s.port ? live.find((x) => { try { return new URL(x.url ?? '').port === String(s.port); } catch { return false; } }) : undefined;
      const run = s.sessionId ? runs.get(s.sessionId) : undefined;
      const key = lv?.key ?? (s.owner === 'reactor' ? run?.key : undefined);
      const kind: Server['kind'] = lv ? 'live' : s.owner === 'reactor' ? 'session' : 'other';
      const hash = key?.indexOf('#') ?? -1;
      return { ...s, kind, ...(url ? { url } : {}), ...(s.cwd ? { project: s.cwd } : {}), stoppable: s.owner === 'reactor', ...(key && hash > 0 ? { key, repo: key.slice(0, hash), number: Number(key.slice(hash + 1)) } : {}) };
    });
  };

  const query = (live: Run[], top?: number) => ({ runPids: live.map((r) => r.pid!), runs: live.map((r) => ({ pid: r.pid!, key: r.key })), hostPid: d.hostPid ?? process.pid, pattern: serverPattern(d.values()), ...(top ? { top } : {}) });

  /** The worklist items that wait to start. @req FR:reactor/sweep-driver/auto.count */
  const waitingAuto = () => autoItems().filter((w) => !busy(w.key)).length;

  /** The signed-in account, from the last check, with no new read. @req FR:reactor/sweep-driver/view.agent */
  const agentView = () => { const c = d.check?.(); return c?.checks.some((x) => x.id === 'auth' && x.ok) ? { agent: { ...(c.email ? { email: c.email } : {}), via: 'Claude CLI' } } : {}; };

  const sessionsView = () => {
    const other = d.otherSessions?.() ?? [];
    // A session reports Save and stop only while its run takes a message. @req FR:reactor/sweep-driver/live.savestop.report
    // A session of a run carries the PR and the command of the run. @req FR:reactor/sweep-driver/view.sessions.run
    const runs = new Map(d.registry.active().map((r) => [r.id, r]));
    const listed = (inv?.sessions ?? []).map((s) => { const r = runs.get(s.id); return r ? { ...s, ...runFacts(r) } : s; });
    // A run the last census does not show yet is listed with the figures of its tree from the last sample. @req FR:reactor/sweep-driver/view.sessions.figures.run
    const have = new Set([...listed, ...other].map((s) => s.id));
    const unseen = [...runs.values()].filter((r) => isAiRun(r) && r.pid !== undefined && !have.has(r.id) && r.backend !== CLOUD_BACKEND).map((r): Session => ({
      id: r.id, name: r.key, kind: 'reactor', kindLabel: 'Reactor run', folder: '', startedAt: r.startedAt, cpu: r.cpu ?? 0, memMB: r.memMB ?? 0,
      status: 'active', owner: 'reactor', pid: r.pid!, stoppable: true, ...runFacts(r),
    }));
    // A chat has no process of its own; it shows as the session Chat. @req FR:reactor/chat/work.monitor
    const chats = [...runs.values()].filter((r) => r.kind === 'chat' && !have.has(r.id)).map((r): Session => ({
      id: r.id, name: r.title ?? r.key, kind: 'reactor', kindLabel: 'Chat', folder: '', startedAt: r.startedAt, cpu: 0, memMB: 0, status: 'active', owner: 'reactor', pid: 0, stoppable: true, ...runFacts(r),
    }));
    const mine = [...unseen, ...chats, ...listed].map((s) => (entries.get(s.id)?.live?.open() ? { ...s, canSaveStop: true } : s));
    return { ...(inv || other.length || mine.length ? { sessions: [...other, ...mine], servers: serversNow() } : {}), ...(ws ? { workspace: { ...ws, limitGB: worktreeCapGB(d.values()) } } : {}) };
  };

  /**
   * The chat seam: a chat run holds the PR in `inflight`, so no sweep run starts on it. It starts at once, even over the cap, and it counts toward the cap, so automation starts nothing new until the count is back under it.
   * @req FR:reactor/chat/own.one
   * @req FR:reactor/chat/own.never
   * @req FR:reactor/chat/work.count
   * @req FR:reactor/chat/work.wip
   * @req FR:reactor/chat/work.history
   */
  const sameKey = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const chatSeam: ChatSeam = {
    busyBy(key) {
      const e = [...inflight.values()].find((x) => sameKey(x.key, key) && x.runKind !== 'chat');
      return e ? { runId: e.runId, action: e.runKind === 'update-status' ? 'Status update' : e.runKind.charAt(0).toUpperCase() + e.runKind.slice(1) } : undefined;
    },
    lastSession(key) {
      const mine = d.registry.list().filter((r) => sameKey(r.key, key) && r.kind !== 'server' && r.kind !== 'update-status');
      const local = mine.filter((r) => r.backend !== 'cloud');
      const last = [...local].reverse().find((r) => r.sessionId);
      return { ...(last?.sessionId ? { sessionId: last.sessionId, runId: last.id } : {}), ...(last?.cwd ? { cwd: last.cwd } : {}), cloudOnly: mine.length > 0 && local.length === 0 };
    },
    begin(key) {
      const other = chatSeam.busyBy(key);
      if (other) return { ok: false, busyBy: other };
      if ([...inflight.values()].some((x) => sameKey(x.key, key))) return { ok: false, busyBy: { runId: '', action: 'Chat' } };
      const title = d.titleOf?.(key);
      const run = d.registry.start({ key, kind: 'chat', backend: 'sdk', ...(title ? { title } : {}) });
      d.registry.update(run.id, { status: 'running' });
      let release: () => void = () => undefined;
      const done = new Promise<void>((ok) => { release = ok; });
      const e: Entry = { runId: run.id, key, runKind: 'chat', ac: new AbortController(), done };
      (e as Entry & { release?: () => void }).release = release;
      inflight.set(keyOf(key, 'chat'), e);
      entries.set(run.id, e);
      log('driver.start', { key, run: run.id, executor: 'chat' });
      emit();
      return { ok: true, runId: run.id, signal: e.ac.signal };
    },
    update(runId, patch) { d.registry.update(runId, patch); },
    async changed(runId) {
      const r = d.registry.get(runId);
      // Only a PR has a WIP label; the Reactor chat and a repo session have none.
      if (!d.wip || !r || r.wip || !r.key.includes('#')) return true;
      try {
        const x = await d.wip.ensure(r.key);
        if (!x.added) return false;
        d.registry.update(runId, { wip: d.wip.label() });
      } catch (x) { wipFailed(r.key, `Adding the ${d.wip.label()} label`, x); }
      return true;
    },
    async end(runId, o) {
      const r = d.registry.get(runId);
      const e = entries.get(runId);
      if (!r || !e) return;
      d.registry.finish(runId, o.cancelled ? 'cancelled' : o.ok ? 'done' : 'failed', o.error ? { error: clip(o.error)! } : undefined);
      await wipOff(runId);
      if (o.changed) record({ key: r.key, kind: 'action', action: 'chat', what: `Chat: ${o.summary?.trim() || 'changed the PR'}`, outcome: 'done', ...(o.commits?.length ? { items: o.commits } : {}) });
      inflight.delete(keyOf(r.key, 'chat'));
      entries.delete(runId);
      (e as Entry & { release?: () => void }).release?.();
      emit();
      if (!stopped) void api.tick();
    },
    stopRun(runId) { api.cancel(runId); },
    subscribe: (fn) => api.subscribe(fn),
  };

  const api: Driver = {
    chat: chatSeam,
    start() {
      stopped = false;
      // A rebase decision an earlier build raised is now a queued resolve session, with no action of the owner. @req FR:reactor/sweep-driver/decision.rebase
      for (const x of d.decisions?.takeLegacy() ?? []) { resolves.set(x.key.toLowerCase(), { key: x.key, files: x.files ?? [], repoClass: 'other', at: new Date(clock.now()).toISOString() }); record({ key: x.key, kind: 'check', action: 'rebase', what: 'Resolve the rebase conflicts', outcome: 'done', cause: 'Reactor queued the AI to resolve it.' }); }
      // A run an earlier host left keeps working: its process and start time match, so this host adopts it. @req FR:reactor/sweep-driver/run.survive
      const kept = new Set<string>();
      const keptRequests = new Set<string>();
      for (const r of d.registry.active()) {
        const h = d.adopt?.(r);
        if (h) { adopt(r, h); kept.add(r.id); if (r.request) keptRequests.add(r.request); }
      }
      // A run with no output file cannot be adopted: stop it before its request goes back to queued. @req FR:reactor/sweep-driver/run.stop.orphan
      const left = d.registry.active().filter((r) => !kept.has(r.id) && !r.outFile).map((r) => r.pid).filter((p): p is number => p !== undefined);
      if (left.length && d.reap) { try { d.reap(left); } catch (x) { log('driver.failure', { error: x instanceof Error ? x.message : String(x) }); } log('driver.orphans', { pids: left.length }); }
      const stale = d.registry.reconcile(kept);
      // The label Reactor added for a run that is gone goes now. @req FR:reactor/sweep-driver/wip.survive
      for (const r of d.registry.list()) if (r.wip && !isActive(r)) void wipOff(r.id).catch(() => undefined);
      const back = d.dispatcher.reclaim(keptRequests);
      if (stale.length || back.length) log('driver.reconcile', { runs: stale.length, requests: back.length });
      stops = [clock.every(() => void api.tick(), TICK_MS), clock.every(() => void api.sample(), SAMPLE_MS), clock.every(() => { logQueue(); }, SNAPSHOT_MS), ...(d.memory ? [clock.every(() => d.memory!.sample(), STEP_MS)] : [])];
      d.memory?.sample();
      void api.sample().then(() => api.tick()).then(() => { logQueue(); });
    },
    stop() {
      stopped = true;
      for (const s of stops) s();
      stops = [];
      for (const e of inflight.values()) { e.why = 'shutdown'; e.ac.abort('shutdown'); }
      return api.idle().finally(flushFiles);
    },
    poke() { if (!stopped) void api.tick(); },
    tick() {
      probeNetwork();
      if (looking) { again = true; return looking; }
      looking = look().catch((x: unknown) => log('driver.failure', { error: x instanceof Error ? x.message : String(x) })).finally(() => {
        looking = undefined;
        watchStall();
        if (again) { again = false; void api.tick(); }
      });
      return looking;
    },
    sample() {
      sampling ??= (async () => {
        try {
          d.governor.push(await d.sampler.machine());
          const live = d.registry.active().filter((r) => r.pid !== undefined);
          if (live.length) {
            const tree = await d.sampler.tree(live.map((r) => r.pid!), serverPattern(d.values()));
            for (const r of live) { const t = tree.get(r.pid!); if (t) d.registry.update(r.id, { servers: t.servers, ...(t.cpu !== undefined ? { cpu: t.cpu } : {}), ...(t.memMB !== undefined ? { memMB: t.memMB } : {}) }); }
          }
          // The near mark follows the current limits at each sample. @req FR:reactor/sweep-driver/governor.near
          used = d.sampler.usage && d.governor.causes(usage()).length
            ? await d.sampler.usage(query(live))
            : undefined;
          // The census costs a process list and a folder read, so it runs at most every 15 seconds. @req NFR:reactor/sweep-driver/cost
          if (d.sampler.inventory && (!invAt || clock.now() - invAt >= INVENTORY_MS)) { invAt = clock.now(); inv = await d.sampler.inventory({ runs: live.map((r) => ({ pid: r.pid!, id: r.id, key: r.key })), hostPid: d.hostPid ?? process.pid, pattern: serverPattern(d.values()) }).catch(() => inv); }
          // The disk read can take seconds, so it never holds the sample. @req NFR:reactor/sweep-driver/cost
          if (d.workspace && !wsReading) { wsReading = true; void d.workspace().then((x) => { ws = x; }, () => undefined).finally(() => { wsReading = false; }); }
          // A resume lets the next item start.
          if (!d.governor.held() && !stopped) void api.tick();
        } catch (x) { log('driver.failure', { error: x instanceof Error ? x.message : String(x) }); } finally { sampling = undefined; emit(); }
      })();
      return sampling;
    },
    view() {
      const s = state();
      const lock = blocked();
      const checks = failing();
      const ai = unproved();
      const block = blockOf(checks, ai);
      const quota = d.quota?.();
      const gh = d.github?.();
      const hold: Hold = stopped ? 'stop' : lock ? 'lock' : checks.length || ai ? 'check' : holding() ? 'cause' : 'load';
      const held = stopped ? STOP_REASON : lock ?? (checks.length ? `Cannot run: ${checks.map((c) => c.reason).join(' ')}` : ai ?? (holding() ? sys!.reason : d.governor.reason(used)));
      const parked = d.auto?.parked?.() ?? [];
      // @req FR:reactor/sweep-driver/verify.notice
      const stamp = new Date(clock.now()).toISOString();
      // Each cause that blocks runs is a notice with its fix, never a silent pause or hold. @req FR:reactor/sweep-driver/block.notice @req FR:reactor/sweep-driver/block.notice.action @req FR:reactor/sweep-driver/breaker.notice
      const tripped = sys?.reason;
      // One cause, one notice: a failed sign-in check and a failed AI test about the sign-in become one Sign in notice. @req FR:reactor/sweep-driver/signin.notice
      const sysSign = !!sys && /^Claude Code is not signed in/.test(sys.reason);
      const aiNotice0 = d.verifier?.notice?.();
      // The short text holds no cause, so the checks read the explanation.
      const aiText0 = aiNotice0 ? (aiNotice0.details?.explain ?? aiNotice0.text) : '';
      const authCheck = checks.find((c) => c.id === 'auth');
      const aiSign = !!aiNotice0 && SIGNIN_ERROR.test(aiText0);
      const signNotice: Notice | undefined = authCheck || aiSign || sysSign ? (() => {
        const kind = authCheck?.signIn ?? (EXPIRED_ERROR.test(aiText0 ?? '') || d.verifier?.everProven?.() ? 'expired' : 'none');
        const detail = aiSign ? aiText0.replace(/^The AI test failed:\s*/, '') : sysSign ? (sys!.error ?? '') : '';
        return { id: 'signin', at: aiNotice0?.at ?? stamp, kind: 'error', text: kind === 'expired' ? 'Sign in expired. AI actions wait for sign-in.' : 'Not signed in. AI actions wait for sign-in.', details: { explain: 'Claude Code is not signed in, so AI actions wait. Sign in to Claude Code to continue.', ...(detail ? { cause: detail } : {}), runLog: true }, action: { label: 'Sign in', path: '/api/driver/sign-in' } };
      })() : undefined;
      const otherChecks = checks.filter((c) => c.id !== 'auth' || !signNotice);
      const checkText = otherChecks.length ? `AI actions are off. ${otherChecks.map((c) => c.reason).join(' ')}` : undefined;
      const blockNotices: Notice[] = [
        // One network notice stands for every failure while the network is down. @req FR:reactor/sweep-driver/notice.network
        ...(netDown() ? [{ id: 'network', at: (sys?.code === 'network' ? sys.at : undefined) ?? new Date(netAt ?? clock.now()).toISOString(), kind: 'info' as const, text: 'No network. Reactor retries when it is back.', ...(sys?.code === 'network' && sys.error ? { details: { explain: 'Reactor cannot reach the network, so it started no new runs. It tries again when the network is back.', cause: sys.error } } : {}) }] : []),
        ...(sys && !sysSign && sys.code !== 'network' ? [breakerNotice(sys)] : []),
        ...(checkText ? [{ id: 'check', at: stamp, kind: 'error' as const, text: 'AI actions are off. Open Setup to fix it.', details: { explain: checkText, runLog: false }, action: { label: 'Open setup', open: 'auto-setup' as const } }] : []),
        ...[...prompts.values()].map((p): Notice => ({ id: p.id, at: p.at, kind: 'error', text: p.text, action: { label: 'Set up', path: `/api/driver/prompts/${encodeURIComponent(p.id)}` } })),
      ];
      // A failed AI test that only says Claude Code is missing repeats the check notice: one cause, one notice. @req FR:reactor/sweep-driver/signin.notice
      const aiMissing = !!aiNotice0 && checks.some((c) => c.id === 'claude') && /not installed|not found|ENOENT/i.test(aiText0);
      const aiNotice = aiSign || aiMissing ? undefined : aiNotice0;
      if (signNotice) blockNotices.push(signNotice);
      // A notice never repeats: the same id updates the entry in its place. @req FR:reactor/sweep-driver/notice.once
      // A cloud run that a late result ended clears its notice, and the notice shows as resolved. @req FR:reactor/sweep-driver/cloud.track.reconcile
      for (const id of [...runNotices.keys()]) if (id.startsWith('local:') && d.registry.get(id.slice(6))?.status === 'done') { runNotices.delete(id); offers.delete(id.slice(6)); }
      const byId = new Map<string, Notice>();
      // Each notice carries its group, kept the same for the life of its id, so a resolved notice lands in the same group. @req FR:reactor/sweep-driver/notice.group
      for (const n0 of [aiNotice, ...blockNotices, ...(d.notices?.() ?? []), ...runNotices.values()]) {
        if (!n0) continue;
        let g = groups.get(n0.id);
        if (!n0.group && !g) {
          g = groupOfNotice(n0, { key: details.get(n0.id)?.key ?? (n0.id.startsWith('local:') ? d.registry.get(n0.id.slice(6))?.key : undefined), names: d.values()['queue.names'] });
          groups.set(n0.id, g);
          for (const k of groups.keys()) { if (groups.size <= 200) break; groups.delete(k); }
        }
        const whole = PERSISTENT.test(n0.id) ? { persistent: true } : {};
        const out = { ...(n0.group ? n0 : { ...n0, ...g! }), ...whole };
        // Every notice obeys the tone and action rules; a test fails on one that does not. @req FR:reactor/board-page/notify.tone
        if (process.env.NODE_ENV === 'test') { const bad = noticeRuleProblem(out); if (bad) throw new Error(`Notice ${out.id} ${bad}`); }
        byId.set(n0.id, out);
      }
      const notices = [...byId.values()];
      // A notice whose cause cleared stays as resolved, with what fixed it. @req FR:reactor/sweep-driver/block.resolve @req FR:reactor/sweep-driver/block.resolve.outcome
      noticeLog.observe(notices.map((n) => ({ notice: n, outcome: outcomeOf(n, checks.map((c) => c.id), prompts) })));
      const resolved = noticeLog.resolved();
      // The first cause, for the red mark of Notifications; it clears with its cause. @req FR:reactor/sweep-driver/block.flag @req FR:reactor/sweep-driver/block.flag.clear
      const firstPrompt = [...prompts.values()][0];
      const blockedBy = (sysSign ? undefined : tripped) ?? checkText ?? (signNotice ? signNotice.text : undefined) ?? ai ?? firstPrompt?.text;
      const blockedNotice = tripped && !sysSign ? (sys?.code === 'network' ? 'network' : 'breaker') : checkText ? 'check' : signNotice ? 'signin' : ai ? aiNotice?.id : firstPrompt?.id;
      // @req FR:reactor/sweep-driver/governor.cause
      const causes = d.governor.causes(usage(), used);
      const cause = causes[0];
      const on = enabled();
      const verify = d.verifier?.view();
      const fly = flyoutData();
      const holdCause = netDown() ? { code: 'network' as const, text: 'No network. Reactor retries when it is back.' } : sys && holding() ? { code: sys.code ?? 'other' as const, text: sys.reason } : undefined;
      return { ...(holdCause ? { holdCause } : {}), flyout: fly, scoped: capacityOf(fly), ...(saving ? { stopping: { left: saving.filter((e) => entries.get(e.runId) === e).length } } : {}), enabled: on, state: s, ...(quitView ? { quit: quitView } : {}), ...(d.board || d.auto ? { queue: queueNow() } : {}), ...(draining ? { draining: { left: d.registry.active().filter((r) => r.backend !== 'cloud').length } } : {}), ...(block ? { block } : {}), cloudDir: { path: cloudRoot(d.values()), default: defaultCloudDir(), custom: cloudRoot(d.values()) !== defaultCloudDir() }, ...(quota ? { quota: { ...quota, severity: quota.severity ?? 'warn' } } : {}), ...(gh ? { github: gh } : {}), ...(!on && !!signInOf(checks, ai ?? (sysSign ? sys!.reason : undefined)).signIn && aiQueuedN() ? { aiQueued: aiQueuedN() } : {}), ...signInOf(checks, ai ?? (sysSign ? sys!.reason : undefined)), ...(s === 'waiting' ? { hold, ...(held ? { reason: held } : {}) } : s === 'paused' ? { pausedBy: by, ...(why ? { reason: why, ...(trip ? { trip } : {}) } : {}) } : {}), capacity: d.governor.capacity(usage()), aiActions: aiActionsOf(d.check?.(), d.verifier?.proof()), ...(verify ? { verify } : {}), ...(cleaned.length ? { cleaned: cleaned.map((c) => ({ ...c, when: whenOf(c.at) })) } : {}), ...(cause ? { cause, causes } : {}), history: d.governor.history(), events: d.governor.events(), ...(notices.length ? { notices } : {}), ...(resolved.length ? { resolved } : {}), ...(blockedBy ? { blocked: { reason: blockedBy, ...(blockedNotice ? { notice: blockedNotice } : {}) } } : {}), ...(prompts.size ? { prompts: [...prompts.values()] } : {}), ...(notes.length ? { notes: notes.map((n) => ({ ...n, when: whenOf(n.at) })) } : {}), ...(waitingAuto() ? { autoWaiting: waitingAuto() } : {}), ...(parked.length ? { parked } : {}), ...agentView(), ...sessionsView() };
    },
    note: addNote,
    record,
    strays(list) {
      const on = new Set(list.map((x) => `stray:${x.key.toLowerCase()}`));
      // A comment with only a file name is a Needs decision row; Assist has an AI session post the real result. @req FR:reactor/sweep-driver/decision.stray
      if (d.decisions) {
        for (const x of d.decisions.list()) if (x.kind === 'stray-comment' && !on.has(`stray:${x.key.toLowerCase()}`)) d.decisions.clear(x.key);
        for (const x of list) {
          if (d.decisions.list().some((o) => o.key.toLowerCase() === x.key.toLowerCase())) continue;
          const label = prLabel(x.key, d.values()['queue.names']);
          d.decisions.raise({ key: x.key, kind: 'stray-comment', tag: 'Missing result', ask: `Post the result of the cloud session on ${label}`, problem: `A cloud session left a comment on ${label} that holds only a file name and no result.${x.url ? ` Session: ${x.url}` : ''}`, proposal: 'Reactor runs an AI session that redoes the work and posts the result when you run Assist on this PR.', task: STRAY_TASK });
          details.set(`stray:${x.key.toLowerCase()}`, { key: x.key, output: 'The comment text is a path such as @/tmp/report.md. The session posted the path and not the file. Reactor does not edit the comment.' });
        }
        for (const id of [...runNotices.keys()]) if (id.startsWith('stray:')) runNotices.delete(id);
        emit();
        return;
      }
      for (const id of [...runNotices.keys()]) if (id.startsWith('stray:') && !on.has(id)) runNotices.delete(id);
      for (const x of list) {
        const id = `stray:${x.key.toLowerCase()}`;
        if (runNotices.has(id)) continue;
        runNotices.set(id, { id, at: new Date(clock.now()).toISOString(), kind: 'info', text: prNotice(prLabel(x.key, d.values()['queue.names']), 'Cloud session left no result.'), details: { explain: `A cloud session left a comment on ${prLabel(x.key, d.values()['queue.names'])} that holds only a file name and no result.`, runLog: false }, action: { label: 'Open details', open: 'details' } });
        details.set(id, { key: x.key, output: 'The comment text is a path such as @/tmp/report.md. The session posted the path and not the file. Reactor does not edit the comment.' });
      }
      emit();
    },
    runtimeChange,
    prompt: (id) => prompts.get(id.toLowerCase()),
    setupStarted(id) { const p = prompts.get(id.toLowerCase()); if (p && !p.started) { prompts.set(p.id, { ...p, started: true }); log('driver.setup.start', { repo: p.repo }); emit(); } },
    runLocal(runId) {
      const w = offers.get(runId);
      if (!w) return undefined;
      offers.delete(runId);
      noticeLog.hint(`local:${runId}`, OUTCOME.runLocal);
      runNotices.delete(`local:${runId}`);
      if (d.decisions?.list().some((x) => x.kind === 'cloud-stopped' && x.key.toLowerCase() === w.key.toLowerCase())) d.decisions.clear(w.key);
      log('driver.local', { key: w.key, request: w.id, run: runId });
      let out: DispatchRequest | { comment: string } | undefined;
      // A saved comment runs again here; any other action goes back as a request that names this Mac.
      if (w.kind === 'comment') { halted.delete(w.id); localIds.add(w.id); save(); out = { comment: w.id }; }
      else if (w.kind !== 'update-status' && d.dispatcher.dispatch) out = d.dispatcher.dispatch({ key: w.key, kind: w.kind, repoClass: w.repoClass, ...(w.command ? { command: w.command } : {}), runIn: 'local' });
      emit();
      api.poke();
      return out;
    },
    drain(on) { if (draining === on) return; draining = on; log(on ? 'driver.drain' : 'driver.drain.off', {}); emit(); },
    draining: () => draining,
    autoOn: () => enabled(),
    setQuit(s) { if (JSON.stringify(s) === JSON.stringify(quitView)) return; quitView = s; emit(); },
    quitAction(a) { if (!quitView && !draining) return false; api.onQuitAction?.(a); return true; },
    pause() { paused = true; by = 'owner'; why = ''; trip = undefined; save(); log('driver.pause', {}); emit(); },
    resume() {
      // @req FR:reactor/sweep-driver/breaker.resume.audit
      log('driver.resume', {});
      paused = false; why = ''; trip = undefined; save(); emit(); void api.tick();
    },
    resolveNotice(id, outcome) { noticeLog.hint(id, outcome); },
    noticeDetail(id) {
      const v = api.view();
      const n = [...(v.notices ?? []), ...(v.resolved ?? [])].find((x) => x.id === id);
      if (!n) return undefined;
      const x = details.get(id);
      // The PR or the repo the notice is about, from its details, its id, or its run. @req FR:reactor/sweep-driver/notice.details
      const run = n.id.startsWith('local:') ? d.registry.get(n.id.slice(6)) : undefined;
      const key = x?.key ?? run?.key ?? (n.id.startsWith('status:') ? n.id.slice(7) : undefined);
      const repoId = key ? key.slice(0, key.includes('#') ? key.indexOf('#') : undefined) : /^(setup|catalyst):/.test(n.id) ? n.id.slice(n.id.indexOf(':') + 1) : undefined;
      const num = key?.includes('#') ? key.slice(key.indexOf('#') + 1) : '';
      const title = key ? d.titleOf?.(key) : undefined;
      const when = whenOf(n.at);
      return {
        ...n, when,
        ...(key?.includes('#') ? { key, label: prLabel(key, d.values()['queue.names']), url: `https://github.com/${repoId}/pull/${num}` } : {}),
        ...(repoId ? { repo: repoId, repoName: repoLabel(repoId, d.values()['queue.names']), repoUrl: `https://github.com/${repoId}` } : {}),
        ...(title ? { title } : {}),
        ...(run?.url ? { session: run.url } : {}),
        ...(x?.output ? { output: x.output } : {}),
      };
    },
    /** Lets the AI try again the work a notice is about: clears its cooldown and its park. @req FR:reactor/board-page/notify.details.flyout */
    raise(n) { runNotices.set(n.id, { id: n.id, at: new Date(clock.now()).toISOString(), kind: n.kind ?? 'warning', text: n.text, details: { explain: n.explain, ...(n.tried ? { tried: n.tried } : {}) }, fix: n.explain, action: { label: 'See details', open: 'details' } }); emit(); },
    retryNotice(id) { const k = details.get(id)?.key; if (!k) return false; api.clearWait(k); return true; },
    questionView: (id) => d.decisions?.byId?.(id)?.set,
    questionDraft: (id, answers) => d.decisions?.draft?.(id, answers) ?? false,
    async questionAnswer(id, answers, opts) {
      const f = d.decisions?.byId?.(id);
      if (!f) return { status: 404, message: 'This question is gone.' };
      // A second submit finds the first comment and posts none. @req FR:reactor/decisions/submit.comment.once
      if (f.set.state === 'answered') return { status: 200, posted: false, ...(f.set.commentUrl ? { commentUrl: f.set.commentUrl } : {}) };
      if (f.set.state && f.set.state !== 'open') return { status: 409, message: 'This question is closed.' };
      const bad = answerProblem(f.set, answers);
      if (bad) return { status: 400, message: bad };
      if (!d.postComment) return { status: 503, message: 'Reactor cannot post to GitHub now.' };
      try { await d.postComment(f.key, answerComment(REACTOR_PREFIX, f.set, answers, !!opts?.stale)); }
      catch (e) { return { status: 502, message: `Reactor could not post the answer: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` }; }
      const [repo = '', n = ''] = f.key.split('#');
      const url = `https://github.com/${repo}/pull/${n}`;
      d.decisions!.close!(id, 'answered', url);
      // The AI goes on with the answer. @req FR:reactor/decisions/submit.resume
      const dec = d.decisions!.list().find((x) => x.set?.id === id);
      const text = f.set.questions.map((q) => { const a = answers.find((x) => x.question === q.id); return `${q.question} ${[...(a?.options ?? []), a?.other?.trim(), a?.note?.trim() ? `(${a.note.trim()})` : ''].filter(Boolean).join('; ')}`; }).join(' ');
      resolves.set(f.key.toLowerCase(), { key: f.key, files: dec?.files ?? [], repoClass: 'other', at: new Date(clock.now()).toISOString(), answer: text });
      record({ key: f.key, kind: 'action', action: 'answer', what: `Answered the question of the AI: ${f.set.questions.map((q) => q.header).join(', ')}`, outcome: 'done', cause: [...new Set(answers.flatMap((a) => a.options))].join(', ') || 'A written answer' });
      emit();
      api.poke();
      return { status: 200, posted: true, commentUrl: url };
    },
    questionDismiss(id) {
      const f = d.decisions?.byId?.(id);
      if (!f || !d.decisions?.close?.(id, 'dismissed')) return false;
      record({ key: f.key, kind: 'action', action: 'dismiss', what: 'Dismissed the question of the AI', outcome: 'done' });
      emit();
      return true;
    },
    paused: () => paused,
    release(key) {
      const k = key.toLowerCase();
      resolves.delete(k);
      reruns.delete(k);
      for (const r of d.dispatcher.list()) if (r.key.toLowerCase() === k && (r.status === 'queued' || r.status === 'claimed')) d.dispatcher.cancel?.(r.key, r.kind);
      let stopped = 0;
      for (const e of inflight.values()) if (e.key.toLowerCase() === k && !e.ac.signal.aborted) { e.why = 'cancel'; e.ac.abort(); stopped++; }
      log('driver.release', { key, stopped });
      emit();
    },
    cancel(runId, opts) {
      const run = d.registry.get(runId);
      const e = entries.get(runId);
      // Save and stop asks the run to end with a report; a run that takes no message stops as Stop does.
      if (opts?.save && e?.live?.open() && e.live.send(SAVE_STOP_PROMPT)) { log('driver.savestop', { key: e.key, run: runId }); return run ? d.registry.get(runId) : undefined; }
      if (e && !e.ac.signal.aborted) { e.why = 'cancel'; e.ac.abort(); }
      return run ? d.registry.get(runId) : undefined;
    },
    async stopServer(pid) {
      const s = serversNow().find((x) => x.pid === pid);
      if (!s) return { ok: false, reason: 'No such server.' };
      if (!s.stoppable) return { ok: false, reason: 'This server was not started by Reactor, so Reactor does not stop it.' };
      if (!d.killServer) return { ok: false, reason: 'Stopping a server is not available here.' };
      try { d.killServer(pid); } catch (x) { return { ok: false, reason: x instanceof Error ? x.message : String(x) }; }
      log('driver.server-stop', { pid, key: s.key });
      addNote({ key: s.key ?? 'servers', kind: 'config', level: 'info', text: `Stopped the server${s.port ? ` on port ${s.port}` : ''}${s.key ? ` for ${prLabel(s.key, d.values()['queue.names'])}` : ''}.`, by: 'owner' });
      return { ok: true };
    },
    async stopAll(mode) {
      endSweep();
      if (!paused) api.pause();
      const results: StopResult[] = [];
      const waiting: Entry[] = [];
      const stop = (e: Entry | undefined, r: Run) => { if (e && !e.ac.signal.aborted) { e.why = 'cancel'; e.ac.abort(); } };
      for (const r of d.registry.active()) {
        // A cloud session has no process here and takes no message from here. @req FR:reactor/sweep-driver/stop.all.cloud
        if (r.backend === CLOUD_BACKEND) { results.push({ id: r.id, key: r.key, result: 'not-stopped', reason: 'A cloud session cannot be messaged or stopped from here. Stop it in Claude.' }); continue; }
        const e = entries.get(r.id);
        if (mode === 'force') {
          stop(e, r);
          try { d.kill?.(r); } catch (x) { log('driver.failure', { run: r.id, error: x instanceof Error ? x.message : String(x) }); }
          if (!e) d.registry.finish(r.id, 'cancelled');
          results.push({ id: r.id, key: r.key, result: 'stopped' });
        } else if (e?.live?.open() && e.live.send(SAVE_STOP_PROMPT)) { waiting.push(e); log('driver.savestop', { key: e.key, run: r.id }); }
        else { stop(e, r); if (!e) d.registry.finish(r.id, 'cancelled'); results.push({ id: r.id, key: r.key, result: 'stopped', reason: 'It takes no message, so it stopped at once.' }); }
      }
      // Each run that took the message gets time to save; then what is left stops. @req FR:reactor/sweep-driver/stop.all.save
      if (waiting.length) {
        let timer: (() => void) | undefined;
        saving = waiting; emit();
        const late = new Promise<void>((ok) => { timer = clock.after(ok, d.saveWaitMs ?? SAVE_WAIT_MS); });
        await Promise.race([Promise.all(waiting.map((e) => e.done)), late]);
        timer?.();
        saving = undefined;
        for (const e of waiting) {
          const key = e.key;
          const still = entries.get(e.runId) === e;
          if (still) stop(e, d.registry.get(e.runId)!);
          const status = d.registry.get(e.runId)?.status;
          results.push(still ? { id: e.runId, key, result: 'stopped', reason: 'It did not finish saving in time, so it stopped.' } : { id: e.runId, key, result: status === 'done' ? 'saved' : 'stopped', ...(status === 'done' ? {} : { reason: 'It ended without a saved report.' }) });
        }
      }
      const count = (x: StopResult['result']) => results.filter((r) => r.result === x).length;
      const text = mode === 'save' ? `You chose Stop and save: ${count('saved')} saved, ${count('stopped')} stopped, ${count('not-stopped')} not stopped.` : `You chose Force stop: ${count('stopped')} stopped, ${count('not-stopped')} not stopped.`;
      addNote({ key: mode === 'save' ? 'stop-and-save' : 'force-stop', kind: 'config', level: count('not-stopped') ? 'warning' : 'info', text, by: 'owner', items: results.map((r) => `${prLabel(r.key, d.values()['queue.names'])}: ${r.result === 'not-stopped' ? 'not stopped' : r.result}${r.reason ? `. ${r.reason}` : ''}`) });
      log(mode === 'save' ? 'driver.stop-save' : 'driver.force-stop', { saved: count('saved'), stopped: count('stopped'), notStopped: count('not-stopped') });
      return { mode, results };
    },
    quick() { quickNow++; emit(); let done = false; return () => { if (done) return; done = true; quickNow = Math.max(0, quickNow - 1); emit(); }; },
    clearWait(key) {
      const k = key.toLowerCase();
      for (const id of [...cancelledAt.keys()]) if (id.toLowerCase().includes(k)) cancelledAt.delete(id);
      for (const id of [...failedAt.keys()]) if (id.toLowerCase().includes(k)) failedAt.delete(id);
      gaveUp.delete(k);
      d.auto?.reset?.(key);
      api.poke();
    },
    whenIdle(signal) {
      return new Promise<boolean>((ok) => {
        const started = clock.now();
        const look = () => {
          if (signal?.aborted || stopped || clock.now() - started > 30 * 60_000) { ok(false); return; }
          if (!pending().length && !d.registry.active().length) { ok(true); return; }
          clock.after(look, 30_000);
        };
        look();
      });
    },
    async rebuildQueue() {
      // The marks of what a run handled stay: clearing them would turn every quiet PR into work. @req FR:reactor/sweep-driver/queue.one
      d.auto?.reset?.(undefined, { keepHandled: true });
      cancelledAt.clear();
      failedAt.clear();
      gaveUp.clear();
      repeats.clear();
      save();
      for (const r of resolves.values()) delete r.notBefore;
      await d.readBoard?.().catch(() => undefined);
      record({ key: 'queue', kind: 'action', action: 'rebuild-queue', what: 'Rebuild queue', outcome: 'done' });
      emit();
      api.poke();
    },
    async removeWip(key) {
      if (!d.wip) return { ok: false, reason: 'Reactor has no WIP label to remove.' };
      try { await d.wip.drop(key); runNotices.delete(`wip:${key.toLowerCase()}`); details.delete(`wip:${key.toLowerCase()}`); for (const r of d.registry.list()) if (r.key.toLowerCase() === key.toLowerCase() && r.wip) d.registry.update(r.id, { wip: '' }); emit(); return { ok: true }; } catch (x) { return { ok: false, reason: x instanceof Error ? x.message : String(x) }; }
    },
    onPass(fn) { passFn = fn; },
    async sweepNow() {
      if (!enabled() || paused || draining) return false;
      // The sweep shows as running from the click, and the answer does not wait for it. @req FR:reactor/sweep-driver/sweep.state
      const id = ++sweepId;
      sweeping = true;
      const repos = new Set((d.board?.()?.rows ?? []).map((x) => x.repo)).size;
      sweepPhase = { kind: 'read', text: repos ? `Reading ${repos} repos…` : 'Reading repos…' };
      emit();
      void (async () => {
        // A stop or pause bumps the id: the read keeps its cache, and nothing after it starts. @req FR:reactor/sweep-driver/sweep.cancel
        const live = () => id === sweepId;
        try {
          await d.readBoard?.().catch(() => undefined);
          if (!live()) return;
          sweepPhase = { kind: 'find', text: 'Finding new work…' }; emit();
          await d.auto?.runNow?.();
          passed();
          if (!live()) return;
          override = { left: pending().length, at: clock.now() };
          const last = d.auto?.sweep?.().last;
          const work = pending().length + d.registry.active().filter(isAiRun).length;
          sweepPhase = { kind: 'found', text: `Found ${last?.changed ?? 0} PRs, ${last?.queued ?? work} queued` }; emit();
          if (work > 0) { sweepPhase = { kind: 'queue', total: work }; emit(); return; }
        } catch (x) { log('driver.failure', { error: x instanceof Error ? x.message : String(x) }); }
        if (live()) endSweep();
        emit(); api.poke();
      })();
      return true;
    },
    /** Finish current work, then stop: nothing new starts, the sweep step ends, and running work ends by itself. @req FR:reactor/sweep-driver/stop.finish */
    stopFinish() { endSweep(); api.pause(); },
    canSaveStop: (runId) => !!entries.get(runId)?.live?.open(),
    clearFailed: () => d.registry.clearFailed(),
    snapshot() { return logQueue(true); },
    /** The work Reactor does or will do, by PR, for Queued for AI. @req FR:reactor/sweep-driver/queued.subs */
    work() { return queueNow().items.filter((i) => i.sub).map((i) => ({ key: i.key, ...(i.sub ? { sub: i.sub } : {}), kind: i.kind, ...(i.why ? { why: i.why } : {}), ...(i.rank ? { rank: i.rank } : {}), ...(i.origin ? { origin: i.origin } : {}), ...(i.since ? { since: i.since } : {}), ...(i.nextReason ? { nextReason: i.nextReason } : {}), ...(i.autopilot ? { autopilot: true, approved: !!i.approved } : {}) })); },
    async desktop(runId) {
      if (!d.desktop) return { ok: false, status: 409, message: 'Claude Desktop cannot be opened from here.' };
      const r = await d.desktop.open(d.registry.list().find((x) => x.id === runId));
      if (r.ok) log('driver.desktop', { run: runId, restored: r.restored });
      return r;
    },
    async usage(top) {
      if (!d.sampler.usage) return UNREADABLE;
      const n = Number.isInteger(top) && top! >= 1 && top! <= 10 ? top! : TOP_ON_ASK;
      // The top 3, a count of the others, and the Reactor group after them when it is not among them. @req FR:reactor/sweep-driver/governor.top.reactor
      let u: Usage;
      try { u = await d.sampler.usage({ ...query(d.registry.active().filter((r) => r.pid !== undefined), n), withReactor: true }); } catch { u = UNREADABLE; }
      // The parts of Reactor and its caches. @req FR:reactor/sweep-driver/memory
      let reactor: ReturnType<Memory['view']> | undefined;
      try { reactor = d.memory?.view(); } catch { reactor = undefined; }
      return reactor ? { ...u, reactor } : u;
    },
    runs: () => d.registry.list(),
    caches(sized = false) {
      const out = [...details.values()].reduce((a, x) => a + (x.output?.length ?? 0), 0);
      return [
        { name: 'History notes', entries: notes.length, ...(notes.length ? { approxMB: approxMB(notes)! } : {}) },
        { name: 'Notices', entries: runNotices.size },
        { name: 'Run output', entries: details.size, approxMB: Math.round((out * 2 / 1048576) * 10) / 10 },
        { name: 'Runs', entries: d.registry.list().length, ...(sized ? { approxMB: approxMB(d.registry.list()) ?? 0 } : {}) },
        { name: 'Dispatch records', entries: d.dispatcher.list().length, ...(sized ? { approxMB: approxMB(d.dispatcher.list()) ?? 0 } : {}) },
        { name: 'Retry counts', entries: tries.size },
        { name: 'Run-locally offers', entries: offers.size },
        { name: 'Cleanups', entries: cleaned.length },
        { name: 'Parked PRs', entries: d.auto?.parked?.().length ?? 0 },
      ];
    },
    subscribe(fn) {
      subs.add(fn);
      const offs = [d.registry.subscribe(fn), d.governor.subscribe(fn)];
      return () => { subs.delete(fn); for (const o of offs) o(); };
    },
    async idle() { while (inflight.size) await Promise.all([...inflight.values()].map((e) => e.done)); },
  };
  return api;
}
