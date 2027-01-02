/**
 * The interface of the sweep driver: its clock, its edges, and what it answers.
 */
import type { PrSavedComment, QueueList } from '@xerilium/catalyst-queue/schema';
import type { AgentDispatcher } from '../dispatch';
import { reactorPath } from '../userdir';
import type { ContextStore } from './context';
import { type Work, type SweepExecutor } from './executor';
import type { Governor } from './governor';
import type { ChatSeam } from './types';
import type { Preflight } from './preflight';
import type { Registry } from './registry';
import type { Sampler } from './sampler';
import type { Verifier } from './verify';
import { type Scheduler } from './scheduler';
import type { Decisions } from '../decisions';
import { type LiveSteps } from './steps';
import { type Memory } from './memory';
import { type DispatchRequest } from '@xerilium/catalyst-queue/schema';
import type { RuntimeChange } from '@xerilium/catalyst-queue/poll';
import { type HistoryEntry, type Cleanup, type DriverView, type Note, type Notice, type NoticeDetail, type LiveServerRow, type Prompt, type Session, type Workspace, type Run, type StopReport, type Usage, type CacheStat } from './types';
import type { RunHandle } from './runner';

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
  dispatcher: Pick<AgentDispatcher, 'list' | 'claim' | 'finish' | 'reclaim' | 'release'> & Partial<Pick<AgentDispatcher, 'cancel' | 'note' | 'trail'>> & Partial<Pick<AgentDispatcher, 'dispatch' | 'markChained'>>;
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
  wip?: { label(): string; /** Whether the PR has the label; a read that never adds it, for a status update. @req FR:reactor/sweep-driver/wip.held.status */ has?(key: string): Promise<boolean>; ensure(key: string): Promise<{ added: boolean }>; /** Creates the label in a repo, on the owner's click. */ create?(repo: string): Promise<void>; drop(key: string): Promise<void> };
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
  followups?: Pick<import('../followups').Followups, 'pending' | 'tick' | 'started' | 'resumed' | 'ended' | 'report'>;
  /** Resolves the review threads an agent answered. @req FR:reactor/sweep-driver/resolve.threads */
  resolver?: { tick(record: (e: HistoryEntry) => void): Promise<number> };
  /** PR-to-PR dependencies: one pass per look, and the PRs that others wait on. @req FR:reactor/sweep-driver/depends */
  dependents?: { tick(record: (e: HistoryEntry) => void): Promise<void>; unblocks(key: string): string[]; fromAi?(key: string, refs: { repo: string; number: number }[]): void };
  /** Removes the requests and comments that no longer apply, and answers them. @req FR:reactor/sweep-driver/clean.tick */
  clean?: () => Promise<Cleanup[]>;
  /** The status updates due now, as `update-status` work with the id `status:{key}`; `started` begins the cooldown of the PR. @req FR:reactor/sweep-driver/status.run */
  status?: { pending(): Work[]; started(key: string): void; block?(key: string): void; blocked?(key: string): boolean };
  /** The sessions no process list shows, such as cloud runs. @req FR:reactor/sweep-driver/cloud.track.link */
  otherSessions?: () => Session[];
  /** The PR title of a board row, by `owner/repo#n`. @req FR:reactor/sweep-driver/registry.record.pr */
  /** Runs the failed jobs of a workflow run of a PR again. @req FR:reactor/sweep-driver/checks.rerun */
  rerunJobs?: (key: string, run: string) => Promise<void>;
  titleOf?: (key: string) => string | undefined;
  /** The worktrees root, its worktrees and branches, and its disk use, read at each sample. @req FR:reactor/sweep-driver/view.workspace */
  workspace?: () => Promise<Workspace>;
  /** Removes the worktrees nobody needs, a bounded batch at a time; the settings action Clean up now. @req FR:reactor/sweep-driver/run.worktree.clean */
  /** Holds the folder of an adopted run until the run ends. @req FR:reactor/sweep-driver/run.worktree.lock */
  holdFolder?: (cwd: string) => () => void;
  cleanWorktrees?: (limit: number) => Promise<{ worktrees: number; kept?: number }>;
  /** Opens the session of a run in Claude Desktop. @req FR:reactor/sweep-driver/talk.desktop */
  desktop?: { open(run: Run | undefined): Promise<import('./desktop').DesktopResult> };
  /** The last board read, with no new read. @req FR:reactor/sweep-driver/snapshot.counts */
  board?: () => QueueList | undefined;
  /** The Auto-sweep worklist: items with the id `auto:{key}`, started with no request. @req FR:reactor/sweep-driver/auto.worklist */
  auto?: Pick<Scheduler, 'pending' | 'explain' | 'place' | 'started' | 'ended' | 'parked' | 'handled' | 'nextAt' | 'runNow' | 'sweep' | 'reset'> & { fill?: Scheduler['fill'] };
  /** The live-test servers, as the live module reports them. @req FR:reactor/sweep-driver/flyout.servers */
  liveServers?: () => { key: string; state: LiveServerRow['state']; url?: string; note?: string; steps?: string[]; startedAt?: string }[];
  /** Reads every repo again, for Run now. @req FR:reactor/sweep-driver/sweep.now */
  readBoard?: () => Promise<unknown>;
  /** What a Loop needs of the PR: read it again, add Autopilot after a clean loop, and clear its saved action. @req FR:reactor/actions/loop.autopilot */
  /** The usual CI run time of a repo, in ms, once learned. @req FR:reactor/sweep-driver/merge.waits.watch */
  ciTime?: (repo: string) => number | undefined;
  loop?: { reread(key: string): Promise<void>; autopilot(key: string): Promise<void>; clear?(key: string): void };
  /** What Reactor itself uses, for the usage on request; sampled once a minute. @req FR:reactor/sweep-driver/memory */
  memory?: Pick<Memory, 'view' | 'sample'>;
  /** The PR context: read before a run, written after it. @req FR:reactor/sweep-driver/context.seam */
  context?: Pick<ContextStore, 'load' | 'save'>;
  /** The decisions Reactor raises on a PR, answered by the owner's normal action. @req FR:reactor/decisions/card.retired.own */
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
  /** Hands the answer of the owner to the waiting tool call of a chat. @req FR:reactor/chat/ask.decision */
  /** Runs an action Tori proposed, once the owner confirmed it. @req FR:reactor/chat/tori.propose */
  confirmTori?: (t: NonNullable<import('@xerilium/catalyst-queue/question').QuestionSet['tori']>) => Promise<{ ok: boolean; message: string }>;
  answerChat?: (chatId: string, askId: string, r: { answers: Record<string, string> } | { declined: true }) => Promise<{ ok: boolean; message?: string }>;
  decisions?: Pick<Decisions, 'raise' | 'open' | 'answer' | 'reopen' | 'clear' | 'list' | 'takeLegacy' | 'pendingWork' | 'done' | 'restate' | 'clearWork'> & Partial<Pick<Decisions, 'byId' | 'draft' | 'close'>>;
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
  /** Why the merge step of a PR last did not merge. @req FR:reactor/chat/tori.why */
  mergeWhy(key: string): string | undefined;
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
  /** A failed read of GitHub that names a cause (a refused sign-in, no network, a full disk) holds new runs like a failed run would; any other text is ignored. @req FR:reactor/sweep-driver/breaker.fatal.github-signin */
  cause(error: string, source?: 'read' | 'write'): void;
  /** A read of GitHub worked: lifts the hold that a read set, and no other. */
  clearCause(source?: 'read' | 'write'): void;
  /** Starts the waiting requests over a wait for memory, once for each. @req FR:reactor/sweep-driver/run.now.load */
  startAnyway(): void;
  /** The requests of one PR, the last eight, each with the states it went through and why. @req FR:reactor/sweep-driver/request.trail */
  requests(key: string): Array<{ id: string; kind: string; status: string; at: string; trail: Array<{ at: string; state: string; reason?: string }> }>;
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
  /** The activity feed of one PR for its chat. @req FR:reactor/chat/activity.feed */
  activity(key: string, since?: string): import('./activity').ActivityEvent[];
  /** Whether a sweep reads now. It builds no view. */
  sweeping(): boolean;
  /** Auto-sweep is on and not paused, so the computer should stay awake. @req FR:reactor/app/host.awake */
  keepAwake(): boolean;
  /** Whether Auto-sweep is on. */
  autoOn(): boolean;
  /** Sets what the page shows of the quit that waits for the owner; undefined clears it. @req FR:reactor/sweep-driver/run.stop.quit.settle */
  setQuit(s: DriverView['quit']): void;
  /** The owner's answer to that: set by the shell. Answers false when no quit waits. @req FR:reactor/sweep-driver/run.stop.quit.actions */
  quitAction(a: 'now' | 'cancel' | 'snooze'): boolean;
  onQuitAction?: (a: 'now' | 'cancel' | 'snooze') => void;
  /** Stops one run; with `save`, it asks the run to save its work and stop, when the run takes a message. Answers it, or undefined when there is none. @req FR:reactor/sweep-driver/live.savestop */
  cancel(runId: string, opts?: { save?: boolean }): Run | undefined;
  /** Lets go of a PR the owner handed off: stops its runs as Stop does, and drops its queued work. @req FR:reactor/sweep-driver/handoff.hold */
  release(key: string): void;
  /** Stops every run Reactor started: `save` asks each local run to save and stop, then stops what is left after a wait; `force` kills their process trees. Pauses the driver first. @req FR:reactor/sweep-driver/stop.all */
  stopAll(mode: 'save' | 'force'): Promise<StopReport>;
  /** Stops one server that Reactor started; never one outside Reactor. @req FR:reactor/sweep-driver/servers.stop */
  stopServer(pid: number): Promise<{ ok: boolean; reason?: string }>;
  /** Marks a click that takes time as running until the returned function is called. @req FR:reactor/sweep-driver/flyout.quick */
  quick(): () => void;
  /** Takes the WIP label that Reactor added off a PR, after a failed removal. @req FR:reactor/sweep-driver/wip.stale */
  /** Creates the WIP label in a repo, on the owner's click. @req FR:reactor/sweep-driver/wip.nolabel.add */
  addWipLabel(repo: string): Promise<void>;
  removeWip(key: string): Promise<{ ok: boolean; reason?: string }>;
  /** Calls `fn` after each pass of the sweep: the worklist fill of Auto-sweep, and a manual sweep. @req FR:reactor/tori/run.sweep */
  onPass(fn: () => void | Promise<void>): void;
  /** Reads every repo and runs a look now; false while Auto-sweep is off or paused. @req FR:reactor/sweep-driver/sweep.now */
  sweepNow(view?: string[]): Promise<boolean>;
  /** Pauses and ends the sweep step; running work finishes and nothing is lost. @req FR:reactor/sweep-driver/stop.finish */
  stopFinish(): void;
  /** Clears the cooldown and the park of the work of a PR, so it may start again. @req FR:reactor/sweep-driver/doctor.fix.set */
  clearWait(key: string): void;
  /** Waits until no work waits and none runs; false when the wait ends first. The doctor session takes a slot only then. @req FR:reactor/sweep-driver/doctor.slot */
  whenIdle(signal?: AbortSignal): Promise<boolean>;
  /** Clears the parked, handled, and idle marks and the cooldowns, reads the board once, and writes one History entry; owner click only. @req FR:reactor/sweep-driver/queue.rebuild */
  /** A Refresh of the list: queues found work and ends the short waits. */
  refreshQueue(): Promise<void>;
  /** The owner refreshed one PR: try its merge again. @req FR:reactor/sweep-driver/merge.ready.refresh.one */
  retryMerge(key: string, before?: string): void;
  /** What the board shows of a PR, to tell whether a Refresh changed it. */
  rowPrint(key: string): string;
  rebuildQueue(): Promise<void>;
  /** Runs the status update of one PR again, once. @req FR:reactor/sweep-driver/decision.retry */
  /** Runs again the action of a blocked row; false when there is none. @req FR:reactor/decisions/card.restate */
  retryBlocked(key: string): boolean;
  retryStatus(key: string): void;
  /** Clean up now: removes up to 100 worktrees nobody needs and writes one History entry. @req FR:reactor/sweep-driver/run.worktree.clean */
  cleanWorktrees(): Promise<{ worktrees: number; kept: number }>;
  /** True while Save and stop can reach the run. @req FR:reactor/sweep-driver/live.savestop */
  canSaveStop(runId: string): boolean;
  /** Removes the failed runs from the registry. Answers how many. @req FR:reactor/sweep-driver/monitor.clear */
  clearFailed(): number;
  /** What uses the machine now, read on request with the top 8. @req FR:reactor/sweep-driver/governor.top.@http */
  /** The queue now, and a `driver.snapshot` line in the log. @req FR:reactor/sweep-driver/snapshot.log */
  snapshot(): import('./types').QueueSnapshot;
  /** The work Reactor does or will do, one entry for each piece, with its subgroup of Queued for AI. @req FR:reactor/sweep-driver/queued.subs */
  work(): Array<{ key: string; sub?: import('@xerilium/catalyst-queue/schema').QueuedSub; kind: string; why?: string; since?: string; nextReason?: 'request' | 'pinned' | 'blocker' | 'priority' | 'waited'; place?: { group: 'waiting-review' | 'decision' | 'draft-review'; gate?: string; cause?: string }; merge?: boolean; gate?: string }>;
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
  raise(n: { id: string; text: string; kind?: 'info' | 'warning' | 'error'; explain: string; tried?: string; /** One action the page posts to a host route. */ action?: { label: string; path: string } }): void;
  /** Removes a raised notice. */
  clearNotice(id: string): void;
}
