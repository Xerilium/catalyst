/**
 * The sweep driver: it looks for pending work, asks the governor, and runs each item through an executor. Every edge is injected.
 */
import { OWNER_NOTE } from './words';
import { mergeNote } from './words';
import { buildFlyout, EXPIRED_ERROR, SIGNIN_ERROR, blockOf, buildQueueSnapshot, capacityOf, failedChecks, idleOf, signInOf } from './view';
import { configNote, isOn, localTimeoutMs, loopTimeoutMs, maxRetries, serverPattern, timeoutMs, type ConfigChange } from './config';
export { configNote, isOn, localTimeoutMs, maxRetries, serverPattern, timeoutMs, type ConfigChange };
import { NETWORK_ERROR, RECHECK_MS, classify } from './causes';
import { readJsonFile } from '../atomic';
import { createSaver } from './saver';
import { timedOp } from '../blockwatch';
import { REACTOR_PREFIX } from './context';
import { SAVE_STOP_PROMPT, PERMISSION_COMPLAINT, type Work, type SweepExecutor, type Outcome, type SetupNeed, repoOfKey } from './executor';
import type { ChatSeam } from './types';
import type { Registry } from './registry';
import { UNREADABLE } from './usage';
import { autoMs, CHECK_FRESH_MS } from './scheduler';
import { limiters } from './limiters';
import { phaseStats } from './phases';
import { reportBlockers } from '@xerilium/catalyst-queue/blocked';
import { NoticeLog, OUTCOME } from './resolved';
import { groupOfNotice, type NoticeGroup } from './notice-group';
import { noticeRuleProblem, prNotice, noEcho } from './notice-text';
import { errorLine, BOT_AUTHOR, EDIT_CAUSE } from './errors';
import { ownSet, type Decisions } from '../decisions';
import { parseSteps } from './steps';
import { approxMB, STEP_MS, trim, type Memory } from './memory';
import { UPGRADE_CATALYST_TASK, buildFixTask, STRAY_TASK, stalePinTask, brokenInstallTask, restateTask } from './safety';
import { filesText } from './prep';
import type { DispatchRequest } from '@xerilium/catalyst-queue/schema';
import { chatAnswers } from '../chat/ask-decision';
import { loopEnd } from './loop';
import { answerComment, answerProblem, askCard, questionSetOf, questionText } from '@xerilium/catalyst-queue/question';
import { AUTO_ACTION } from './scheduler';
import { QUICK_DEFAULT, drainMin as drainOf, paceOf, phaseSummary, quickPlan as quickPlanOf, type QuickPlan } from './pace';
import { prLabel, repoLabel } from '@xerilium/catalyst-queue/settings';
import type { RuntimeChange } from '@xerilium/catalyst-queue/poll';
import { cloudRoot, defaultCloudDir } from './cloud-dir';
import { isActive, isFailed, type HistoryEntry, type Cleanup, type DriverState, type DriverView, type Hold, type Note, type Notice, type FlyoutData, type PausedBy, type Prompt, type Server, type Session, type Workspace, type Run, type RunKind, type RunStatus, type StopResult, type Usage, runFacts } from './types';
import type { RunHandle } from './runner';
import { worktreeCapGB } from './worktree';

import { createWip } from './driver-wip';
import { createBots, type BotWait, type ResolveEntry } from './driver-bots';
import { createRepeat, type Repeat } from './driver-repeat';
import { type Clock, realClock, driverFile, type DriverDeps, type Driver } from './driver-api';
export { type Clock, realClock, driverFile, type DriverDeps, type Driver };
import { activityOf } from './activity';
import { onlyWaits, waitsFor } from './blocker';
import { activityOf as rowActivity } from './handled';
import { commandFor } from '@xerilium/catalyst-queue/write';
import { OWNER_ORIGINS, type EndedBy } from '../dispatch';
import { UPDATE_REVIEW_RATIO, STARVE_MS, STATUS_LIMIT_MS, runKind, TICK_MS, whenOf, isAiRun, KEEP_CLEANED, SAMPLE_MS, SNAPSHOT_MS, SNAPSHOT_ITEMS, HEARTBEAT_MS, KEEP_NOTES, MERGE_MS, CLOUD_BACKEND, SAVE_WAIT_MS, TOP_ON_ASK, INVENTORY_MS, fatalCode, fatalReason, MAX_OFFERS, promptText, BACKOFF_MS, MAX_RESOLVES, breakerNotice, PERSISTENT, RESOLVE_WAIT_MS, BOT_REBASE_WAIT_MS, RESOLVE_REST_MS, INSTALL_FIXABLE, outcomeOf, aiActionsOf, promptChoices, promptId, STOP_REASON, sentence, clip, type Trip, type Cause, type Entry } from './driver-support';
import { LOOK_RETRY_MS, MERGE_RETRY_MAX_MS, MERGE_RETRY_MS, READ_RETRY_MS, RERUN_RETRY_MS, RERUN_WAIT_MS } from '../limits';
import { plainIfRaw } from '../plain';
export { RECHECK_MS };
export { UPDATE_REVIEW_RATIO, STARVE_MS, STATUS_LIMIT_MS, whenOf, HEARTBEAT_MS, fatalCode, fatalReason, promptText, BACKOFF_MS, outcomeOf, aiActionsOf, promptChoices, promptId };

/**
 * @req FR:reactor/sweep-driver/run.now
 * @req FR:reactor/sweep-driver/switch.state
 * @req FR:reactor/sweep-driver/switch.state.persist
 * @req FR:reactor/sweep-driver/switch.state.pause
 * @req FR:reactor/sweep-driver/switch.state.keep
 * @req FR:reactor/sweep-driver/switch.audit
 * @req FR:reactor/sweep-driver/run.input
 * @req FR:reactor/sweep-driver/run.order.lanes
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
/** A notice whose headline or cause is raw text, such as a stack or a JSON body, says it as one plain sentence. @req NFR:reactor/queue-feed/error.plain */
const plainNotice = <T extends { text: string; fix?: string; details?: { cause?: string } }>(n: T): T => ({ ...n, text: plainIfRaw(noEcho(n.text, n.fix)), ...(n.details?.cause ? { details: { ...n.details, cause: plainIfRaw(n.details.cause) } } : {}) });

export function createDriver(d: DriverDeps): Driver {
  const clock = d.clock ?? realClock;
  const file = d.file ?? driverFile();
  const log = d.log ?? (() => undefined);
  const subs = new Set<() => void>();
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Entry>();
  let paused = false;
  // A Refresh with Auto-sweep off finds work once, until the queue is empty. @req FR:reactor/sweep-driver/queue.refresh
  let refreshed = false;
  /** PRs the owner refreshed: each gets one merge step, with Auto-sweep on or off. @req FR:reactor/sweep-driver/merge.ready.refresh.one */
  const askedMerge = new Set<string>();
  // The PRs in view at the last Start sweep go first. @req FR:reactor/sweep-driver/sweep.now.front
  let front = new Set<string>();
  const finding = () => refreshed || enabled();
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
  /** The PRs seen with another person, kept across restarts. Unset before the first board read. @req FR:reactor/sweep-driver/handoff.stop */
  let known: Set<string> | undefined;
  /** What each PR waits for, and what the board showed after the run. @req FR:reactor/sweep-driver/run.wait */
  /** The rerun of the failed jobs of each PR, by the head it was made for. */
  const ciReruns = new Map<string, { head: string; urls: string[]; names: string; at: number; released?: boolean; refusedAt?: number }>();
  /** The one-time marks of each PR: the head of an install, loop, or thread fix, and the time of the comment a sweep tried to read. */
  const installFixes = new Map<string, string>();
  const gates = new Map<string, { key: string; on: string; at: number; fp?: string }>();
  const waitOn = (key: string, steps: string[]) => { gates.set(key.toLowerCase(), { key, on: waitsFor(steps), at: clock.now() }); };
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
  const repeats = new Map<string, Repeat>();
  /** The PRs of bots that were asked to rebase: the wait is saved, so a restart asks no bot twice. @req FR:reactor/sweep-driver/bot.rebase.persist */
  const botWait = new Map<string, BotWait>();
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
  /** The work of each failed run notice, so its Retry starts it again. @req FR:reactor/sweep-driver/notice.copy */
  const failedWork = new Map<string, Work>();
  /** The PRs whose failure the Host tells itself, so the page adds no second notice. @req FR:reactor/sweep-driver/notice.copy */
  const toldKeys = new Set<string>();
  // The cloud runs the owner may run on this Mac, by run id. @req FR:reactor/sweep-driver/cloud.local
  const offers = new Map<string, Work>();
  // The saved comments the owner sent to this Mac. @req FR:reactor/sweep-driver/cloud.local
  const localIds = new Set<string>();
  try {
    const j = readJsonFile(file) as { paused?: unknown; tries?: unknown; why?: unknown; trip?: unknown; stopped?: unknown; by?: unknown; cleaned?: unknown; notes?: unknown; away?: unknown; gates?: unknown };
    if (Array.isArray((j as { waits?: unknown }).waits)) for (const w of (j as { waits: { id?: unknown; until?: unknown; n?: unknown }[] }).waits) if (w && typeof w.id === 'string' && typeof w.until === 'number' && typeof w.n === 'number' && w.until > clock.now()) Map.prototype.set.call(cancelledAt, w.id, { until: w.until, n: w.n, logged: false });
    if (Array.isArray((j as { parks?: unknown }).parks)) for (const p of (j as { parks: ({ id?: unknown } & Record<string, unknown>)[] }).parks) if (p && typeof p.id === 'string' && typeof p.key === 'string' && typeof p.kind === 'string' && typeof p.at === 'number' && typeof p.sig === 'string') { const { id, ...rest } = p; repeats.set(id, { ...rest, parked: true } as never); }
    if (Array.isArray((j as { botWait?: unknown }).botWait)) for (const b of (j as { botWait: { k?: unknown; entry?: unknown; label?: unknown; bot?: unknown; until?: unknown }[] }).botWait) if (b && typeof b.k === 'string' && b.entry && typeof b.label === 'string' && typeof b.bot === 'string' && typeof b.until === 'number') botWait.set(b.k, { entry: b.entry as never, label: b.label, bot: b.bot, until: b.until, next: 0 });
    if (Array.isArray(j.notes)) notes = (j.notes as Note[]).filter((n) => n && typeof n.at === 'string' && typeof n.key === 'string' && typeof n.kind === 'string' && typeof n.text === 'string').slice(-KEEP_NOTES);
    if (Array.isArray(j.cleaned)) cleaned = (j.cleaned as Cleanup[]).filter((c) => c && typeof c.at === 'string' && typeof c.key === 'string' && typeof c.kind === 'string' && typeof c.reason === 'string').slice(-KEEP_CLEANED);
    paused = j.paused === true;
    if (Array.isArray(j.away)) known = new Set((j.away as unknown[]).map(String));
    for (const [k, v] of Object.entries((j as { installFixes?: Record<string, unknown> }).installFixes ?? {})) if (typeof v === 'string') installFixes.set(k, v);
    for (const [k, v] of Object.entries((j as { ciReruns?: Record<string, unknown> }).ciReruns ?? {})) { const x = v as { head?: unknown; urls?: unknown; at?: unknown }; if (typeof x?.head === 'string' && Array.isArray(x.urls) && typeof x.at === 'number') ciReruns.set(k, v as never); }
    if (Array.isArray(j.gates)) for (const g of j.gates as { key?: unknown; on?: unknown; at?: unknown; fp?: unknown }[]) if (typeof g?.key === 'string' && typeof g.on === 'string' && typeof g.at === 'number') gates.set(g.key.toLowerCase(), { key: g.key, on: g.on, at: g.at, ...(typeof g.fp === 'string' ? { fp: g.fp } : {}) });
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
  const save = () => { try { saver.save({ paused, ...(paused ? { by } : {}), ...(why ? { why } : {}), ...(trip ? { trip } : {}), tries: Object.fromEntries(tries), ...(ciReruns.size ? { ciReruns: Object.fromEntries(ciReruns) } : {}), ...(installFixes.size ? { installFixes: Object.fromEntries(installFixes) } : {}), ...(halted.size ? { stopped: [...halted] } : {}), ...(known ? { away: [...known] } : {}), ...(gates.size ? { gates: [...gates.values()] } : {}), ...(cleaned.length ? { cleaned } : {}), ...(notes.length ? { notes } : {}), ...(cancelledAt.size ? { waits: [...cancelledAt].map(([id, w]) => ({ id, until: w.until, n: w.n })) } : {}), ...([...repeats].some(([, p]) => p.parked) ? { parks: [...repeats].filter(([, p]) => p.parked).map(([id, p]) => ({ id, ...p })) } : {}), ...(botWait.size ? { botWait: [...botWait].map(([k, b]) => ({ k, entry: b.entry, label: b.label, bot: b.bot, until: b.until })) } : {}) }); } catch { /* the flag lives until restart */ } };
  saveWaits = () => save();
  /** Writes what waits in the files, at stop. @req NFR:reactor/sweep-driver/writes */
  const flushFiles = () => { saver.flush(); d.registry.flush?.(); };
  // Only the owner pauses: a pause the driver saved is cleared, and a pause by the owner stays. @req FR:reactor/sweep-driver/breaker.migrate
  if (paused && by === 'driver') { log('driver.unpause', { reason: why }); paused = false; why = ''; trip = undefined; by = 'unknown'; save(); }
  // A collection has one entry that its next edit updates in place. @req FR:reactor/sweep-driver/config.history.collection
  const addNote = (n: Omit<Note, 'at'>) => {
    const now = clock.now();
    const same = (x: Note) => (n.key.startsWith('collection:') ? x.key === n.key : !!n.action && x.key === n.key && x.action === n.action && x.kind === n.kind && now - Date.parse(x.at) < MERGE_MS);
    notes = [...notes.filter((x) => !same(x)), { at: new Date(now).toISOString(), ...n }].slice(-KEEP_NOTES); save(); emit();
  };
  /** Who ended a run, from why it stopped; no cause means nobody is named. @req FR:reactor/sweep-driver/request.trail.by */
  const endedBy = (why: Entry['why'], status: string): EndedBy | undefined => (why === 'cancel' ? 'owner' : why === 'timeout' ? 'limiter' : why === 'shutdown' ? 'quit' : status === 'cancelled' ? undefined : undefined);
  const record = (e: HistoryEntry) => {
    const names = d.values()['queue.names'];
    const pr = e.key.includes('#');
    const repo = pr ? e.key.slice(0, e.key.indexOf('#')) : /^[^/\s]+\/[^/\s]+$/.test(e.key) ? e.key : undefined;
    const label = pr ? prLabel(e.key, names) : repo ? repoLabel(repo, names) : '';
    const title = pr ? d.titleOf?.(e.key) : undefined;
    const failed = e.outcome === 'failed';
    const cause = clip(e.cause);
    const text = `${label ? `${label}: ` : ''}${e.what}${failed ? `${/^(Couldn't|Could not)/.test(e.what) ? '' : ' failed'}${cause ? `: ${cause}` : ''}` : ''}`;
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

  /** The longest run of work in one pass before the loop is given back. */
  const SLICE_MS = 15;
  /** The most AI runs of one kind on one PR in an hour. */
  const RUNS_PER_HOUR = 4;
  const HOUR_MS = 3_600_000;
  const emit = () => { snap = undefined; settleSweep(); for (const fn of subs) fn(); };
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
  const flyoutData = (): FlyoutData => ({ ...flyoutBase(), ...(queueNow().limiter ? { limiter: queueNow().limiter! } : {}) });
  const flyoutBase = (): FlyoutData => buildFlyout({
    d, clock, remote, census, usage, isAiRun, autoItems, quickOf, quickPlan: quickPlanNow, nav: navFromItems, sweepRun: sweepRunOf, serversNow,
    get inv() { return inv; }, get enabled() { return enabled(); }, get paused() { return paused; }, idle: () => idleOf({ d, clock, get paused() { return paused; }, autoItems }),
  });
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
  /** The AI actions that wait while Auto-sweep is off and Claude Code is not signed in. @req FR:reactor/sweep-driver/view.aiqueued */
  const aiQueuedN = (): number => d.dispatcher.list().filter((r) => r.status === 'queued').length;
  const enabled = () => isOn(d.values());
  const blocked = () => d.blocked?.();
  // A failed required check holds runs, so none starts only to fail. @req FR:reactor/sweep-driver/switch.state.check
  const failing = () => failedChecks(d.check?.());
  // A failed AI check holds runs until a later check passes. @req FR:reactor/sweep-driver/verify.auto
  const unproved = (): string | undefined => { const p = d.verifier?.proof(); return p && !p.ok ? p.reason ?? 'The AI test failed.' : undefined; };
  // A cause holds runs until its next try. @req FR:reactor/sweep-driver/breaker.recheck
  const holding = () => !!sys && clock.now() < sys.until;
  const state = (): DriverState => (paused ? 'paused' : stopped || blocked() || failing().length || unproved() || holding() || d.governor.held() ? 'waiting' : 'running');
  const keyOf = (key: string, kind: RunKind) => `${key.toLowerCase()}|${kind}`;
  /** The PR the merge step works on now. */
  let merging: string | undefined;
  const busy = (key: string) => merging === key.toLowerCase() || [...inflight.values()].some((e) => e.key.toLowerCase() === key.toLowerCase());

  const autoItems = (): Work[] => timedOp('driver.auto.pending', () => d.auto?.pending() ?? []);
  const isAuto = (id: string) => id.startsWith('auto:');
  /** Adds a state to the trail of a request: only a request of the owner has one, and the same state twice adds nothing. @req FR:reactor/sweep-driver/request.trail */
  const noted = new Map<string, string>();
  const trail = (id: string, state: import('../dispatch').TrailState, reason?: string) => {
    if (/^(auto|status|comment|steps|rerun|resolve|followup):/.test(id)) return;
    const k = `${state}|${reason ?? ''}`;
    if (noted.get(id) === k) return;
    noted.set(id, k);
    d.dispatcher.note?.(id, state, reason);
  };
  /** Why a queued request is out of the pending work, or undefined when it is in. A request never leaves the queue with no reason. @req FR:reactor/sweep-driver/request.trail */
  /** The PRs with a draft review of the owner on the last board read. */
  // A set read from the board is built once for each board list, not once for each request. @req NFR:reactor/sweep-driver/perf.tick
  const fromBoard = (pick: (r: import('@xerilium/catalyst-queue/schema').QueueRow) => boolean) => {
    let seen: unknown;
    let rows = new Set<string>();
    return (): Set<string> => { const b = d.board?.(); if (b !== seen || !b) { seen = b; rows = new Set((b?.rows ?? []).filter(pick).map((r) => `${r.repo}#${r.number}`.toLowerCase())); } return rows; };
  };
  const draftedNow = fromBoard((r) => !!r.detail?.draftReview);
  /** An Autopilot click is never refused for a draft review: its sweep waits for the owner to submit it. @req FR:reactor/sweep-driver/auto.draft.autopilot */
  const draftHeld = (r: { key: string; origin?: string }) => r.origin === 'autopilot' && draftedNow().has(r.key.toLowerCase());
  const skipWhy = (r: { id: string; key: string; origin?: string; kind?: string }): string | undefined => {
    // A sweep waits while CI runs the failed jobs again. @req FR:reactor/sweep-driver/checks.rerun.hold
    const ci = !asksOwner(r) && r.kind !== 'update-status' ? rerunWhy(r.key) : undefined;
    if (ci) return ci;
    // Only the fix runs while the install of the PR is broken.
    if (!r.id.startsWith('rerun:') && reruns.get(r.key.toLowerCase())?.id.startsWith('rerun:install:')) return 'waiting for the install fix';
    const n = tries.get(r.id) ?? 0;
    if (draftHeld({ key: r.key, origin: r.origin })) return 'waiting for your draft review';
    if (n >= limit()) return `gave up after ${n} ${n === 1 ? 'try' : 'tries'}`;
    if (paused && n > 0) return 'paused after a failed try';
    if (failedAt.has(r.id) && clock.now() - failedAt.get(r.id)! < BACKOFF_MS) return 'waiting after a failed try';
    if (awayKeys().has(r.key.toLowerCase()) && !asksOwner(r)) return 'the PR is with another person';
    const c = cancelledAt.get(r.id);
    if (c && clock.now() < c.until) return 'waiting after a stop';
    return undefined;
  };
  type Rows = import('@xerilium/catalyst-queue/schema').QueueRow;
  const failedOf = (r: Rows) => (r.detail?.blockers?.checks ?? []).filter((c) => c.state === 'fail');
  const boardRow = (k: string) => d.board?.()?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === k);
  const botAuthored = (key: string) => BOT_AUTHOR.test(boardRow(key.toLowerCase())?.detail?.author ?? '');
  /**
   * A sweep parked on a broken install becomes one run with no install that fixes it; a bot park of an older host goes.
   * @req FR:reactor/sweep-driver/park.install
   */
  const unstick = () => {
    for (const [id, p] of repeats) {
      if (!p.parked) continue;
      if (p.src === 'status' || p.kind === 'update-status') {
        if (botAuthored(p.key) && (p.error.startsWith(EDIT_CAUSE) || /^(Catalyst could not edit the PR|GitHub cannot assign)/.test(p.error))) { repeats.delete(id); d.status?.block?.(p.key); save(); }
        continue;
      }
      const k = p.key.toLowerCase();
      const r = boardRow(k);
      const x = r?.detail;
      if (paused || !finding() || p.kind !== 'sweep' || !x?.head || !(x.mine || x.autopilot) || !INSTALL_FIXABLE.test(p.error) || installFixes.get(k) === x.head) continue;
      installFixes.set(k, x.head);
      repeats.delete(id);
      reruns.set(k, { id: `rerun:install:${p.key}`, key: p.key, kind: 'sweep', repoClass: 'catalyst', fixCatalyst: true, decision: true, task: brokenInstallTask(p.error), at: new Date(clock.now()).toISOString() });
      record({ key: p.key, kind: 'check', action: 'install', what: 'Fix the install', outcome: 'done', cause: p.error });
      save();
    }
  };
  /** Why a PR waits on CI: its rerun is not over, and nothing else blocks it. @req FR:reactor/sweep-driver/checks.rerun.hold */
  const rerunWhy = (key: string): string | undefined => {
    const k = key.toLowerCase();
    const was = ciReruns.get(k);
    if (!was || was.released || was.refusedAt !== undefined || clock.now() - was.at >= RERUN_WAIT_MS) return undefined;
    const x = boardRow(k);
    if (!x || x.detail?.head !== was.head || x.detail.blockers?.threads || x.detail.blockers?.changes || x.detail.blockers?.conflict) return undefined;
    // A board older than the rerun still shows the jobs it reran; a new job that failed is a new failure.
    const still = x.detail.ci === 'pending' || (x.detail.ci === 'failing' && failedOf(x).every((c) => was.urls.includes(c.url ?? '')));
    return still ? `Waiting on CI: Reactor reran the failed check ${was.names}` : undefined;
  };
  /**
   * The failed jobs of an Autopilot PR of the owner run again once for each head; after that the failure is sweep work.
   * @req FR:reactor/sweep-driver/checks.rerun
   * @req FR:reactor/sweep-driver/checks.rerun.again
   */
  const rerunChecks = () => {
    if (paused || !finding() || !d.rerunJobs) return;
    let changed = false;
    for (const r of d.board?.()?.rows ?? []) {
      const x = r.detail;
      const key = `${r.repo}#${r.number}`;
      const k = key.toLowerCase();
      const was = ciReruns.get(k);
      if (!x?.mine || !(x.autopilot || x.applied?.includes('autopilot')) || x.draft || !x.head || x.ci !== 'failing') continue;
      if (was && was.head === x.head && was.refusedAt === undefined) {
        // The rerun is over and the check failed: the sweep looks at it again, whatever it saw before.
        if (!was.released && !rerunWhy(key)) { was.released = true; changed = true; d.auto?.reset?.(key); }
        continue;
      }
      if (was?.head === x.head && was.refusedAt !== undefined && clock.now() - was.refusedAt < RERUN_RETRY_MS) continue;
      const failed = failedOf(r);
      const runs = [...new Set(failed.flatMap((c) => /\/actions\/runs\/(\d+)\//.exec(c.url ?? '')?.[1] ?? []))];
      if (!runs.length || busy(k)) continue;
      const mine = { head: x.head, urls: failed.map((c) => c.url ?? ''), names: failed.map((c) => c.name).join(', '), at: clock.now() };
      ciReruns.set(k, mine);
      changed = true;
      void Promise.all(runs.map((run) => d.rerunJobs!(key, run)))
        .then(() => record({ key, kind: 'check', action: 'rerun' as never, what: `Reran the failed CI check ${mine.names}`, outcome: 'done' }))
        .catch((e: unknown) => {
          const cause = e instanceof Error ? e.message : String(e);
          // A workflow that still runs takes the rerun later.
          if (/already running|in progress/i.test(cause)) ciReruns.set(k, { ...mine, refusedAt: clock.now() });
          else { ciReruns.set(k, { ...mine, released: true }); d.auto?.reset?.(key); record({ key, kind: 'check', action: 'rerun' as never, what: 'Rerun of the failed CI jobs', outcome: 'failed', cause }); }
        })
        .finally(() => { save(); emit(); });
    }
    if (changed) save();
  };
  /** An action the owner asked for: it runs on a PR that is with another person. @req FR:reactor/sweep-driver/release.asked */
  const asksOwner = (r: { id: string; origin?: string }) => OWNER_ORIGINS.has(String(r.origin));
  /** The head commit of a PR as the board shows it now. */
  const headOf = (key: string): string | undefined => d.board?.()?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === key.toLowerCase())?.detail?.head;
  /** False once the PR has a newer commit than the question of a sweep or review was asked on: a run then looks again. @req FR:reactor/decisions/card.stale */
  const current = (x: { key: string; head?: string; loop?: unknown; files?: unknown }): boolean => !!x.loop || !!x.files || !x.head || (headOf(x.key) ?? x.head) === x.head;
  // The AI runs of each PR and kind in the last hour, so no fault can start one after another. @req FR:reactor/sweep-driver/run.limit.repeat
  const startedRuns = new Map<string, number[]>();
  const toldLimit = new Set<string>();
  const runsLately = (w: { key: string; kind: string }): number[] => (startedRuns.get(`${w.kind} ${w.key.toLowerCase()}`) ?? []).filter((t) => clock.now() - t < HOUR_MS);
  const repeatGate = (w: Work): string | undefined => {
    if (w.kind === 'update-status' || runsLately(w).length < RUNS_PER_HOUR) { toldLimit.delete(`${w.kind} ${w.key.toLowerCase()}`); return undefined; }
    const [many, again] = w.kind === 'sweep' ? ['sweeps', 'Choose Sweep'] : w.kind === 'review' ? ['reviews', 'Choose Review'] : w.kind === 'loop' ? ['loops', 'Choose Loop'] : ['AI runs', 'Ask again'];
    const why = `Paused after ${RUNS_PER_HOUR} ${many} in the last hour. ${again} to run it now`;
    const id = `${w.kind} ${w.key.toLowerCase()}`;
    if (!toldLimit.has(id)) { toldLimit.add(id); log('driver.repeat', { key: w.key, kind: w.kind }); addNote({ key: w.key, kind: 'check', level: 'warning', text: `${prLabel(w.key, d.values()['queue.names'])}: ${why}.` }); }
    return why;
  };
  /** What holds the other work of a PR, in words that say what to do. @req FR:reactor/sweep-driver/release.unheld */
  const holdWhy = (key: string): string => {
    const k = key.toLowerCase();
    if (d.decisions?.list().some((x) => x.kind === 'ai-question' && x.key.toLowerCase() === k && current(x))) return 'waiting for your answer to the question on this PR';
    if (gaveUp.has(k)) return 'the AI could not fix the conflict. Run the action again';
    return 'waiting for the resolve run of the PR';
  };
  // The asks seen so far. Those of the first read are old: only a later one clears what holds its work.
  let asks: Map<string, number> | undefined;
  /** A new ask of the owner clears the used tries, the cooldowns, and the park of its work. @req FR:reactor/sweep-driver/release.unheld */
  const honorAsks = (requests: import('@xerilium/catalyst-queue/schema').DispatchRequest[]) => {
    const first = !asks;
    asks ??= new Map();
    for (const r of requests) {
      if (r.status !== 'queued' || !asksOwner(r)) continue;
      const n = r.asked ?? 0;
      const prev = asks.get(r.id);
      asks.set(r.id, n);
      if (first || (prev !== undefined && n <= prev)) continue;
      // The owner overrides the hourly run limit. @req FR:reactor/sweep-driver/run.limit.repeat
      if (r.origin === 'owner' || r.origin === 'run-now') startedRuns.delete(`${r.kind} ${r.key.toLowerCase()}`);
      tries.delete(r.id); failedAt.delete(r.id); cancelledAt.delete(r.id); noted.delete(r.id);
      gaveUp.delete(r.key.toLowerCase());
      const park = `${r.key}|${r.kind}`.toLowerCase();
      if (repeats.get(park)?.parked && !repeats.get(park)!.wip) { repeats.delete(park); save(); }
    }
  };
  /** One run for each PR whose question waits for the card shape, and for each queued work. @req FR:reactor/decisions/card.restate @req FR:reactor/decisions/card.retired.work */
  const queuedWork = (): Work[] => (d.decisions?.pendingWork() ?? []).map((x) => ({ id: `${x.restate ? 'ask' : 'work'}:${x.key}`, key: x.key, kind: 'assist' as const, repoClass: x.work?.repoClass ?? 'other', queued: x.restate ? 'ask' as const : 'work' as const, task: x.restate ? restateTask(x.restate.text) : x.task!, fixCatalyst: true, at: x.at }));
  /** The pending work: status updates first, then the rest oldest first, of any kind. @req FR:reactor/sweep-driver/run.order.lanes */
  const pending = (): Work[] => timedOp('driver.pending', () => pendingNow());
  const pendingNow = (): Work[] => {
    const requests = d.dispatcher.list();
    honorAsks(requests);
    tidy([...requests.filter((r) => r.status === 'queued' || r.status === 'claimed').map((r) => r.id), ...autoItems().map((w) => w.id), ...(d.steps?.wanting() ?? []).map((k) => `steps:${k}`), ...queuedWork().map((w) => w.id)]);
    // A request may name its own place. @req FR:reactor/sweep-driver/cloud.local
    const out: Work[] = requests.filter((r) => r.status === 'queued' && !draftHeld(r)).map((r) => ({ id: r.id, key: r.key, kind: r.kind, repoClass: r.repoClass, ...(r.command ? { command: r.command } : {}), ...(r.runIn ? { runIn: r.runIn } : {}), ...(r.lean ? { lean: true } : {}), ...(r.asked ? { asked: r.asked } : {}), ...(r.then && !r.chained ? { then: r.then } : {}), ...(r.answer ? { answer: r.answer } : {}), ...decisionWork(r.key, r.kind), at: r.at }));
    out.push(...queuedWork());
    const comments = d.comments.list();
    // A comment a rerun carries is never offered twice. @req FR:reactor/sweep-driver/prep.resolve.rerun
    const carried = new Set([...reruns.values()].map((w) => baseId(w.id)));
    // A note the chat session of its PR already has is never a new request: no run repeats it. @req FR:reactor/chat/note.deliver
    for (const c of comments) { const id = `comment:${c.key}:${c.at}`; if (!halted.has(id) && !carried.has(id) && c.delivery !== 'delivered' && c.delivery !== 'seen') out.push({ id, key: c.key, kind: 'comment', repoClass: 'other', comment: c.text, at: c.at, ...(localIds.has(id) ? { runIn: 'local' as const } : {}) }); }
    // A status update runs with no agent, whatever Auto-sweep says, and is never tried again: its cooldown brings it back. @req FR:reactor/sweep-driver/status.run
    for (const w of finding() ? d.status?.pending() ?? [] : []) if (w.kind === 'update-status' && w.id === `status:${w.key}`) out.push(w);
    // The test steps of a live test come from an AI session on the PR, with the capacity rules of any session. @req FR:reactor/sweep-driver/live.steps.derive
    for (const key of finding() ? d.steps?.wanting() ?? [] : []) out.push({ id: `steps:${key}`, key, kind: 'assist', repoClass: 'other', steps: true, at: new Date(0).toISOString() });
    // A request that used its tries stays out, and one that failed lately waits. @req FR:reactor/sweep-driver/run.retry.giveup
    // A pause holds the retries, which run on their own, and leaves a first try the owner asked for. @req FR:reactor/sweep-driver/switch.state.pause
    const ok = (w: Work) => (tries.get(w.id) ?? 0) < limit() && !(paused && (tries.get(w.id) ?? 0) > 0) && !(failedAt.has(w.id) && clock.now() - failedAt.get(w.id)! < BACKOFF_MS);
    const away = awayKeys();
    const ready = out.filter(ok);
    // Queued work starts unless the queue is paused, with Auto-sweep on or off; an owner action goes first. @req FR:reactor/sweep-driver/queue.process
    // A PR with a draft review of the owner gets no worklist item to run. @req FR:reactor/sweep-driver/auto.draft
    const drafted = new Set((d.board?.()?.rows ?? []).filter((r) => r.detail?.draftReview).map((r) => `${r.repo}#${r.number}`.toLowerCase()));
    if (!paused) ready.push(...autoItems().filter((w) => ok(w) && !drafted.has(w.key.toLowerCase())));
    // The owner's Retry of a status update runs as it was asked. @req FR:reactor/sweep-driver/decision.retry
    for (const w of reruns.values()) if ((!paused || w.id.startsWith('status:')) && !ready.some((x) => x.id === w.id)) ready.push(w);
    if (!paused) for (const r of resolves.values()) if (!r.notBefore || clock.now() >= r.notBefore) ready.push({ id: `resolve:${r.key}`, key: r.key, kind: 'assist', repoClass: r.repoClass, resolve: r.files, at: r.at, level: (resolveRuns.get(r.key.toLowerCase()) ?? 0) + 1, ...(r.answer ? { answer: r.answer } : {}), ...(r.orig ? { folderKind: r.orig.kind } : {}) });
    // The owner's comment on a PR with an open question of the AI is the answer: the AI goes on with it. @req FR:reactor/sweep-driver/decision.rebase.ask
    for (const w of out) if (w.kind === 'comment' && d.decisions?.open(w.key)?.kind === 'ai-question') { const files = d.decisions.open(w.key)!.files; if (files) w.resolve = files; w.decision = true; w.answer = w.comment; }
    // While a resolve run waits or runs for a PR, or its rebase decision is open, no other work of the PR is offered. @req FR:reactor/sweep-driver/prep.resolve.first
    const held = heldKeys();
    // A sweep the owner asked for looks at the PR again, so a question does not hold it. @req FR:reactor/decisions/card.stale.asked
    const reask = new Set(requests.filter((r) => asksOwner(r) && r.kind === 'sweep').map((r) => r.id));
    const passes = (id: string, key: string): boolean => reask.has(id) && holdWhy(key).startsWith('waiting for your answer');
    // Work cancelled with nothing run waits before it starts again. @req FR:reactor/sweep-driver/run.retry.cancel
    const autoAsk = new Set(requests.filter((r) => !asksOwner(r)).map((r) => r.id));
    const free = ready.filter((w) => {
      // Automatic work never starts on a PR with another person. @req FR:reactor/sweep-driver/handoff.hold
      if (away.has(w.key.toLowerCase()) && (isAuto(w.id) || w.id.startsWith('status:') || autoAsk.has(w.id))) return false;
      if (repeatHeld(w)) return false;
      // A comment sweep is automatic work, so an open question holds it too. @req FR:reactor/sweep-driver/merge.read.sweep.once
      if (!/^(resolve:|rerun:(?!read:))/.test(w.id) && !w.decision && w.queued !== 'ask' && held.has(w.key.toLowerCase()) && !passes(w.id, w.key)) return false;
      const c = cancelledAt.get(w.id);
      if (c && clock.now() < c.until) { if (!c.logged) { c.logged = true; log('driver.loop', { key: w.key, request: w.id, times: c.n, waitMs: c.until - clock.now() }); } return false; }
      return true;
    });
    for (const r of requests) if (r.status === 'queued') { const why = skipWhy(r) ?? (held.has(r.key.toLowerCase()) && !passes(r.id, r.key) ? holdWhy(r.key) : undefined); if (why) trail(r.id, 'held', why); }
    // A request the owner made goes before the worklist, then the oldest; a resolve run and its rerun go first. @req FR:reactor/sweep-driver/quick.cap
    // A suggested task starts after the work of an open PR that waits. @req FR:reactor/followups/start.cap.order
    const ordered = inOrder(free);
    const first = (w: Work) => (front.has(w.key.toLowerCase()) ? 0 : 1);
    return [...ordered.sort((a, b) => first(a) - first(b)), ...(d.followups?.pending() ?? [])];
  };

  /**
   * Keeps the marks and the counts true to what is pending. A comment that used its tries stays stopped until the owner edits it,
   * and a mark or a count of a request or a comment that is gone is dropped.
   * @req FR:reactor/sweep-driver/run.retry.prune
   * @req FR:reactor/sweep-driver/run.retry.giveup.comment
   */
  // A branch that did not rebase has an AI session resolve it; the files wait here until it starts. @req FR:reactor/sweep-driver/prep.resolve
  const resolves = new Map<string, ResolveEntry>();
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
   * The processing order: status checks, then resolve runs and their reruns, then what the owner asked for, then the worklist of Auto-sweep in two lanes, updates and reviews, each in score order, mixed by the ratio of updates to reviews.
   * @req FR:reactor/sweep-driver/run.order.lanes
   * @req FR:reactor/sweep-driver/run.order.score
   * @req FR:reactor/sweep-driver/run.order.balance
   */
  const inOrder = (free: Work[]): Work[] => {
    const rows = new Map((d.board?.()?.rows ?? []).map((r) => [`${r.repo}#${r.number}`.toLowerCase(), r]));
    const rankOf = (key: string): number => rows.get(key)?.detail?.rank ?? Number.MAX_SAFE_INTEGER;
    // The score of the board knows the dependencies the PRs state; the Host also knows GitHub's list and what the AI named. A PR takes the best place of all that wait on it, and goes above them as it unblocks more. A cycle shares one place.
    // @req FR:reactor/sweep-driver/run.order.score.unblock @req FR:reactor/sweep-driver/depends.boost
    const places = new Map<string, [number, number, number]>();
    const placeOfKey = (key: string): [number, number, number] => {
      const k = key.toLowerCase();
      let p = places.get(k);
      if (!p) {
        const seen = new Set([k]);
        for (const next of seen) for (const child of d.dependents?.unblocks(next) ?? []) seen.add(child.toLowerCase());
        p = [Math.min(...[...seen].map(rankOf)), 1 - seen.size, rankOf(k)];
        places.set(k, p);
      }
      return p;
    };
    const byScore = (a: Work, b: Work): number => { const x = placeOfKey(a.key), y = placeOfKey(b.key); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || byAge(a, b); };
    // Work that waited too long, then the pinned PRs; the score orders the rest. @req FR:reactor/sweep-driver/run.order.score
    const pins = new Set((d.pinned?.() ?? []).map((k) => k.toLowerCase()));
    const urgency = (w: Work): number => (clock.now() - Date.parse(w.at) > STARVE_MS ? 0 : pins.has(w.key.toLowerCase()) ? 1 : 2);
    const byUrgency = (a: Work, b: Work): number => urgency(a) - urgency(b) || byScore(a, b);
    const checks = free.filter((w) => w.kind === 'update-status').sort(byUrgency);
    const resolves = free.filter((w) => w.kind !== 'update-status' && isResolve(w)).sort(byAge);
    const rest = free.filter((w) => w.kind !== 'update-status' && !isResolve(w));
    const asked = rest.filter((w) => !isAuto(w.id)).sort(byAge);
    // A PR with a run now takes no slot: it goes last, so the cycle counts only work that can start.
    const auto = rest.filter((w) => isAuto(w.id) && !busy(w.key));
    const reviews = auto.filter((w) => w.kind === 'review').sort(byUrgency);
    const updates = auto.filter((w) => w.kind !== 'review').sort(byUrgency);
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
    const decided = new Set([...(d.decisions?.list() ?? []), ...(d.decisions?.pendingWork() ?? [])].filter((x) => x.kind === 'ai-question' && current(x)).map((x) => x.key.toLowerCase()));
    for (const [k, until] of [...gaveUp]) { if (clock.now() >= until) { gaveUp.delete(k); resolveRuns.delete(k); } else decided.add(k); }
    for (const k of [...resolveOrigin.keys()]) if (!resolves.has(k) && !decided.has(k) && ![...inflight.values()].some((e) => e.key.toLowerCase() === k)) resolveOrigin.delete(k);
    return new Set([...resolves.keys(), ...resolveOrigin.keys(), ...decided]);
  };
  /**
   * The owner's Assist on a PR with an open decision is the ack: it runs the fix of that decision.
   * @req FR:reactor/decisions/card.retired
   */
  const decisionWork = (key: string, kind: string): Partial<Work> => {
    const dec = kind === 'assist' ? d.decisions?.open(key) : undefined;
    if (!dec) return {};
    switch (dec.kind) {
      case 'ai-question': return dec.loop || !dec.files ? {} : { resolve: dec.files, decision: true };
      case 'run-blocked': return { decision: true, runIn: 'local', ...(dec.work ? { kind: dec.work.kind, repoClass: dec.work.repoClass, ...(dec.work.command ? { command: dec.work.command } : {}) } : {}) };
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


  /** The reason of a failed run that gave none: the last reason of its request, else this sentence. @req FR:reactor/sweep-driver/run.reason */
  const noReason = () => 'The run stopped with no reason given. Open the log.';
  const lastReason = (id: string): string | undefined => [...(d.dispatcher.trail?.(id) ?? [])].reverse().find((t) => t.reason)?.reason;
  /** The claim of a resolve run or a rerun took its entry; a claim that ran nothing puts it back. @req FR:reactor/sweep-driver/prep.resolve.rerun.keep */
  const putBack = (w: Work) => {
    const k = w.key.toLowerCase();
    if (w.resolve && w.id.startsWith('resolve:')) {
      const orig = resolveOrigin.get(k);
      resolveRuns.set(k, Math.max(0, (resolveRuns.get(k) ?? 1) - 1));
      resolves.set(k, { key: w.key, files: w.resolve, repoClass: w.repoClass, at: w.at, ...(orig ? { orig } : {}), ...(w.answer ? { answer: w.answer } : {}) });
    } else if (w.id.startsWith('rerun:')) reruns.set(k, w);
  };
  const end = (w: Work, e: Entry, status: Exclude<RunStatus, 'starting' | 'running'>, error?: string, exitCode?: number, noRetry?: boolean, more: { setup?: SetupNeed; offerLocal?: boolean; blocker?: import('./blocker').Blocker; wipHeld?: boolean; refused?: boolean; waits?: string[] } = {}) => {
    if (!clip(error) && (status === 'failed' || status === 'timeout')) error = lastReason(w.id) ?? noReason();
    // A PR that has someone else's WIP label holds the work: no try, back to pending, and a wait that doubles. @req FR:reactor/sweep-driver/wip.held
    if (more.wipHeld) {
      const label = d.wip?.label() ?? 'WIP';
      const n = (cancelledAt.get(w.id)?.n ?? 0) + 1;
      if (!parkable(w)) cancelledAt.set(w.id, { until: clock.now() + Math.min(CANCEL_WAIT_MS * 2 ** (n - 1), 30 * 60_000), n, logged: false });
      putBack(w);
      d.registry.finish(e.runId, 'cancelled', { error: `${prLabel(w.key, d.values()['queue.names'])} has the ${label} label, so no run started. It tries again later.` });
      if (e.why !== 'shutdown' && !isAuto(w.id) && !w.id.startsWith('comment:') && !w.id.startsWith('status:')) d.dispatcher.release(w.id);
      log('driver.wip', { key: w.key, request: w.id, run: e.runId, what: 'waiting because of the WIP label' });
      // The same hold twice parks the work with its cause, until the label goes. @req FR:reactor/sweep-driver/park.repeat
      repeatSeen(w, e.runId, 'failed', `${prLabel(w.key, d.values()['queue.names'])} has the ${label} label, and Reactor did not add it. Remove the label and Reactor starts the work.`, undefined, true);
      return;
    }
    // A place that needs setup holds the work: no try, no breaker, back to pending; the next look raises the prompt. @req FR:reactor/sweep-driver/cloud.hold.start @req FR:reactor/sweep-driver/cloud.hold.breaker
    if (more.setup && status === 'failed') {
      putBack(w);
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
      sysFromRead = undefined;
      sys = { reason: fatal, ...(fatalCode(error) ? { code: fatalCode(error)! } : {}), ...(clip(error) ? { error: clip(error)! } : {}), at: sys?.at ?? new Date(clock.now()).toISOString(), until: clock.now() + RECHECK_MS };
      putBack(w);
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
    // A queued run has no request: it tries again up to the limit, then leaves with one notice. @req FR:reactor/decisions/card.restate
    if (w.queued) {
      const failed = status === 'failed' || status === 'timeout';
      const n = failed ? (tries.get(w.id) ?? 0) + 1 : 0;
      if (failed && n < limit() && !noRetry) { tries.set(w.id, n); failedAt.set(w.id, clock.now()); }
      else { tries.delete(w.id); failedAt.delete(w.id); if (failed) { d.decisions?.done(w.key); noQuestion(w.key, clip(error)); } }
      d.registry.finish(e.runId, status, { ...(clip(error) ? { error: clip(error)! } : {}), ...(exitCode !== undefined ? { exitCode } : {}) });
      log(status === 'done' ? 'driver.stop' : 'driver.failure', { key: w.key, request: w.id, run: e.runId, status, ...(clip(error) ? { error: clip(error) } : {}) });
      return;
    }
    repeatSeen(w, e.runId, status, error, e.why);
    // The start of the last good sweep outlives its run record. @req FR:reactor/sweep-driver/merge.read.keep
    const began = w.kind === 'sweep' && status === 'done' && !/^rerun:read:/.test(w.id) ? Date.parse(d.registry.get(e.runId)?.startedAt ?? '') : NaN;
    if (began > Number(installFixes.get(`swept:${w.key.toLowerCase()}`) ?? 0)) { installFixes.set(`swept:${w.key.toLowerCase()}`, String(began)); save(); }
    // One sweep for each comment time, however it ends; a hold or a quit ran nothing, so it does not count. @req FR:reactor/sweep-driver/merge.read.sweep.once
    const read = /^rerun:read:.*:(\d+)$/.exec(w.id)?.[1];
    if (read && e.why !== 'shutdown' && (status !== 'cancelled' || e.why === 'cancel')) { readRan(w.key.toLowerCase(), read, status === 'failed' || status === 'timeout'); save(); }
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
    d.registry.finish(e.runId, final, { ...(clip(error) ? { error: clip(error)! } : e.why === 'cancel' ? { error: 'You stopped it.' } : {}), ...(endedBy(e.why, status) ? { by: endedBy(e.why, status)! } : {}), ...(failed ? { attempt: n } : {}), ...(exitCode !== undefined ? { exitCode } : {}) });
    if (e.why !== 'shutdown') {
      // A request with tries left goes back to queued, and a saved comment stays. @req FR:reactor/sweep-driver/run.retry
      // A worklist item has no request: it stays for a retry, and leaves the worklist once it ends for good. @req FR:reactor/sweep-driver/auto.retries
      // A check that can never succeed never parks the PR: the action still runs. @req FR:reactor/sweep-driver/status.permanent
      if (isAuto(w.id) && failed && w.kind === 'update-status' && d.status?.blocked?.(w.key)) d.auto?.ended(w.key, 'cancelled', clip(error));
      else if (isAuto(w.id)) { if (!(failed && !gaveUp)) d.auto?.ended(w.key, gaveUp ? 'gaveup' : status === 'done' ? 'done' : 'cancelled', clip(error)); }
      else if (!comment) { if (failed && !gaveUp) { d.dispatcher.note?.(w.id, 'failed', `${clip(error) ?? 'The run failed'}; it tries again`); d.dispatcher.release(w.id); } else { const by = endedBy(e.why, status); d.dispatcher.finish(w.id, status === 'done' ? 'done' : status === 'cancelled' ? 'cancelled' : 'failed', status === 'done' ? undefined : clip(error) ?? (e.why === 'cancel' ? 'You stopped it.' : status === 'cancelled' ? undefined : 'The run failed'), by); } noted.delete(w.id); }
      else if (status === 'done') { const c = d.comments.list().find((x) => x.key === w.key && `comment:${x.key}:${x.at}` === cid); if (c) { d.comments.consume(c); d.acked?.(w.key, 'Your comment was handled.'); } }
    }
    // A failed action parks and holds no other PR; only the owner pauses. @req FR:reactor/sweep-driver/breaker @req FR:reactor/sweep-driver/park
    // A run that ended well proves AI actions work. @req FR:reactor/sweep-driver/verify.proof.drop
    if (status === 'done') d.verifier?.ran();
    // The PR says what the run waits for, until a later run or a change. @req FR:reactor/sweep-driver/run.wait
    if (w.kind !== 'update-status' && e.why !== 'shutdown' && (status === 'done' || failed)) { if (status === 'done' && more.waits) waitOn(w.key, more.waits); else gates.delete(w.key.toLowerCase()); save(); }
    // A run that ended done handled the PR: it comes back only once the PR changes. @req FR:reactor/sweep-driver/auto.handled.any
    if (status === 'done' && w.kind !== 'update-status' && e.why !== 'shutdown') d.auto?.handled?.(w.key);
    // A cloud run the owner may run on this Mac asks in a notice in its place. @req FR:reactor/sweep-driver/cloud.local.breaker
    if (gaveUp && !more.offerLocal && !more.blocker && !more.refused && e.why !== 'shutdown') addNote({ key: w.key, kind: 'status', level: 'error', text: `${prLabel(w.key, d.values()['queue.names'])}: ${isAuto(w.id) || w.id.startsWith('status:') ? 'Retrying later' : 'The run failed'}. Open the PR to check it.`, ...(clip(error) ? { items: [clip(error)!] } : {}) });
    if (gaveUp && (more.offerLocal || more.blocker) && e.why !== 'shutdown') offer(w, e.runId, error, more.blocker);
    if (status === 'done') for (const [id, o] of offers) if (o.key.toLowerCase() === w.key.toLowerCase()) { offers.delete(id); runNotices.delete(`local:${id}`); }
    if (failed && !gaveUp) log('driver.retry', { key: w.key, request: w.id, run: e.runId, attempt: n, ...(clip(error) ? { error: clip(error) } : {}) });
    log(status === 'done' ? 'driver.stop' : gaveUp ? 'driver.giveup' : failed ? 'driver.failure' : 'driver.stop', { key: w.key, request: w.id, run: e.runId, status: final, ...(clip(error) ? { error: clip(error) } : {}) });
  };

  /**
   * Offers to run a cloud action on this Mac, in a notice; the owner chooses. @req FR:reactor/sweep-driver/cloud.track.blocked @req FR:reactor/sweep-driver/cloud.local
   */
  const offer = (w: Work, runId: string, error?: string, blocker: import('./blocker').Blocker = { type: 'unknown', steps: [] }) => {
    offers.set(runId, w);
    // The oldest offers go, with their notices. @req FR:reactor/sweep-driver/memory.caps
    for (const id of offers.keys()) { if (offers.size <= MAX_OFFERS) break; offers.delete(id); runNotices.delete(`local:${id}`); }
    // One notice for a PR: a newer offer replaces the older one. @req FR:reactor/sweep-driver/notice.once
    for (const [id, o] of offers) if (id !== runId && o.key.toLowerCase() === w.key.toLowerCase()) { offers.delete(id); runNotices.delete(`local:${id}`); }
    // A blocked run is a card only when it asks for a choice or an approval. @req FR:reactor/decisions/card.only @req FR:reactor/decisions/card.restate
    if (d.decisions && w.kind !== 'update-status') {
      const label = prLabel(w.key, d.values()['queue.names']);
      const why = clip(error)?.replace(/^The cloud session is blocked: /, '').replace(/\.$/, '');
      const session = d.registry.get(runId)?.url;
      const work = { kind: w.kind as 'review' | 'sweep' | 'assist' | 'comment', repoClass: w.repoClass, ...(w.command ? { command: w.command } : {}) };
      const base = { key: w.key, tag: 'Decide', proposal: '', blocker, work, ...(session ? { session } : {}) };
      if (blocker.type === 'needs-local') {
        const ask = `Run ${label} on this computer?`;
        d.decisions.raise({ ...base, kind: 'run-blocked', ask, problem: why ? `${why}.` : 'The run needs something that is on this computer.', set: ownSet(w.key, ask, why ? `${why}.` : 'The run needs something that is on this computer.', ['Run on this computer', 'The run needs something that is only on this computer.'], 'Leave it') });
      } else if (!d.decisions.open(w.key) && !d.decisions.pendingWork().some((x) => x.key.toLowerCase() === w.key.toLowerCase())) {
        // No card from the report: one run restates what blocks it. @req FR:reactor/decisions/card.restate
        d.decisions.raise({ ...base, kind: 'ai-question', ask: `What should happen with ${label}?`, problem: [why ? `The run stopped: ${why}.` : 'The run stopped with no result.', ...blocker.steps, blocker.link ?? ''].filter(Boolean).join('\n') });
      }
      runNotices.delete(`local:${runId}`);
      emit();
      return;
    }
    // Short text; the cause and the fix go in the details. @req FR:reactor/board-page/notify.pr.short
    runNotices.set(`local:${runId}`, { id: `local:${runId}`, at: new Date(clock.now()).toISOString(), kind: 'error', text: prNotice(prLabel(w.key, d.values()['queue.names']), 'Cloud run stopped.'), details: { explain: `The cloud run of ${prLabel(w.key, d.values()['queue.names'])} stopped${clip(error) ? `: ${clip(error)!.replace(/\.$/, '')}.` : ' with no result.'} Run it on this computer, or open the session to continue it yourself.`, ...(clip(error) ? { cause: clip(error)! } : {}), runLog: true }, fix: 'Run it on this computer, or open the session.', action: { label: 'Run on this computer', path: `/api/runs/${encodeURIComponent(runId)}/local` } });
    emit();
  };

  /** One notice and one History entry when no run could give a question the card shape. @req FR:reactor/decisions/card.restate */
  const noQuestion = (key: string, cause?: string) => {
    record({ key, kind: 'check', action: 'answer', what: "Couldn't post the question on the PR", outcome: 'failed', ...(cause ? { cause } : {}) });
    addNote({ key, kind: 'status', level: 'warning', text: `${prLabel(key, d.values()['queue.names'])} has a question for you. Open the PR.` });
  };
  /** A question in the report of any run is a card, or a restate run when it has another shape. @req FR:reactor/decisions/card.run */
  const raiseAsked = (w: Work, report: string | undefined) => {
    if (!d.decisions || w.steps || w.queued || w.resolve || w.followup || w.kind === 'loop' || w.kind === 'update-status') return;
    const qs = questionSetOf(w.key, report, w.id);
    if (!qs) return;
    const head = headOf(w.key);
    const rest = questionText(report)!.rest;
    d.decisions.raise({ key: w.key, kind: 'ai-question', tag: 'Decide', set: qs.set, ask: clip(qs.set.summary)!, problem: rest, proposal: '', ...(head ? { head } : {}), work: { kind: w.kind as 'review' | 'sweep' | 'assist' | 'comment', repoClass: w.repoClass, ...(w.command ? { command: w.command } : {}) } });
    emit();
  };
  /** The end of a restate run: a card, or nothing when the question is settled. @req FR:reactor/decisions/card.restate */
  const restated = (w: Work, report: string | undefined) => {
    const had = d.decisions?.pendingWork().find((x) => x.key.toLowerCase() === w.key.toLowerCase() && x.restate);
    if (!d.decisions || !had) return;
    const qs = questionSetOf(w.key, report, w.id);
    const set = askCard(qs?.set);
    d.decisions.done(w.key);
    if (set) { const { restate: _r, at: _a, set: _s, answered: _n, ...rest } = had; d.decisions.raise({ ...rest, ...(headOf(w.key) ? { head: headOf(w.key)! } : {}), kind: 'ai-question', set, ask: clip(set.summary)!, problem: set.questions[0]!.context ?? set.summary, proposal: '' }); }
    else if (qs) noQuestion(w.key);
    else record({ key: w.key, kind: 'check', action: 'answer', what: 'The question is settled, so no answer is needed', outcome: 'done' });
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
    if (w.queued === 'ask') { restated(w, out.report); return; }
    if (w.queued === 'work') d.decisions?.done(w.key);
    if (w.kind === 'update-status') {
      netAt = undefined;
      runNotices.delete(`status:${w.key}`);
      // A passed check settles a credential decision that the same check raised. @req FR:reactor/sweep-driver/decision.credential
      if (d.decisions?.list().some((x) => (x.kind === 'credential' || x.kind === 'stale-pin') && x.key.toLowerCase() === w.key.toLowerCase())) d.decisions.clear(w.key);
      record({ key: w.key, kind: 'check', action: 'update-status', what: out.skipped ? 'Left the status comment as it was' : 'Updated the status comment', outcome: 'done', ...(out.skipped ? { items: [out.skipped] } : out.report ? { items: [out.report] } : {}) });
      return;
    }
    // The PRs a report names on its own line wait on another PR. @req FR:reactor/sweep-driver/depends.ai
    if (w.key.includes('#')) { const [rp = '', nn = ''] = w.key.split('#'); d.dependents?.fromAi?.(w.key, reportBlockers(out.report, rp, Number(nn))); }
    // The verdict of a review run, with the head the board showed when it ended. @req FR:reactor/sweep-driver/review.verdict.store
    if (w.kind === 'review') {
      const row = d.board?.()?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === w.key.toLowerCase());
      const v = d.verdicts?.record(w.key, out.report, row?.detail?.head);
      if (v) { log('driver.verdict', { key: w.key, verdict: v }); void d.readBoard?.().catch(() => undefined); }
    }
    if (!d.context || !out.report || !w.key.includes('#')) return;
    void d.context.save(w.key, { report: out.report, ...(out.sessionId ? { sessionId: out.sessionId } : {}) }).then(
      (c) => c.followups.length && addNote({ key: w.key, kind: 'followups', text: `Found ${c.followups.length} follow-up task${c.followups.length === 1 ? '' : 's'}.`, items: [...c.followups] }),
      (x: unknown) => log('driver.context', { key: w.key, error: x instanceof Error ? x.message : String(x) }),
    );
  };
  /**
   * The end of a Loop: one History line with the result, and, for a Loop chained to Autopilot, the label only when the loop ended clean.
   * The chain is marked before the label goes on, so a restart or a second click adds it at most once. A question of the loop is a decision, never a stall.
   * @req FR:reactor/actions/loop.run
   * @req FR:reactor/actions/loop.autopilot
   * @req FR:reactor/actions/loop.autopilot.once
   */
  /**
   * The board says what a run left open, never its report: a PR of the owner with open threads gets one more pass for each head.
   * The merge is tried again as soon as the WIP label is off.
   * @req FR:reactor/sweep-driver/run.threads
   * @req FR:reactor/sweep-driver/merge.ready.after
   */
  const openThreads = async (w: Work, status: string): Promise<void> => {
    if (w.kind === 'update-status') return;
    const k = w.key.toLowerCase();
    merges.delete(k);
    if (status !== 'done' || w.kind !== 'sweep') return;
    await d.loop?.reread(w.key).catch(() => undefined);
    const row = d.board?.()?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === k);
    const head = row?.detail?.head ?? '';
    if (!row || row.detail?.author || !row.detail?.blockers?.threads?.count || installFixes.get(`threads:${k}`) === head) return;
    installFixes.set(`threads:${k}`, head);
    save();
    reruns.set(k, { id: `rerun:threads:${w.key}:${head}`, key: w.key, kind: 'sweep', repoClass: w.repoClass, command: commandFor('sweep', w.repoClass, row.repo, row.number, {}), at: new Date(clock.now()).toISOString() });
  };
  const loopEnded = async (w: Work, why: Entry['why'], status: string, report: string | undefined, error: string | undefined): Promise<void> => {
    if (w.kind !== 'loop' || why === 'shutdown') return;
    try {
      const label = prLabel(w.key, d.values()['queue.names']);
      const req = d.dispatcher.list().find((r) => r.id === w.id);
      if (status === 'done') await d.loop?.reread(w.key).catch(() => undefined);
      const row = d.board?.()?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === w.key.toLowerCase());
      const end = loopEnd({ minutes: Math.round(loopTimeoutMs(d.values()) / 60_000), status, ...(why === 'cancel' ? { cancelledBy: 'owner' } : {}), ...(report ? { report } : {}), ...(error ? { error } : {}), ...(row ? { row } : {}) });
      record({ key: w.key, kind: 'check', action: 'loop', what: end.clean ? 'PR loop finished with nothing left to fix' : `PR loop stopped: ${end.why.replace(/\.$/, '')}`, outcome: 'done', ...(!end.clean && end.items.length ? { items: end.items } : {}) });
      if (!req?.then || req.chained) return;
      // The intent is spent once, whatever the result. @req FR:reactor/actions/loop.autopilot.once
      if (!d.dispatcher.markChained?.(w.id)) return;
      if (end.clean) {
        try {
          await d.loop!.autopilot(w.key);
          record({ key: w.key, kind: 'action', action: 'autopilot', what: 'Turned on Autopilot after a clean loop (chosen by you)', outcome: 'done' });
          runNotices.set(`loop:${w.key}`, { id: `loop:${w.key}`, at: new Date(clock.now()).toISOString(), kind: 'info', text: prNotice(label, 'Turned on Autopilot after a clean loop.'), details: { explain: `The loop of ${label} ended clean, so Reactor turned on Autopilot, as you chose.` }, action: { label: 'Open details', open: 'details' } });
        } catch (x) {
          const cause = x instanceof Error ? x.message.split('\n')[0]! : String(x);
          record({ key: w.key, kind: 'action', action: 'autopilot', what: "Couldn't turn on Autopilot after a clean loop", outcome: 'failed', cause });
          runNotices.set(`loop:${w.key}`, { id: `loop:${w.key}`, at: new Date(clock.now()).toISOString(), kind: 'warning', text: prNotice(label, 'The loop ended clean, but Autopilot was not added.'), details: { explain: `The loop of ${label} ended clean, but Reactor could not turn on Autopilot. Turn it on yourself.`, cause }, fix: 'Turn on Autopilot yourself.', action: { label: 'Open details', open: 'details' } });
        }
      } else {
        d.loop?.clear?.(w.key);
        const q = end.question;
        const qs = q ? questionSetOf(w.key, report, w.id) : undefined;
        if (q && d.decisions) d.decisions.raise({ key: w.key, kind: 'ai-question', tag: 'Decide', ...(qs ? { set: qs.set } : {}), loop: { repoClass: w.repoClass, ...(w.command ? { command: w.command } : {}), ...(req.then ? { then: req.then } : {}) }, ask: clip(q)!, problem: `The loop of ${label} stopped to ask you: ${q} Autopilot was not added.`, proposal: 'Answer on the PR, then run Loop again.' });
        else runNotices.set(`loop:${w.key}`, { id: `loop:${w.key}`, at: new Date(clock.now()).toISOString(), kind: 'warning', text: prNotice(label, 'Autopilot was not added because the loop did not end clean.'), details: { explain: `${end.why} Reactor did not turn on Autopilot.`, ...(end.items.length ? { cause: end.items.join('; ') } : {}) }, fix: 'Open the PR and decide.', action: { label: 'Open details', open: 'details' } });
      }
      emit();
    } catch (x) { log('driver.loop', { key: w.key, error: x instanceof Error ? x.message : String(x) }); }
  };
  /** Whether the hold in `sys` came from a failed read of GitHub, so only a good read lifts it. */
  let sysFromRead: 'read' | 'write' | undefined;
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
  /** One notice for a repo where Reactor cannot merge, with the fix. @req FR:reactor/sweep-driver/merge.bundled.none */
  const mergeBlocked = (key: string, why: string) => {
    const repo = repoOfKey(key);
    const name = repoLabel(repo, d.values()['queue.names']);
    // The fix is on the side of Reactor or GitHub, never a change to the repo. @req FR:reactor/sweep-driver/notice.fix.reactor
    const fix = 'Update or reinstall Reactor, or merge on GitHub.';
    const text = `Cannot merge in ${name}. Update Reactor or merge on GitHub.`;
    runNotices.set(`merge:${repo.toLowerCase()}`, { id: `merge:${repo.toLowerCase()}`, at: new Date(clock.now()).toISOString(), kind: 'warning', text, details: { explain: `Part of Reactor is missing. ${fix}` }, fix, action: { label: 'Open details', open: 'details' } });
    record({ key, kind: 'check', action: 'merge' as never, what: "Couldn't merge it", outcome: 'failed', cause: why });
  };
  /** Each ready PR the merge step looked at: what the board showed, when, and why it did not merge. */
  const merges = new Map<string, { fp: string; at: number; why?: string; ran?: boolean; refused?: string; again?: number }>();
  const mergeFp = (r: import('@xerilium/catalyst-queue/schema').QueueRow) => JSON.stringify([rowActivity(r) ?? '', r.detail?.head ?? '', r.detail?.ci ?? '', r.detail?.mergeState ?? '', r.detail?.applied ?? []]);
  /** A cost prefilter only: it must never skip a PR that `catalyst pr` would merge. @req FR:reactor/sweep-driver/merge.ready @req FR:reactor/sweep-driver/merge.ready.prefilter */
  /** Why the prefilter gives a PR no merge step; undefined when it gets one. */
  const notReady = (r: import('@xerilium/catalyst-queue/schema').QueueRow): string | undefined => {
    const x = r.detail;
    if (!x?.mine) return 'it is not your PR';
    if (!x.autopilot && !x.applied?.includes('autopilot')) return 'no Autopilot label';
    if (x.draft || x.mergeState === 'DRAFT') return 'it is a draft';
    if (x.draftReview) return 'your review on it is not sent';
    if (x.blockers?.conflict || x.mergeState === 'DIRTY') return 'it has a conflict';
    if (x.blockers?.threads) return 'it has open review threads';
    if (x.blockers?.changes) return 'changes are requested';
    if (x.mergeState === 'BEHIND') return 'its branch is behind the base branch';
    if (x.mergeState === 'BLOCKED') return 'GitHub blocks the merge (a required check or review)';
    return undefined;
  };
  const readyToMerge = (r: import('@xerilium/catalyst-queue/schema').QueueRow): boolean => !notReady(r);
  /** PRs that wait only on a running check, with the time of the next read. @req FR:reactor/sweep-driver/merge.waits.watch */
  const watched = new Map<string, { key: string; next: number }>();
  const watchGap = (ci?: number) => Math.min(5 * 60_000, Math.max(2 * 60_000, (ci ?? 0) / 10 || 5 * 60_000));
  /** A read is free next to a person who waits: Reactor does it unasked, and a finished check starts the merge step by the change it makes. */
  const watchChecks = () => {
    for (const [k, w] of watched) {
      if (!merges.has(k)) { watched.delete(k); continue; }
      if (clock.now() < w.next) continue;
      w.next = clock.now() + watchGap(d.ciTime?.(w.key.slice(0, w.key.indexOf('#'))));
      void d.loop?.reread(w.key).catch(() => undefined);
    }
  };
  const rowOf = (k: string) => d.board?.()?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === k);
  /** The PR says why it did not merge, once in the History for each reason. @req FR:reactor/sweep-driver/merge.waits */
  const mergeWaiting = (key: string, why: string) => {
    const k = key.toLowerCase();
    const was = merges.get(k);
    const row = d.board?.()?.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === k);
    merges.set(k, { ...was, fp: row ? mergeFp(row) : '', at: clock.now(), why });
    const running = /failed or running check: .*\(running\)/.test(why) && !why.includes('(failed)');
    if (!running) watched.delete(k);
    else if (!watched.has(k)) {
      // The first read is at three quarters of the usual CI time of the repo, as the run may be under way.
      const ci = d.ciTime?.(key.slice(0, key.indexOf('#')));
      watched.set(k, { key, next: clock.now() + (ci ? ci * 0.75 : watchGap()) });
    }
    const said = running ? `${why} Reactor watches it and merges when it passes.` : why;
    if (running) merges.set(k, { ...merges.get(k)!, why: said });
    // How often the PR, with no change, got the same refusal in a row. @req FR:reactor/sweep-driver/merge.ready.retry.backoff
    const refused = merges.get(k)!.fp;
    merges.set(k, { ...merges.get(k)!, refused, again: was?.why === said && was.refused === refused ? (was.again ?? 0) + 1 : 0 });
    if (was?.why !== said) record({ key, kind: 'check', action: 'merge' as never, what: `Not merged yet: ${mergeNote(why)}${running ? ' Reactor merges it when they pass.' : ''}`, outcome: 'done' });
    emit();
  };
  /**
   * One ready PR at a time gets the merge step, with no AI: when it changes, and else after 30 minutes, doubled for each same refusal with no change.
   * @req FR:reactor/sweep-driver/merge.ready
   * @req FR:reactor/sweep-driver/merge.ready.retry
   * @req FR:reactor/sweep-driver/merge.ready.retry.backoff
   */
  const mergeReadyPrs = () => {
    if (merging || paused) return;
    const ex = d.executors.find((x) => x.merge);
    const b = d.board?.();
    if (!ex || !b) return;
    // A PR that is gone, or off Autopilot, waits on no merge.
    for (const k of merges.keys()) {
      const r = b.rows.find((x) => `${x.repo}#${x.number}`.toLowerCase() === k);
      if (!r || !(r.detail?.autopilot || r.detail?.applied?.includes('autopilot'))) merges.delete(k);
    }
    const row = b.rows.find((r) => {
      const k = `${r.repo}#${r.number}`.toLowerCase();
      // A takeover is the owner's own click, so it merges with Auto-sweep off. @req FR:reactor/sweep-driver/merge.ready.takeover
      if (!(finding() || r.detail?.takenOver || askedMerge.has(k)) || !readyToMerge(r) || busy(k)) return false;
      const m = merges.get(k);
      return !m || m.fp !== mergeFp(r) || clock.now() - m.at >= Math.min(MERGE_RETRY_MS * 2 ** (m.again ?? 0), MERGE_RETRY_MAX_MS);
    });
    if (!row) return;
    const key = `${row.repo}#${row.number}`;
    const k = key.toLowerCase();
    merging = k;
    askedMerge.delete(k);
    merges.set(k, { ...merges.get(k), fp: mergeFp(row), at: clock.now() });
    void ex.merge!({ id: `merge:${key}`, key, kind: 'sweep', repoClass: 'catalyst', ...(installFixes.has(`swept:${k}`) ? { read: Number(installFixes.get(`swept:${k}`)) } : {}), at: new Date(clock.now()).toISOString() })
      .then((r) => {
        if (!r || r.off) return;
        if (r.missing) return mergeBlocked(key, r.missing);
        // The normal sweep reads the comment first; each comment queues one. @req FR:reactor/sweep-driver/merge.read.sweep
        if (r.unread && readDue(k, String(r.unread))) reruns.set(k, { id: `rerun:read:${key}:${r.unread}`, key, kind: 'sweep', repoClass: 'catalyst', command: commandFor('sweep', 'catalyst', row.repo, row.number, {}), at: new Date(clock.now()).toISOString() });
        // A missing pr-loop is work AI can do, once for each head. @req FR:reactor/sweep-driver/merge.waits.loop
        const head = row.detail?.head ?? '';
        if (!r.merged && /pr-loop|PR loop/.test(r.reason ?? '') && installFixes.get(`loop:${k}`) !== head) {
          installFixes.set(`loop:${k}`, head);
          save();
          reruns.set(k, { id: `rerun:loop:${key}:${head}`, key, kind: 'loop', repoClass: 'catalyst', command: commandFor('loop', 'catalyst', row.repo, row.number, d.values()), at: new Date(clock.now()).toISOString() });
        }
        // The board drops a merged PR at its next read; only a PR still here at the next try is said to wait.
        if (r.merged && !merges.get(k)?.ran) { merges.set(k, { ...merges.get(k)!, ran: true }); record({ key, kind: 'check', action: 'merge' as never, what: 'Tried to merge it', outcome: 'done' }); return; }
        mergeWaiting(key, r.merged ? 'Catalyst ran and left the PR open.' : r.reason ?? 'The merge step did not finish.');
      })
      .catch((x: unknown) => log('driver.failure', { key, error: x instanceof Error ? x.message : String(x) }))
      .finally(() => { merging = undefined; api.poke(); });
  };
  /** A failed comment sweep may be a network or sign-in fault, so the comment is marked only after its second failure. @req FR:reactor/sweep-driver/merge.read.sweep.once */
  const readRan = (k: string, read: string, failed: boolean) => {
    const [before] = (installFixes.get(`readfail:${k}`) ?? '').split(':');
    if (failed && before !== read) installFixes.set(`readfail:${k}`, `${read}:${clock.now()}`);
    else { installFixes.set(`read:${k}`, read); installFixes.delete(`readfail:${k}`); if (!installFixes.has(`swept:${k}`)) installFixes.set(`swept:${k}`, '0'); }
    // The run record is pruned, so the comment a sweep read well is kept here. @req FR:reactor/sweep-driver/merge.read.keep
    if (!failed && Number(read) > Number(installFixes.get(`swept:${k}`) ?? 0)) installFixes.set(`swept:${k}`, read);
  };
  const readDue = (k: string, unread: string) => {
    // A mark saved with no swept mark beside it, from before that one was kept, would hold the merge for good: its comment gets one more sweep. @req FR:reactor/sweep-driver/merge.read.keep
    if (installFixes.get(`read:${k}`) === unread && installFixes.has(`swept:${k}`)) return false;
    const [failedFor, at] = (installFixes.get(`readfail:${k}`) ?? '').split(':');
    return failedFor !== unread || clock.now() - Number(at) >= READ_RETRY_MS;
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
    // An edit GitHub cannot find fails again until the PR changes: say the cause, and run no more of it. @req FR:reactor/sweep-driver/status.permanent
    if (error === EDIT_CAUSE) d.status?.block?.(w.key);
    // With no network every PR fails the same way: the one network notice says it, and no PR gets a note. @req FR:reactor/sweep-driver/notice.network
    if (NETWORK_ERROR.test(`${error ?? ''} ${output ?? ''}`)) { netAt = clock.now(); runNotices.delete(id); log('driver.network', { key: w.key }); return; }
    // The notice names the PR by its friendly name, says the first error line, and opens the log for the rest. @req FR:reactor/sweep-driver/status.history.plain @req FR:reactor/sweep-driver/block.notice.names.pr
    // A registry that refuses the sign-in needs a credential only the owner has: one Needs decision row names it, never a notice. @req FR:reactor/sweep-driver/decision.credential
    const pin = /^The PR pins (\S+) (\S+), which the registry does not have\.$/.exec(error ?? '');
    const denied = /^The package registry (\S+) denied access(?: to (.+))?\.$/.exec(error ?? '');
    // A PR of the owner carries no author on the board. @req FR:reactor/sweep-driver/decision.credential
    const mine = d.board?.()?.rows.some((r) => `${r.repo}#${r.number}`.toLowerCase() === w.key.toLowerCase() && !r.detail?.author);
    // Another cause settles the row of a denial. @req FR:reactor/sweep-driver/decision.credential
    if (!denied && d.decisions?.list().some((x) => x.kind === 'credential' && x.key.toLowerCase() === w.key.toLowerCase())) d.decisions.clear(w.key);
    if (d.decisions && (pin || denied)) {
      const label = prLabel(w.key, d.values()['queue.names']);
      // @req FR:reactor/decisions/card.retired.work
      // A stale pin is work for AI, queued with no card. @req FR:reactor/decisions/card.retired.work
      if (pin) d.decisions.raise({ key: w.key, kind: 'stale-pin', tag: 'Update the PR', ask: 'Update the PR, so it pins a version the registry has', problem: error!, proposal: '', task: stalePinTask(pin[1]!, pin[2]!) });
      else d.decisions.raise({ key: w.key, kind: 'credential', tag: 'Registry access', set: ownSet(w.key, `Ready to try ${denied![1]} again?`, `${denied![1]} needs more access to read ${denied![2] ?? `a package ${label} needs`}.`, ['Try again', mine ? 'Run the command first.' : 'Add the token first.'], 'Leave this PR'), ask: mine ? 'Run gh auth refresh -s read:packages, then select Try again' : `Add a token for ${denied![1]} to ~/.npmrc, then select Try again`, problem: `${denied![1]} needs more access to read ${denied![2] ?? `a package ${label} needs`}.${mine ? '' : ' Reactor does not use your gh sign-in for a PR by someone else.'}`, proposal: mine ? 'Run the command in a terminal and approve it on GitHub.' : 'The token needs the read:packages scope.' });
      record({ key: w.key, kind: 'check', action: 'update-status', what: "Couldn't update the status comment", outcome: 'failed', ...(error ? { cause: error } : {}) });
      runNotices.delete(`status:${w.key}`);
      return;
    }
    const text = prNotice(prLabel(w.key, d.values()['queue.names']), 'Status update failed.');
    const next = d.status?.blocked?.(w.key) ? 'Reactor waits until the PR changes.' : 'Reactor tries again at the next status update.';
    details.set(`status:${w.key}`, { key: w.key, output: error ?? '' });
    runNotices.set(`status:${w.key}`, { id: `status:${w.key}`, at: new Date(clock.now()).toISOString(), kind: 'info', text, details: { explain: `The status update of ${prLabel(w.key, d.values()['queue.names'])} failed. ${next}`, ...(error ? { cause: clip(error)! } : {}), runLog: true }, fix: next, action: retryAction(`status:${w.key}`) });
    record({ key: w.key, kind: 'check', action: 'update-status', what: "Couldn't update the status comment", outcome: 'failed', ...(error ? { cause: error } : {}) });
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
    const text = n.kind === 'build' ? (error ?? `Catalyst could not build itself in ${repo}. Open the log.`).replaceAll(repo, name) : n.need ? `${name} needs Catalyst ${n.need} or later to read ${prLabel(w.key, d.values()['queue.names'])}. Upgrade Catalyst.` : branchOld ? `Update the branch of ${prLabel(w.key, d.values()['queue.names'])} to get a newer Catalyst.` : n.kind === 'wrong' ? `${name} has a different catalyst command. Remove that package, then try again.` : n.kind === 'old' ? `Upgrade Catalyst in ${name} so Reactor can update PRs.` : `Install Catalyst in ${name} to start runs.`;
    details.set(id, { key: w.key, output: n.details ?? error ?? text });
    // A build that fails is tried once more; the second failure is a Needs decision row with the cause. @req FR:reactor/decisions/card.retired
    if (n.kind === 'build' && d.decisions && !buildTried.has(repo.toLowerCase())) {
      buildTried.add(repo.toLowerCase());
      reruns.set(w.key.toLowerCase(), { ...w, id: rerunOf(w.id), at: new Date(clock.now()).toISOString() });
      addNote({ key: w.key, kind: 'status', level: 'warning', text: `${text} Reactor tries once more.`, ...(n.details ? { items: [n.details] } : {}) });
      emit();
      return;
    }
    buildTried.delete(repo.toLowerCase());
    failedWork.set(id, w);
    runNotices.set(id, { id, at: new Date(clock.now()).toISOString(), kind: 'error', text: prNotice(branchOld ? prLabel(w.key, d.values()['queue.names']) : name, 'Catalyst is not ready.'), details: { explain: text, ...(n.details ? { cause: n.details } : {}), runLog: true }, action: retryAction(id) });
    if (!notes.some((x) => x.key === w.key && x.text === text)) addNote({ key: w.key, kind: 'status', level: 'error', text, ...(n.details ? { items: [n.details] } : {}) });
    emit();
  };

  /** A label step that failed: the run goes on, with one warning in the log and in History. @req FR:reactor/sweep-driver/wip.fail */
  /** The time of the decisions notice: set when the count first shows, and moved when it changes, so the notice rises when something new waits. */
  let decisionsCount = 0;
  let decisionsStamp = '';
  const decisionsAt = (n: number): string => { if (n !== decisionsCount) { decisionsCount = n; decisionsStamp = new Date(clock.now()).toISOString(); } return decisionsStamp; };
  const { wipFailed, wipOn, wipOff, found: wipLabelFound } = createWip({ d, log, addNote, reviewed: (key) => !!boardRow(key.toLowerCase())?.detail?.author && !botAuthored(key), noLabel: (repo) => {
    if (!d.wip?.create) return;
    const id = `wip-label:${repo.toLowerCase()}`;
    const name = repoLabel(repo, d.values()['queue.names']);
    const text = `${name} has no ${d.wip.label()} label. Reactor works without it; the label tells other AI sessions to leave a PR alone.`;
    // One click adds it. @req FR:reactor/sweep-driver/wip.nolabel.add
    runNotices.set(id, { id, at: new Date(clock.now()).toISOString(), kind: 'info', text, details: { explain: text }, action: { label: 'Add label', path: `/api/driver/wip-label/${repo}` } });
  } });

  const execute = async (w: Work, ex: SweepExecutor, e: Entry): Promise<void> => {
    // @req FR:reactor/sweep-driver/cloud.track.timeout
    // A cloud run past its wall clock ends only its tracking. A run on this Mac has a generous safety limit: a slow run is normal, but a hung agent never holds a slot. @req FR:reactor/sweep-driver/run.timeout.flag @req FR:reactor/sweep-driver/run.timeout.local
    const wall = ex.place === 'cloud' ? (ex.timeoutMs?.() ?? timeoutMs(d.values())) : w.kind === 'update-status' ? Math.min(STATUS_LIMIT_MS, localTimeoutMs(d.values())) : w.kind === 'loop' ? loopTimeoutMs(d.values()) : localTimeoutMs(d.values());
    const stopTimer = clock.after(() => { e.why = 'timeout'; e.ac.abort(); }, wall);
    let status: Exclude<RunStatus, 'starting' | 'running'> = 'failed';
    let error: string | undefined;
    let exitCode: number | undefined;
    let noRetry: boolean | undefined;
    let refused: import('./runner').Refusal[] | undefined;
    let output: string | undefined;
    let more: { setup?: SetupNeed; offerLocal?: boolean; blocker?: import('./blocker').Blocker; waits?: string[] } = {};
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
        // Work that moves from the cloud to this Mac takes what stopped it along. @req FR:reactor/chat/activity.place
        const before = ex.place === 'cloud' ? undefined : d.registry.list().filter((r) => r.id !== e.runId && sameKey(r.key, w.key) && r.kind !== 'server' && r.kind !== 'update-status').at(-1);
        const stopped = before?.backend === 'cloud' && before.status !== 'done' && before.error ? `The cloud run stopped: ${before.error}` : undefined;
        const told = c && stopped ? { ...c, lastReport: [c.lastReport, stopped].filter(Boolean).join('\n') } : c;
        if (told) run = { ...w, context: told, ...(told.sessionId && ex.place !== 'cloud' ? { resume: told.sessionId } : {}) };
      }
      try {
        out = await ex.run(run, { signal: e.ac.signal, runId: e.runId, phase: phaseMark, live: (l) => { e.live = l; emit(); }, session: (sid) => { d.registry.update(e.runId, { sessionId: sid }); emit(); }, spawned: (i) => { d.registry.update(e.runId, { backend: i.backend, status: 'running', ...(i.pid !== undefined ? { pid: i.pid } : {}), ...(i.url ? { url: i.url } : {}), ...(i.command ? { command: i.command } : {}), ...(i.ranWith ? { ranWith: i.ranWith } : {}), ...(i.ranArgs ? { ranArgs: i.ranArgs } : {}), ...(i.outFile ? { outFile: i.outFile } : {}), ...(i.procStart !== undefined ? { procStart: i.procStart } : {}), ...(i.cwd ? { cwd: i.cwd } : {}), ...(i.model ? { model: i.model } : {}), ...(i.effort ? { effort: i.effort } : {}) }); } });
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
      more = { ...(out.setup ? { setup: out.setup } : {}), ...(out.offerLocal ? { offerLocal: true } : {}), ...(out.blocker ? { blocker: out.blocker } : {}), ...(out.waits ? { waits: out.waits } : {}), ...(out.refused?.length ? { refused: true } : {}) };
      status = e.ac.signal.aborted ? (e.why === 'timeout' ? 'timeout' : 'cancelled') : out.status;
      // A Loop that times out says so plainly and never runs again by itself. @req FR:reactor/actions/loop.timeout
      if (status === 'timeout' && w.kind === 'loop' && ex.place !== 'cloud') { error = `Timed out after ${Math.round(wall / 60_000)} min`; noRetry = true; }
      else if (status === 'timeout' && ex.place !== 'cloud' && !error) error = `The run went past its time limit of ${Math.round(wall / 60_000)} min, so Reactor stopped it.`;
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
      const ranNothing = status === 'failed' && (!!out.setup || !!fatalReason(error));
      if (w.resolve && !ranNothing) {
        const label = prLabel(w.key, d.values()['queue.names']);
        if ((status as string) === 'done') {
          const orig = resolveOrigin.get(w.key.toLowerCase());
          resolveOrigin.delete(w.key.toLowerCase());
          // A resolved branch is a change of state: the rerun may start at once. @req FR:reactor/sweep-driver/run.retry.cancel
          if (orig) cancelledAt.delete(rerunOf(orig.id));
          if (orig) { const { resolve: _r, resolvePush: _p, folderKind: _f, ...rest } = orig; reruns.set(w.key.toLowerCase(), { ...rest, ...(out.kept ? { resolved: true } : {}), id: rerunOf(orig.id), at: new Date(clock.now()).toISOString() }); }
          d.decisions?.clear(w.key); record({ key: w.key, kind: 'check', action: 'rebase', what: 'Resolved the merge conflicts', outcome: 'done' }); }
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
            record({ key: w.key, kind: 'check', action: 'rebase', what: "Couldn't resolve the merge conflicts", outcome: 'failed', cause: 'The AI asked a question.' });
          } else if (tried < MAX_RESOLVES) {
            // Another fresh session, after a wait that doubles. @req FR:reactor/sweep-driver/prep.resolve.limit
            const orig = resolveOrigin.get(k);
            resolves.set(k, { key: w.key, files: w.resolve, repoClass: w.repoClass, at: new Date(clock.now()).toISOString(), notBefore: clock.now() + RESOLVE_WAIT_MS * 2 ** (tried - 1), ...(orig ? { orig } : {}) });
          } else resolveFailed(w, w.resolve, error);
        } else if ((status as string) !== 'done' && w.decision) d.decisions?.reopen(w.key);
      }
      // A run that replaces the package settles its decision. @req FR:reactor/decisions/card.retired.own
      if (w.decision && !ranNothing) { if (status === 'done') d.decisions?.clear(w.key); else d.decisions?.reopen(w.key); }
      // The run went on despite the problem. @req FR:reactor/sweep-driver/severity @req FR:reactor/sweep-driver/context.resume.lost
      if (out.warning) addNote({ key: w.key, kind: 'context', level: 'warning', text: out.warning });
      // The action ran: the count of resolve runs starts again. @req FR:reactor/sweep-driver/prep.resolve.limit
      if (status === 'done' && !w.resolve) resolveRuns.delete(w.key.toLowerCase());
      if (out.sessionId) d.registry.update(e.runId, { sessionId: out.sessionId });
      if (status === 'done') after(w, out);
      if (!out.detached && (status === 'done' || out.blocker)) raiseAsked(w, out.report);
      // A sweep that ends well and asks nothing has settled the older question. @req FR:reactor/decisions/card.stale.settled
      const old = d.decisions?.open(w.key);
      if (status === 'done' && !out.detached && !ranNothing && w.kind === 'sweep' && old?.kind === 'ai-question' && !old.loop && !old.files && !questionSetOf(w.key, out.report, w.id)) {
        d.decisions!.clear(w.key);
        record({ key: w.key, kind: 'check', action: 'answer', what: 'The sweep settled the question, so no answer is needed', outcome: 'done' });
      }
      if (out.noMerge) mergeBlocked(w.key, out.noMerge);
      if (out.mergeWaits) mergeWaiting(w.key, out.mergeWaits);
      if (!out.detached) await loopEnded(w, e.why, status, out.report, error);
      if (!out.detached) await openThreads(w, status);
    } finally { stopTimer(); }
    // A run let go at quit keeps working: the registry keeps it active, and the next host adopts it. @req FR:reactor/sweep-driver/run.survive
    if (detached && e.why === 'shutdown') { log('driver.detached', { key: w.key, request: w.id, run: e.runId }); return; }
    // An older Catalyst assigns the bot that wrote the PR, which GitHub refuses: nothing is lost. @req FR:reactor/sweep-driver/status.permanent.bot
    if (w.kind === 'update-status' && status === 'failed' && error === EDIT_CAUSE && botAuthored(w.key)) {
      d.status?.block?.(w.key);
      record({ key: w.key, kind: 'check', action: 'update-status', what: 'Status update skipped: GitHub assigns no bot', outcome: 'done' });
      status = 'done'; error = undefined;
    }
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
    const w: Work = { id: r.request ?? `adopt:${r.id}`, key: r.key, kind: (r.kind === 'update-status' || r.kind === 'server' ? 'review' : r.kind) as Work['kind'], repoClass: 'catalyst', at: r.startedAt, ...(r.request?.startsWith('followup:') ? { followup: r.request.slice('followup:'.length) } : {}) };
    // @req FR:reactor/followups/track.keep.adopt
    if (w.followup) d.followups?.resumed(w.followup, r.id);
    const e: Entry = { runId: r.id, key: r.key, runKind: r.kind, ac: new AbortController(), ...(r.request ? { request: r.request } : {}), done: Promise.resolve() };
    e.live = { open: () => h.open?.() ?? false, send: (t) => h.send?.(t) ?? false, interrupt: () => h.interrupt?.() ?? false, session: () => h.session?.() };
    inflight.set(keyOf(r.key, r.kind), e);
    entries.set(r.id, e);
    e.ac.signal.addEventListener('abort', () => (e.why === 'shutdown' ? h.release?.() : h.cancel()), { once: true });
    // An adopted run has the same safety limit, counted from the adoption. @req FR:reactor/sweep-driver/run.timeout.local
    const wall = w.kind === 'loop' ? loopTimeoutMs(d.values()) : localTimeoutMs(d.values());
    const stopTimer = clock.after(() => { e.why = 'timeout'; e.ac.abort(); }, wall);
    log('driver.adopt', { key: r.key, run: r.id, pid: r.pid });
    const free = r.cwd ? d.holdFolder?.(r.cwd) : undefined;
    e.done = h.done.finally(() => free?.()).then(async (res) => {
      if (e.why === 'shutdown') { stopTimer(); return; }
      // A refused step, or a report that asks the owner to allow one, is a fault of Reactor: no retry, and the doctor looks at it. @req FR:reactor/sweep-driver/run.survive.refused
      const complaint = res.ok && res.report && res.refused?.length ? PERMISSION_COMPLAINT.exec(res.report)?.[0] : undefined;
      const refused = res.refused?.length && (!res.ok || complaint) ? res.refused : undefined;
      const error = e.why === 'timeout' ? (w.kind === 'loop' ? `Timed out after ${Math.round(wall / 60_000)} min` : `The run went past its time limit of ${Math.round(wall / 60_000)} min, so Reactor stopped it.`) : complaint ? 'A step needs permission. Reactor is finding the cause.' : res.error;
      stopTimer();
      const status = e.ac.signal.aborted ? (e.why === 'timeout' ? 'timeout' : 'cancelled') : res.cancelled ? 'cancelled' : res.ok && !refused ? 'done' : 'failed';
      if (res.sessionId) d.registry.update(r.id, { sessionId: res.sessionId });
      // The first line of the final report is the outcome line of the run. @req FR:reactor/chat/activity.detail
      const outcome = res.report?.split('\n').map((x) => x.replace(/^[#>*\s-]+/, '').trim()).find(Boolean);
      if (outcome) d.registry.update(r.id, { outcome: outcome.slice(0, 200) });
      if (status === 'done') after(w, { status: 'done', ...(res.report ? { report: res.report } : {}), ...(res.sessionId ? { sessionId: res.sessionId } : {}) });
      if (status === 'done') raiseAsked(w, res.report);
      await loopEnded(w, e.why, status, res.report, error);
      await openThreads(w, status);
      // The label an earlier host added for this run goes when the run ends. @req FR:reactor/sweep-driver/wip.survive
      return wipOff(r.id).then(() => { end(w, e, status, error, res.exitCode, !!refused, refused ? { refused: true } : {}); if (refused && status === 'failed') void doctorRefused(w, r.id, refused as never, error); });
    }).catch((x: unknown) => { d.registry.finish(r.id, 'failed'); log('driver.failure', { key: r.key, run: r.id, error: x instanceof Error ? x.message : String(x) }); }).finally(() => { inflight.delete(keyOf(r.key, r.kind)); entries.delete(r.id); emit(); if (!stopped) void api.tick(); });
  };

  const begin = (w: Work, ex: SweepExecutor): void => {
    const rk = runKind(w);
    if (w.id.startsWith('status:')) { d.status?.started(w.key); if (reruns.get(w.key.toLowerCase())?.id === w.id) reruns.delete(w.key.toLowerCase()); }
    else if (isAuto(w.id)) { d.auto?.started(w.key); updatesSinceReview = w.kind === 'review' ? 0 : updatesSinceReview + 1; }
    else if (w.id.startsWith('resolve:')) { resolveRuns.set(w.key.toLowerCase(), (resolveRuns.get(w.key.toLowerCase()) ?? 0) + 1); const r = resolves.get(w.key.toLowerCase()); if (r?.orig) resolveOrigin.set(w.key.toLowerCase(), r.orig); resolves.delete(w.key.toLowerCase()); }
    else if (w.id.startsWith('rerun:')) reruns.delete(w.key.toLowerCase());
    else if (w.queued || w.id.startsWith('steps:') || w.id.startsWith('followup:')) { /* no request: the steps state or the suggested task store holds it */ }
    else if (!w.id.startsWith('comment:') && !d.dispatcher.claim(w.id)) return;
    // The merge is tried again after the run that clears its refusal. @req FR:reactor/sweep-driver/merge.waits.loop
    if (/^rerun:(loop|read):/.test(w.id)) merges.delete(w.key.toLowerCase());
    trail(w.id, 'started');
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
      if (halted.has(id) || c.delivery === 'delivered' || c.delivery === 'seen') continue;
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
      const text = `No run started in ${Math.floor(for_ / 60_000)} min. Select Try again.`;
      addNote({ key: 'driver-stall', kind: 'status', level: 'error', text });
      // @req FR:reactor/sweep-driver/notice.action
      runNotices.set('stall', { id: 'stall', at: new Date(clock.now()).toISOString(), kind: 'error', text, details: { explain: 'Try again restarts all waiting runs. If this repeats, send feedback.', runLog: true }, action: retryAction('stall') });
      emit();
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
    if (parked) by.set('waiting for the PR to change', parked);
    return [...by].map(([k, n]) => `${n} ${n === 1 ? 'item' : 'items'}: ${k}`).join('; ');
  };
  /** The holds of the last look, by work id: the cause a governor or a gate gave. */
  let lastWhy = new Map<string, string>();
  const draftNoted = new Set<string>();
  const kindOfRow = (r: { group?: string; detail?: { autopilot?: boolean } }) => !!r.group && (r.group in AUTO_ACTION || r.group === 'changes' || r.group === 'sweep' || !!r.detail?.autopilot);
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
    toldKeys.add(w.key.toLowerCase());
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
    failureNotice(w, runId, error, res?.cause ?? error);
    attachReport(`doctor:${k}`, res?.report);
  };
  /** The bug report sits with the details of the notice, which have a Copy action. @req FR:reactor/sweep-driver/doctor.report */
  const attachReport = (id: string, report: string | undefined) => {
    const x = details.get(id);
    if (report && x) details.set(id, { key: x.key, output: [report, x.output].filter(Boolean).join('\n\n') });
  };
  /** A parked work: the doctor looks, and a fix it applied starts the work again by itself. @req FR:reactor/sweep-driver/doctor.park */
  const investigate = async (w: Work, runId: string, error: string | undefined) => {
    const id = `doctor:${w.key.toLowerCase()}`;
    const res = await (d.doctor?.diagnose({ key: w.key, kind: 'loop', runId, ...(error ? { error } : {}) }) ?? Promise.resolve(undefined)).catch((x: unknown) => { log('driver.failure', { error: x instanceof Error ? x.message : String(x) }); return undefined; });
    if (!runNotices.has(id)) return;
    if (res?.action === 'fixed') restart(id, 'follow-up');
    else attachReport(id, res?.report);
  };
  /** The one action of a blocked notice. @req FR:reactor/sweep-driver/notice.action */
  const retryAction = (id: string) => ({ label: 'Try again', path: `/api/driver/notices/${encodeURIComponent(id)}/retry` });
  /** Starts again the work a notice is about: no wait, no park, and the request asked again. */
  const restart = (id: string, origin: 'owner' | 'follow-up'): boolean => {
    if (id === 'stall') { cancelledAt.clear(); failedAt.clear(); gaveUp.clear(); runNotices.delete(id); emit(); api.poke(); return true; }
    const k = details.get(id)?.key;
    if (!k) return false;
    if (id.startsWith('status:')) { runNotices.delete(id); api.retryStatus(k); return true; }
    const w = failedWork.get(id);
    for (const [rid, p] of repeats) if (p.key.toLowerCase() === k.toLowerCase()) repeats.delete(rid);
    if (w) {
      failedWork.delete(id);
      toldKeys.delete(k.toLowerCase());
      runNotices.delete(id);
      // A request is asked for again; every other work returns to its group.
      if (w.resolve) resolves.set(k.toLowerCase(), { key: w.key, files: w.resolve, repoClass: w.repoClass, at: new Date(clock.now()).toISOString() });
      else if (baseId(w.id).startsWith('comment:')) halted.delete(baseId(w.id));
      else if (!isAuto(w.id)) d.dispatcher.dispatch?.({ key: w.key, kind: w.kind as 'sweep', repoClass: w.repoClass, ...(w.command ? { command: w.command } : {}), origin });
      emit();
    }
    api.clearWait(k);
    return true;
  };
  /** The trail of a request as one line, for the details of a failure notice. @req FR:reactor/sweep-driver/run.reason */
  const trailText = (id: string): string => { const t = d.dispatcher.trail?.(id) ?? []; return t.length ? t.map((x) => `${x.state}${x.reason ? ` (${x.reason.replace(/\.$/, '')})` : ''}`).join(', then ') + '.' : 'Reactor ran the update, then looked for the cause of the failure.'; };
  /** One plain notice for a run that failed for a cause of Reactor: what failed, why, and the run log. @req FR:reactor/sweep-driver/doctor.escalate @req FR:reactor/sweep-driver/notice.copy */
  const failureNotice = (w: Work, runId: string, error: string | undefined, cause: string | undefined) => {
    const id = `doctor:${w.key.toLowerCase()}`;
    const verb = w.resolve ? 'rebase' : w.kind === 'review' ? 'review' : baseId(w.id).startsWith('comment:') ? 'answer a comment on' : 'update';
    const label = prLabel(w.key, d.values()['queue.names']);
    details.set(id, { key: w.key, output: error ?? '' });
    failedWork.set(id, w);
    toldKeys.add(w.key.toLowerCase());
    // One short line; the full cause, the exact step, and the choices are in the details. @req FR:reactor/board-page/notify.pr.short @req FR:reactor/board-page/notify.details.flyout
    const noun = w.resolve ? 'Rebase' : w.kind === 'review' ? 'Review' : baseId(w.id).startsWith('comment:') ? 'Answer' : 'Update';
    const text = prNotice(label, `${noun} failed.`);
    runNotices.set(id, { id, at: new Date(clock.now()).toISOString(), kind: 'error', text, details: { explain: `Reactor could not ${verb} ${label}. ${sentence(cause ?? error ?? noReason())}`, cause: sentence(cause ?? error ?? noReason()), tried: trailText(w.id), runLog: true }, group: `run.failed:${repoOfKey(w.key)}`, groupTitle: `Runs failed in ${repoLabel(repoOfKey(w.key), d.values()['queue.names'])}`, action: retryAction(id) });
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
    failedWork.set(id, { ...w, resolve: files });
    runNotices.set(id, { id, at: new Date(clock.now()).toISOString(), kind: 'error', text: prNotice(label, 'Rebase failed.'), details: { explain: `Reactor could not rebase ${label}. The AI session did not resolve the conflict in ${filesText(files)}.`, ...(clip(error) ? { cause: clip(error)! } : {}), runLog: true }, group: `run.failed:${repoOfKey(w.key)}`, groupTitle: `Runs failed in ${repoLabel(repoOfKey(w.key), d.values()['queue.names'])}`, action: retryAction(id) });
    record({ key: w.key, kind: 'check', action: 'rebase', what: "Couldn't resolve the merge conflicts", outcome: 'failed', ...(error ? { cause: error } : {}) });
    gaveUp.set(k, clock.now() + RESOLVE_REST_MS);
    resolveOrigin.delete(k);
    emit();
  };
  /** The question of a PR the AI gave up on: what happened, and what the owner can say. @req FR:reactor/sweep-driver/queue.waiting.gone */

  // The queue is built once for the calls of one turn of the loop, so a view that asks for it three times pays once. A change through `emit` drops it. @req NFR:reactor/sweep-driver/perf.tick
  let snap: import('./types').QueueSnapshot | undefined;
  const queueNow = (): import('./types').QueueSnapshot => {
    if (snap) return snap;
    const q = buildQueueNow();
    snap = q;
    queueMicrotask(() => { if (snap === q) snap = undefined; });
    return q;
  };
  const buildQueueNow = (): import('./types').QueueSnapshot => buildQueueSnapshot({
    d, clock, pending, autoItems, skipWhy, holdWhy, gates, merges, rerunWhy, busy, blocked, failing, holding, isAuto, isAiRun, STARVE_MS, BACKOFF_MS, SNAPSHOT_ITEMS, lastWhy, failedAt, repeats, inflight, told: toldKeys,
    get sys() { return sys; }, get draining() { return draining; }, get paused() { return paused; },
  });
  /** Writes the queue to the log as one line. @req FR:reactor/sweep-driver/snapshot.log */
  /** The snapshot goes to the log when the queue changed, and as a heartbeat every 5 minutes. @req NFR:reactor/sweep-driver/snapshot.log */
  let lastShape = '';
  let lastLogAt = -Infinity;
  const logQueue = (force = false) => { const q = queueNow(); const shape = JSON.stringify([q.counts, q.hold, q.sweepActive, q.items.slice(0, 60).map((i) => [i.key, i.state, i.kind, i.sub, i.why])]); const t = clock.now(); if (!force && shape === lastShape && t - lastLogAt < HEARTBEAT_MS) return q; lastShape = shape; lastLogAt = t; log('driver.snapshot', { counts: q.counts, ...(q.hold ? { hold: q.hold } : {}), items: q.items.slice(0, 60), more: Math.max(0, q.items.length - 60), sweepActive: q.sweepActive, phases: phaseSummary(d.registry.list()), quickSlots: quickPlanNow() }); return q; };
  const waiting = (reason: () => string, queued: () => number) => {
    const text = reason();
    if (text === lastWait) return;
    lastWait = text;
    if (text) log('driver.wait', { reason: text, queued: queued() });
  };
  /** The one reason all pending work waits. @req FR:reactor/sweep-driver/release.unheld */
  const sayWhy = (text: string) => { lastWhy = new Map(pending().map((w) => [w.id, text])); };
  const { watchBots, resolveOrAskBot } = createBots({ d, clock, botWait, resolves, save, record, tick: () => api.tick() });
  const { parkable, repeatSeen, repeatHeld } = createRepeat({ d, clock, repeats, save, log, record, emit, runNotices, failureNotice, investigate: (w, runId, error) => { void investigate(w, runId, error); }, isAuto });
  /** The PRs the owner handed off, in lower case; a GitHub assignee alone holds nothing. @req FR:reactor/sweep-driver/handoff.hold */
  const awayKeys = fromBoard((r) => !!r.detail?.handedOff);
  /**
   * A PR that went to another person drops its work once: what the owner asks after that runs. A PR the board does not show keeps its state.
   * @req FR:reactor/sweep-driver/handoff.stop
   */
  const handOffs = () => {
    const b = d.board?.();
    if (!b) return;
    const now = awayKeys();
    const shown = new Set(b.rows.map((r) => `${r.repo}#${r.number}`.toLowerCase()));
    const before = known;
    const next = new Set([...[...(before ?? [])].filter((k) => !shown.has(k)), ...now]);
    known = next;
    if (before) for (const k of now) if (!before.has(k)) api.release(k);
    if (!before || before.size !== next.size || [...next].some((k) => !before.has(k))) save();
  };
  /**
   * A wait ends when the PR shows another state than after its run. A decision an earlier host raised for a wait closes.
   * @req FR:reactor/sweep-driver/run.wait
   */
  const settleWaits = () => {
    for (const x of d.decisions?.list() ?? []) if (x.kind === 'run-blocked' && x.blocker && (x.blocker.type === 'waiting' || (x.blocker.type === 'needs-owner' && onlyWaits(x.blocker.steps)))) { waitOn(x.key, x.blocker.steps); d.decisions!.clear(x.key); save(); }
    const b = d.board?.();
    if (!b) return;
    // A commit or a comment after a question may have answered it: a run looks before the card shows again. @req FR:reactor/decisions/card.fresh
    for (const x of d.decisions?.list() ?? []) {
      if (x.kind !== 'ai-question' || x.answered || x.set?.source) continue;
      const row = b.rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === x.key.toLowerCase());
      const latest = Math.max(Date.parse(row?.detail?.headAt ?? '') || 0, Date.parse(row?.detail?.saidAt ?? '') || 0);
      if (latest > Date.parse(x.at)) d.decisions!.restate(x.key);
    }
    for (const r of b.rows) {
      const k = `${r.repo}#${r.number}`.toLowerCase();
      const g = gates.get(k);
      if (!g) continue;
      // A failed check with no rerun has nothing left to wait for. @req FR:reactor/sweep-driver/run.wait.ci
      if (g.on === 'CI' && Date.parse(b.at) > g.at && r.detail?.ci === 'failing' && !rerunWhy(k)) { gates.delete(k); save(); continue; }
      const fp = JSON.stringify([rowActivity(r) ?? '', r.detail?.ci ?? '', r.detail?.waitingReview ?? '']);
      if (g.fp === undefined) { if (Date.parse(b.at) > g.at) { g.fp = fp; save(); } }
      else if (g.fp !== fp) { gates.delete(k); save(); }
    }
  };
  let filledAt = -Infinity;
  let passFn: (() => void | Promise<void>) | undefined;
  const passed = () => { try { void Promise.resolve(passFn?.()).catch(() => undefined); } catch { /* a watcher never stops the sweep */ } };
  const look = async () => {
    await watchBots();
    settleWaits();
    // A PR the sweep acts on starts when a place is free, not at the next timed look: the worklist fills from the board each minute, unless work that can start waits: a parked or held item is no such work. @req FR:reactor/sweep-driver/auto.idle.never
    if (d.auto?.fill && enabled() && !draining && !holding() && clock.now() - filledAt >= 60_000 && inflight.size < (d.governor.capacity(usage()).meters.find((m) => m.kind === 'sessions')?.limit ?? Infinity) && !pending().length) { filledAt = clock.now(); await d.auto.fill().catch(() => undefined); passed(); }
    // The brief of the next three Focus cards is asked once, never for the whole board. @req FR:reactor/sweep-driver/brief.lazy
    if (d.briefs && !paused && enabled()) await d.briefs.run().catch(() => undefined);
    // A hold ends on evidence: a run that passes, or the end of the wait with nothing queued to prove it, so the notice never outlives its cause. @req FR:reactor/sweep-driver/breaker.clear
    if (sys && !holding() && !inflight.size && !stopped && !pending().length) { log('driver.unhold', { reason: sys.reason, why: 'expired' }); sys = undefined; emit(); }
    if (!stopped) handOffs();
    if (!stopped && !draining) mergeReadyPrs();
    if (!stopped && !draining && !paused) watchChecks();
    if (!stopped && !draining) rerunChecks();
    if (!stopped && !draining) unstick();
    if (!stopped) await tidyQueue().catch((x: unknown) => log('driver.failure', { error: x instanceof Error ? x.message : String(x) }));
    // A request the owner asks for runs at once, whatever Auto-sweep says; Pause holds only the background sweeps. @req FR:reactor/sweep-driver/run.now
    // A quit when done starts nothing new. @req FR:reactor/sweep-driver/run.stop.quit.done
    if (stopped || draining) return;
    deliver();
    // The steps of the suggested tasks: clone, auto-start, restart, and drop. @req FR:reactor/followups/policy
    d.followups?.tick();
    // The threads an agent answered are resolved by the host, a few at a time. @req FR:reactor/sweep-driver/resolve.threads
    void d.resolver?.tick(record).catch(() => undefined);
    void d.dependents?.tick(record).catch(() => undefined);
    // A PR held for a draft review of the owner is told once, in the History. @req FR:reactor/sweep-driver/auto.draft
    const heldNow = new Set((d.board?.()?.rows ?? []).filter((r) => r.detail?.draftReview && kindOfRow(r)).map((r) => `${r.repo}#${r.number}`));
    for (const key of heldNow) if (!draftNoted.has(key)) { draftNoted.add(key); record({ key, kind: 'check', action: 'draft-review', what: 'Waiting: You have a draft review on this PR. Publish or delete it so AI can work.', outcome: 'done' }); }
    for (const key of draftNoted) if (!heldNow.has(key)) draftNoted.delete(key);
    // Work whose place needs setup waits for the owner's choice, and starts on a later look. @req FR:reactor/sweep-driver/cloud.hold
    const setupHeld = holdForSetup(pending());
    // A systemic cause holds every run until its next try. @req FR:reactor/sweep-driver/breaker.recheck
    if (blocked() || failing().length || holding()) { waiting(() => (blocked() ? 'another copy of Reactor is running Auto-sweep' : failing().length ? 'a required check fails' : sys!.reason), () => d.dispatcher.list().filter((r) => r.status === 'queued').length + autoItems().length); return; }
    // The host checks the AI connection by itself before the first run that needs it. @req FR:reactor/sweep-driver/verify.auto
    const v = d.verifier;
    if (v && pending().length) {
      if (v.needed?.() && v.run) { sayWhy('the AI connection is being checked'); waiting(() => 'the AI connection is being checked', () => pending().length); void v.run().then(() => api.poke(), () => undefined); return; }
      if (unproved()) { sayWhy('the AI test failed. Fix the setup'); waiting(() => 'the AI test failed', () => pending().length); return; }
    }
    // A held item is passed over, so a full cloud limit does not hold a run on this Mac, nor the other way. @req FR:reactor/sweep-driver/cloud.capacity
    const held = new Set<string>(setupHeld);
    const why = new Map<string, string>([...setupHeld].map((id) => [id, 'waiting for you to set up cloud runs']));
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
    // The pending list is read again only after a run starts or a request is settled: a held item changes nothing, so the pass over 1000 queued requests costs one read. @req NFR:reactor/sweep-driver/perf.tick
    let all = pending();
    // The pass gives the loop back after each 15 ms of work, so a queue of 1000 never holds the window or the PR pane. @req NFR:reactor/sweep-driver/perf.tick
    let sliceAt = performance.now();
    for (;;) {
      if (performance.now() - sliceAt > SLICE_MS) { await new Promise<void>((ok) => setImmediate(ok)); sliceAt = performance.now(); if (stopped || draining) return; all = pending(); }
      // One run per PR at a time, of any kind. @req FR:reactor/sweep-driver/run.claim.once
      backlogNow = all.length;
      const w = all.find((x) => !held.has(x.id) && !busy(x.key));
      if (!w) { if (!all.length && !inflight.size && !merging) { refreshed = false; front = new Set(); } waiting(() => waitClasses(all, held, why), () => all.length); return; }
      const ex = d.executors.find((x) => x.canRun(w));
      if (!ex) { log('driver.skip', { key: w.key, request: w.id, reason: 'no executor' }); return; }
      // Actions with no AI wait for a free place of three, and for room in the GitHub quota. @req FR:reactor/sweep-driver/quick.cap
      const quick = w.kind === 'update-status' && ex.place !== 'cloud';
      const quickGate = quick ? ([...inflight.values()].filter((e) => e.runKind === 'update-status').length >= quickSlots() ? `${quickSlots()} status updates run at once` : d.rateLow?.()) : undefined;
      const gate = repeatGate(w) ?? quickGate ?? (ex.place === 'cloud' ? ex.admit?.() || (usage().sessions >= (d.governor.capacity(usage()).meters.find((m) => m.kind === 'sessions')?.limit ?? Infinity) && !overridden() ? 'the session limit is reached' : undefined) : (() => { const a = d.governor.admit(usage(), { ai: w.kind !== 'update-status', requested: !isAuto(w.id) && !/^(status|rerun|resolve|comment|steps):/.test(w.id) }); return a.ok || overridden() ? undefined : a.reason; })());
      if (gate) { held.add(w.id); why.set(w.id, gate); trail(w.id, 'held', gate); continue; }
      lastWait = '';
      const before = inflight.size;
      begin(w, ex);
      if (w.kind !== 'update-status' && inflight.size > before) startedRuns.set(`${w.kind} ${w.key.toLowerCase()}`, [...runsLately(w), clock.now()]);
      // A claim another process won leaves nothing started; stop the loop rather than spin.
      if (inflight.size === before) return;
      all = pending();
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
    sessionKeys() {
      const keys: string[] = [];
      for (const r of [...d.registry.list()].reverse()) if (r.sessionId && r.backend !== 'cloud' && r.kind !== 'server' && r.kind !== 'update-status' && /#\d+$/.test(r.key) && !keys.some((k) => sameKey(k, r.key))) keys.push(r.key);
      return keys.slice(0, 30);
    },
    sessions: (key) => d.registry.sessions(key),
    forgetSessions: (key) => d.registry.forgetSessions(key),
    // A message of the owner goes into the run that works on the PR, so nothing waits for a whole sweep. @req FR:reactor/chat/own.busy.send
    tell(key, text, now) {
      const e = [...inflight.values()].find((x) => sameKey(x.key, key) && x.runKind !== 'chat' && x.live?.open());
      if (!e?.live) return false;
      if (now) e.live.interrupt?.();
      const ok = e.live.send(`${text}${OWNER_NOTE}`);
      if (ok) log('driver.send', { key: e.key, run: e.runId, now });
      return ok;
    },
    lastSession(key) {
      const going = [...inflight.values()].find((x) => sameKey(x.key, key) && x.runKind !== 'chat');
      const live = going?.live?.session?.();
      if (going && live) { const cwd = d.registry.get(going.runId)?.cwd; return { sessionId: live, runId: going.runId, ...(cwd ? { cwd } : {}), cloudOnly: false }; }
      const mine = d.registry.list().filter((r) => sameKey(r.key, key) && r.kind !== 'server' && r.kind !== 'update-status');
      const local = mine.filter((r) => r.backend !== 'cloud');
      const last = [...local].reverse().find((r) => r.sessionId);
      return { ...(last?.sessionId ? { sessionId: last.sessionId, runId: last.id } : {}), ...(last?.cwd ? { cwd: last.cwd } : {}), cloudOnly: mine.length > 0 && local.length === 0 };
    },
    begin(key) {
      const other = chatSeam.busyBy(key);
      if (other) return { ok: false, busyBy: other };
      if (merging === key.toLowerCase()) return { ok: false, busyBy: { runId: '', action: 'Merge' } };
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
      // A chat that made a commit: read the PR again, so the board and the merge step see it. @req FR:reactor/sweep-driver/merge.ready.after.chat
      if (o.commits?.length && r.key.includes('#') && !stopped) {
        const before = api.rowPrint(r.key);
        void (d.loop?.reread(r.key) ?? Promise.resolve()).catch(() => undefined).then(() => api.retryMerge(r.key, before));
      }
      if (!stopped) void api.tick();
    },
    stopRun(runId) { api.cancel(runId); },
    subscribe: (fn) => api.subscribe(fn),
  };

  /** Ends the short waits; a parked or gave-up PR stays. */
  const clearShortWaits = () => {
    d.auto?.reset?.(undefined, { keepHandled: true, keepParked: true });
    cancelledAt.clear();
    failedAt.clear();
    for (const r of resolves.values()) delete r.notBefore;
    save();
  };
  const api: Driver = {
    chat: chatSeam,
    start() {
      stopped = false;
      // A rebase decision an earlier build raised is now a queued resolve session, with no action of the owner. @req FR:reactor/sweep-driver/decision.rebase
      for (const x of d.decisions?.takeLegacy() ?? []) { resolves.set(x.key.toLowerCase(), { key: x.key, files: x.files ?? [], repoClass: 'other', at: new Date(clock.now()).toISOString() }); record({ key: x.key, kind: 'check', action: 'rebase', what: 'Queued AI to resolve the merge conflicts', outcome: 'done' }); }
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
      // A cloud run left at a quit is no failure: its request is queued again and tracks the same session. @req FR:reactor/sweep-driver/cloud.start.quit
      for (const r of d.registry.active()) if (r.backend === 'cloud' && !kept.has(r.id)) d.registry.finish(r.id, 'cancelled', { error: 'Reactor restarted. It tracks the cloud session again.' });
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
    cause(error, source = 'read') {
      const row = classify(error);
      // A rate limit is the store's own hold; any other failure is the failure of one read.
      if (!row || !['signin', 'network', 'disk'].includes(row.code) || (row.code === 'signin' && !/^GitHub/.test(row.reason(error)))) return;
      const first = !sys;
      if (sys && !sysFromRead) return;
      if (sys && sysFromRead !== source && sys.code !== 'network') return;
      sys = { reason: row.reason(error), code: row.code, error: clip(error) ?? '', at: sys?.at ?? new Date(clock.now()).toISOString(), until: clock.now() + RECHECK_MS };
      sysFromRead = source;
      log(first ? 'driver.hold' : 'driver.failure', { reason: sys.reason, from: 'read' });
      clock.after(() => { emit(); void api.tick(); }, RECHECK_MS);
      emit();
    },
    clearCause(source = 'read') {
      if (!sys || sysFromRead !== source) return;
      log('driver.unhold', { reason: sys.reason, why: 'read' });
      sys = undefined;
      sysFromRead = undefined;
      emit();
      void api.tick();
    },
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
      const block = blockOf(d, checks, ai);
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
        return { id: 'signin', at: aiNotice0?.at ?? stamp, kind: 'error', text: kind === 'expired' ? 'Sign-in expired. Sign in to resume AI actions.' : 'Sign in to Claude Code to use AI actions.', details: { explain: 'Claude Code is not signed in, so AI actions wait. Sign in to Claude Code to continue.', ...(detail ? { cause: detail } : {}), runLog: true }, action: { label: 'Sign in', path: '/api/driver/sign-in' } };
      })() : undefined;
      const otherChecks = checks.filter((c) => c.id !== 'auth' || !signNotice);
      const checkText = otherChecks.length ? `AI actions are off. ${otherChecks.map((c) => c.reason).join(' ')}` : undefined;
      const blockNotices: Notice[] = [
        // One network notice stands for every failure while the network is down. @req FR:reactor/sweep-driver/notice.network
        ...(netDown() ? [{ id: 'network', at: (sys?.code === 'network' ? sys.at : undefined) ?? new Date(netAt ?? clock.now()).toISOString(), kind: 'info' as const, text: 'No network. Reactor tries again when it is back.', ...(sys?.code === 'network' && sys.error ? { details: { explain: 'Reactor cannot reach the network, so it started no new runs. It tries again when the network is back.', cause: sys.error } } : {}) }] : []),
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
      // One notice for all open decisions: it updates in place and opens Focus on the first. @req FR:reactor/sweep-driver/decision.notice
      const waitingDecisions = (d.decisions?.list() ?? []).filter((x) => !x.answered).length;
      const decisionNotice: Notice | undefined = waitingDecisions ? { id: 'decisions', at: decisionsAt(waitingDecisions), kind: 'info', text: waitingDecisions === 1 ? '1 decision waits for you.' : `${waitingDecisions} decisions wait for you.`, group: 'decisions', groupTitle: 'Decisions', details: { explain: 'Reactor needs your answer before it goes on with these PRs. Open Focus to answer them one at a time.' }, action: { label: 'Review decisions', open: 'focus-decisions' } } as never : undefined;
      for (const n0 of [aiNotice, ...blockNotices, decisionNotice, ...(d.notices?.() ?? []), ...runNotices.values()]) {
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
        byId.set(n0.id, plainNotice(out));
      }
      // The most common reason of the failed runs of a repo, on each notice of the group. @req FR:reactor/sweep-driver/run.reason
      const tally = new Map<string, Map<string, number>>();
      for (const n of byId.values()) if (n.group?.startsWith('run.failed:') && n.details?.cause) { const m = tally.get(n.group) ?? new Map<string, number>(); m.set(n.details.cause, (m.get(n.details.cause) ?? 0) + 1); tally.set(n.group, m); }
      for (const [id, n] of byId) { const m = n.group ? tally.get(n.group) : undefined; if (m) byId.set(id, { ...n, groupReason: [...m.entries()].sort((a, b) => b[1] - a[1])[0]![0] }); }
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
      const holdCause = netDown() ? { code: 'network' as const, text: 'No network. Reactor tries again when it is back.' } : sys && holding() ? { code: sys.code ?? 'other' as const, text: sys.reason } : undefined;
      // What limits the work, with the reason of each, and the time of each phase over the last day. @req FR:reactor/sweep-driver/monitor.limiters @req FR:reactor/sweep-driver/monitor.phases
      const lim = limiters({ starveMs: STARVE_MS, backoffMs: BACKOFF_MS, resolves: MAX_RESOLVES, botWaitMs: BOT_REBASE_WAIT_MS, resolveRestMs: RESOLVE_REST_MS, statusLimitMs: STATUS_LIMIT_MS, checkFreshMs: CHECK_FRESH_MS, updateReview: UPDATE_REVIEW_RATIO });
      const ph = phaseStats(d.registry.list() as never, clock.now());
      return { ...(holdCause ? { holdCause } : {}), limiters: lim, phases: ph, flyout: fly, scoped: capacityOf(d, fly), ...(saving ? { stopping: { left: saving.filter((e) => entries.get(e.runId) === e).length } } : {}), enabled: on, state: s, ...(quitView ? { quit: quitView } : {}), ...(d.board || d.auto ? { queue: queueNow() } : {}), ...(draining ? { draining: (() => { const on = d.registry.active().filter((r) => r.backend !== 'cloud' && r.kind !== 'server'); return { left: d.registry.active().filter((r) => r.backend !== 'cloud').length, on: on.map((r) => ({ key: r.key, kind: r.kind })) }; })() } : {}), ...(block ? { block } : {}), cloudDir: { path: cloudRoot(d.values()), default: defaultCloudDir(), custom: cloudRoot(d.values()) !== defaultCloudDir() }, ...(quota ? { quota: { ...quota, severity: quota.severity ?? 'warn' } } : {}), ...(gh ? { github: gh } : {}), ...(!on && !!signInOf(d, checks, ai ?? (sysSign ? sys!.reason : undefined)).signIn && aiQueuedN() ? { aiQueued: aiQueuedN() } : {}), ...signInOf(d, checks, ai ?? (sysSign ? sys!.reason : undefined)), ...(s === 'waiting' ? { hold, ...(held ? { reason: held } : {}) } : s === 'paused' ? { pausedBy: by, ...(why ? { reason: why, ...(trip ? { trip } : {}) } : {}) } : {}), capacity: d.governor.capacity(usage()), aiActions: aiActionsOf(d.check?.(), d.verifier?.proof()), ...(verify ? { verify } : {}), ...(cleaned.length ? { cleaned: cleaned.map((c) => ({ ...c, when: whenOf(c.at) })) } : {}), ...(cause ? { cause, causes } : {}), history: d.governor.history(), events: d.governor.events(), ...(notices.length ? { notices } : {}), ...(resolved.length ? { resolved } : {}), ...(blockedBy ? { blocked: { reason: blockedBy, ...(blockedNotice ? { notice: blockedNotice } : {}) } } : {}), ...(prompts.size ? { prompts: [...prompts.values()] } : {}), ...(notes.length ? { notes: notes.map((n) => ({ ...n, when: whenOf(n.at) })) } : {}), ...(waitingAuto() ? { autoWaiting: waitingAuto() } : {}), ...(parked.length ? { parked } : {}), ...agentView(), ...sessionsView() };
    },
    note: addNote,
    record,
    strays(list) {
      const on = new Set(list.map((x) => `stray:${x.key.toLowerCase()}`));
      // A comment with only a file name is work for AI, never a card. @req FR:reactor/decisions/card.retired.work
      if (d.decisions) {
        d.decisions.clearWork('stray-comment', new Set(list.map((x) => x.key.toLowerCase())));
        for (const x of list) {
          if ([...d.decisions.list(), ...d.decisions.pendingWork()].some((o) => o.key.toLowerCase() === x.key.toLowerCase())) continue;
          const label = prLabel(x.key, d.values()['queue.names']);
          d.decisions.raise({ key: x.key, kind: 'stray-comment', tag: 'Missing result', ask: `Post the result of the cloud session on ${label}`, problem: `A cloud session left a comment on ${label} that holds only a file name and no result.${x.url ? ` Session: ${x.url}` : ''}`, proposal: '', task: STRAY_TASK });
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
      if (d.decisions?.list().some((x) => x.kind === 'run-blocked' && x.key.toLowerCase() === w.key.toLowerCase())) d.decisions.clear(w.key);
      log('driver.local', { key: w.key, request: w.id, run: runId });
      let out: DispatchRequest | { comment: string } | undefined;
      // A saved comment runs again here; any other action goes back as a request that names this Mac.
      if (w.kind === 'comment') { halted.delete(w.id); localIds.add(w.id); save(); out = { comment: w.id }; }
      else if (w.kind !== 'update-status' && d.dispatcher.dispatch) out = d.dispatcher.dispatch({ key: w.key, kind: w.kind, repoClass: w.repoClass, ...(w.command ? { command: w.command } : {}), runIn: 'local', origin: 'run-now' });
      emit();
      api.poke();
      return out;
    },
    drain(on) { if (draining === on) return; draining = on; log(on ? 'driver.drain' : 'driver.drain.off', {}); emit(); },
    draining: () => draining,
    /** Whether a sweep reads now: a cheap flag that builds no view. */
    sweeping: () => sweepRunOf().running,
    keepAwake: () => enabled() && !paused,
    autoOn: () => enabled(),
    setQuit(s) { if (JSON.stringify(s) === JSON.stringify(quitView)) return; quitView = s; emit(); },
    quitAction(a) { if (!quitView && !draining) return false; api.onQuitAction?.(a); return true; },
    // Pause of the queue: nothing new starts until Resume. @req FR:reactor/sweep-driver/queue.pause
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
    raise(n) { runNotices.set(n.id, { id: n.id, at: new Date(clock.now()).toISOString(), kind: n.kind ?? 'warning', text: n.text, details: { explain: n.explain, ...(n.tried ? { tried: n.tried } : {}) }, fix: n.explain, action: n.action ?? { label: 'See details', open: 'details' } }); emit(); },
    clearNotice(id) { if (runNotices.delete(id)) emit(); },
    // @req FR:reactor/sweep-driver/notice.action
    retryNotice(id) { return restart(id, 'owner'); },
    questionView: (id) => d.decisions?.byId?.(id)?.set,
    questionDraft: (id, answers) => d.decisions?.draft?.(id, answers) ?? false,
    // @req NFR:reactor/decisions/safe
    async questionAnswer(id, answers, opts) {
      const f = d.decisions?.byId?.(id);
      if (!f) return { status: 404, message: 'This question is gone.' };
      // A second submit finds the first comment and posts none. @req FR:reactor/decisions/submit.comment.once
      if (f.set.state === 'answered') return { status: 200, posted: false, ...(f.set.commentUrl ? { commentUrl: f.set.commentUrl } : {}) };
      if (f.set.state && f.set.state !== 'open') return { status: 409, message: 'This question is closed.' };
      // @req FR:reactor/decisions/submit.validate
      const bad = answerProblem(f.set, answers);
      if (bad) return { status: 400, message: bad };
      // An action Tori proposed runs only on the click of the owner, through the normal host path. @req FR:reactor/chat/tori.propose
      if (f.set.source === 'tori' && f.set.tori) {
        const yes = answers.some((a) => a.options.includes('Confirm'));
        d.decisions!.close!(id, yes ? 'answered' : 'dismissed');
        d.decisions!.clear!(f.key);
        if (!yes) { record({ key: f.key, kind: 'action', action: 'tori', what: `Tori proposed, owner skipped: ${f.set.summary}`, outcome: 'done' }); emit(); return { status: 200, posted: false }; }
        const r = (await d.confirmTori?.(f.set.tori)) ?? { ok: false, message: 'Reactor cannot run that now.' };
        record({ key: f.key, kind: 'action', action: 'tori', what: `Tori proposed, owner confirmed: ${f.set.summary}`, outcome: r.ok ? 'done' : 'failed', ...(r.ok ? {} : { cause: r.message }) });
        emit();
        return r.ok ? { status: 200, posted: false } : { status: 502, message: r.message };
      }
      // A question of a chat goes to the waiting tool call, as the card of the chat sends it: no comment, no second message. @req FR:reactor/chat/ask.decision
      if (f.set.source === 'chat' && f.set.chat) {
        const sent = await d.answerChat?.(f.set.chat.chatId, f.set.chat.askId, { answers: chatAnswers(f.set, answers) });
        if (!sent?.ok) { d.decisions!.clear!(f.key); emit(); return { status: 409, message: sent?.message ?? 'That question is no longer open in the chat.' }; }
        d.decisions!.close!(id, 'answered');
        d.decisions!.clear!(f.key);
        record({ key: f.key, kind: 'action', action: 'answer', what: `Answered the question of the chat: ${f.set.questions.map((q) => q.header).join(', ')}`, outcome: 'done' });
        emit();
        return { status: 200, posted: false };
      }
      // An approval Reactor asked itself is settled here, with no comment. @req FR:reactor/decisions/card.click
      const own = d.decisions!.list().find((x) => x.set?.id === id);
      if (own && (own.kind === 'credential' || own.kind === 'run-blocked')) {
        const picked = answers.flatMap((a) => a.options);
        const [yes, no] = f.set.questions[0]!.options;
        const said = picked.includes(yes!.label) ? 'yes' : picked.includes(no!.label) ? 'no' : undefined;
        if (said) {
          if (said === 'yes') {
            d.decisions!.clear!(f.key);
            if (own.kind === 'credential') api.retryStatus(f.key);
            else d.dispatcher.dispatch?.({ key: f.key, kind: own.work && own.work.kind !== 'comment' ? own.work.kind : 'assist', repoClass: own.work?.repoClass ?? 'other', ...(own.work?.command ? { command: own.work.command } : {}), runIn: 'local', origin: 'owner' });
          } else d.decisions!.close!(id, 'dismissed');
          record({ key: f.key, kind: 'action', action: 'answer', what: `Answered: ${picked.join(', ')}`, outcome: 'done' });
          emit();
          api.poke();
          return { status: 200, posted: false };
        }
      }
      if (!d.postComment) return { status: 503, message: 'Reactor cannot post to GitHub now.' };
      // @req FR:reactor/decisions/submit.comment.fail
      try { await d.postComment(f.key, answerComment(REACTOR_PREFIX, f.set, answers, !!opts?.stale)); }
      catch (e) { return { status: 502, message: `Reactor could not post the answer: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` }; }
      const [repo = '', n = ''] = f.key.split('#');
      const url = `https://github.com/${repo}/pull/${n}`;
      d.decisions!.close!(id, 'answered', url);
      // The AI goes on with the answer. @req FR:reactor/decisions/submit.resume
      const dec = d.decisions!.list().find((x) => x.set?.id === id);
      const text = f.set.questions.map((q) => { const a = answers.find((x) => x.question === q.id); return `${q.question} ${[...(a?.options ?? []), a?.other?.trim(), a?.note?.trim() ? `(${a.note.trim()})` : ''].filter(Boolean).join('; ')}`; }).join(' ');
      // The answer of a Loop starts a fresh Loop with the answer and the same chain: the owner does not click Loop again. @req FR:reactor/actions/loop.resume
      if (dec?.loop && d.dispatcher.dispatch) { d.dispatcher.dispatch({ key: f.key, kind: 'loop', origin: 'owner', repoClass: dec.loop.repoClass, ...(dec.loop.command ? { command: dec.loop.command } : {}), ...(dec.loop.then ? { then: dec.loop.then } : {}), answer: text }); d.decisions!.clear!(f.key); }
      else if (dec?.files || !d.dispatcher.dispatch) resolves.set(f.key.toLowerCase(), { key: f.key, files: dec?.files ?? [], repoClass: 'other', at: new Date(clock.now()).toISOString(), answer: text });
      // The action that asked goes on with the answer. @req FR:reactor/decisions/submit.resume
      else { d.dispatcher.dispatch({ key: f.key, kind: dec?.work && dec.work.kind !== 'comment' ? dec.work.kind : 'assist', origin: 'owner', repoClass: dec?.work?.repoClass ?? 'other', ...(dec?.work?.command ? { command: dec.work.command } : {}), answer: text }); d.decisions!.clear!(f.key); }
      record({ key: f.key, kind: 'action', action: 'answer', what: `Answered the question of the AI: ${f.set.questions.map((q) => q.header).join(', ')}`, outcome: 'done', cause: [...new Set(answers.flatMap((a) => a.options))].join(', ') || 'A written answer' });
      emit();
      api.poke();
      // @req FR:reactor/decisions/submit.output
      return { status: 200, posted: true, commentUrl: url };
    },
    questionDismiss(id) {
      const f = d.decisions?.byId?.(id);
      if (f?.set.source === 'tori') { d.decisions!.close!(id, 'dismissed'); d.decisions!.clear!(f.key); record({ key: f.key, kind: 'action', action: 'tori', what: `Tori proposed, owner skipped: ${f.set.summary}`, outcome: 'done' }); emit(); return true; }
      if (f?.set.source === 'chat' && f.set.chat) { void d.answerChat?.(f.set.chat.chatId, f.set.chat.askId, { declined: true }); d.decisions!.close!(id, 'dismissed'); d.decisions!.clear!(f.key); emit(); return true; }
      if (!f || !d.decisions?.close?.(id, 'dismissed')) return false;
      record({ key: f.key, kind: 'action', action: 'dismiss', what: 'Dismissed the question of the AI', outcome: 'done' });
      emit();
      return true;
    },
    paused: () => paused,
    release(key) {
      const k = key.toLowerCase();
      known?.add(k);
      for (const c of d.comments.list()) if (c.key.toLowerCase() === k) halted.add(`comment:${c.key}:${c.at}`);
      save();
      resolves.delete(k);
      reruns.delete(k);
      for (const r of d.dispatcher.list()) if (r.key.toLowerCase() === k && (r.status === 'queued' || r.status === 'claimed')) d.dispatcher.cancel?.(r.key, r.kind, { reason: 'You cleared it.', by: 'owner' });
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
          clock.after(look, LOOK_RETRY_MS);
        };
        look();
      });
    },
    async cleanWorktrees() {
      const r = await d.cleanWorktrees?.(100) ?? { worktrees: 0 };
      if (r.worktrees) record({ key: 'Reactor', kind: 'action', action: 'clean-worktrees', what: `Removed ${r.worktrees} old working folder${r.worktrees === 1 ? '' : 's'}`, outcome: 'done' });
      return { worktrees: r.worktrees, kept: r.kept ?? 0 };
    },
    /** @req FR:reactor/sweep-driver/decision.retry */
    // @req FR:reactor/decisions/card.restate
    retryBlocked(key: string) {
      const dec = d.decisions?.open(key);
      if (dec?.kind !== 'run-blocked' || !dec.work) return false;
      d.decisions!.clear(key);
      api.clearWait(key);
      // The same action runs again where it ran: a saved comment from its place, any other as a request.
      if (dec.work.kind === 'comment') { for (const c of d.comments.list()) if (c.key.toLowerCase() === key.toLowerCase()) halted.delete(`comment:${c.key}:${c.at}`); }
      else d.dispatcher.dispatch?.({ key, kind: dec.work.kind as 'sweep', repoClass: dec.work.repoClass, ...(dec.work.command ? { command: dec.work.command } : {}), origin: 'owner' });
      emit();
      api.poke();
      return true;
    },
    retryStatus(key: string) {
      d.decisions?.clear(key);
      reruns.set(key.toLowerCase(), { id: `status:${key}`, key, kind: 'update-status', repoClass: 'catalyst', at: new Date(clock.now()).toISOString() });
      emit();
      api.poke();
    },
    /** A Refresh of the list queues what it finds and ends the short waits; a parked or gave-up PR stays. @req FR:reactor/sweep-driver/queue.refresh */
    async refreshQueue() {
      clearShortWaits();
      // The Refresh button: a ready PR gets the merge step now, changed or not. @req FR:reactor/sweep-driver/merge.ready.refresh
      merges.clear();
      save();
      refreshed = true;
      await d.auto?.fill?.().catch(() => undefined);
      emit();
      api.poke();
    },
    rowPrint(key) { const r = rowOf(key.toLowerCase()); return r ? mergeFp(r) : ''; },
    retryMerge(key, before) {
      const k = key.toLowerCase();
      merges.delete(k);
      const row = rowOf(k);
      // The chat says what the click did: the change it found, and the merge step. @req FR:reactor/sweep-driver/merge.ready.refresh.outcome
      if (row) {
        const no = notReady(row) ?? (paused ? 'the queue is paused' : merging !== k && busy(k) ? 'a run is working on the PR' : undefined);
        const change = before === undefined || before === mergeFp(row) ? 'No change' : 'Updated';
        record({ key, kind: 'check', action: 'refresh-result' as never, what: `Refreshed. ${change === 'No change' ? 'Nothing changed.' : 'The PR changed.'} ${no ? `Not merging: ${mergeNote(no)}` : 'Checking whether it can merge.'}`, outcome: 'done' });
      }
      askedMerge.add(k);
      save();
      api.poke();
    },
    async rebuildQueue() {
      // The marks of what a run handled stay: clearing them would turn every quiet PR into work. @req FR:reactor/sweep-driver/queue.one
      d.auto?.reset?.(undefined, { keepHandled: true });
      cancelledAt.clear();
      failedAt.clear();
      gaveUp.clear();
      repeats.clear();
      // The owner asked: a ready PR gets the merge step now, changed or not. @req FR:reactor/sweep-driver/merge.ready.refresh
      merges.clear();
      save();
      for (const r of resolves.values()) delete r.notBefore;
      await d.readBoard?.().catch(() => undefined);
      refreshed = true;
      await d.auto?.fill?.().catch(() => undefined);
      record({ key: 'queue', kind: 'action', action: 'rebuild-queue', what: 'Rebuild queue', outcome: 'done' });
      emit();
      api.poke();
    },
    async addWipLabel(repo) {
      if (!d.wip?.create) return;
      await d.wip.create(repo);
      wipLabelFound(repo);
      runNotices.delete(`wip-label:${repo.toLowerCase()}`);
      record({ key: repo, kind: 'action', action: 'wip-label', what: `Added the ${d.wip.label()} label`, outcome: 'done' });
      emit();
      api.poke();
    },
    async removeWip(key) {
      if (!d.wip) return { ok: false, reason: 'Reactor has no WIP label to remove.' };
      try { await d.wip.drop(key); runNotices.delete(`wip:${key.toLowerCase()}`); details.delete(`wip:${key.toLowerCase()}`); for (const r of d.registry.list()) if (r.key.toLowerCase() === key.toLowerCase() && r.wip) d.registry.update(r.id, { wip: '' }); emit(); return { ok: true }; } catch (x) { return { ok: false, reason: x instanceof Error ? x.message : String(x) }; }
    },
    /** The owner starts the waiting requests over a memory wait, once for each. @req FR:reactor/sweep-driver/run.now.load */
    requests(key) { return d.dispatcher.list().filter((r) => sameKey(r.key, key)).slice(-8).reverse().map((r) => ({ id: r.id, kind: r.kind, status: r.status, at: r.at, ...(r.origin ? { origin: r.origin } : {}), ...(r.command ? { command: r.command } : {}), trail: d.dispatcher.trail?.(r.id) ?? [] })); },
    /** The activity feed of one PR, from the History, the requests, the runs, the decisions, and the saved notes. @req FR:reactor/chat/activity.feed */
    activity(key, since) {
      const reqs = d.dispatcher.list().filter((r) => sameKey(r.key, key)).slice(-20).map((r) => ({ id: r.id, kind: r.kind, status: r.status, at: r.at, trail: d.dispatcher.trail?.(r.id) ?? [] }));
      return activityOf({ key, notes, requests: reqs, runs: api.runs(), decisions: (d.decisions?.list() ?? []).filter((x) => sameKey(x.key, key) && x.set?.source !== 'chat').map((x) => ({ ...(x.set?.id ? { id: x.set.id } : {}), ask: x.ask, at: x.at, ...(x.answered ? { answered: true } : {}) })), comments: d.comments.list().filter((c) => sameKey(c.key, key)), label: prLabel(key, d.values()['queue.names']) }, since, (n) => log('activity.dropped', { key: n.key, action: n.action ?? '' }));
    },
    startAnyway() { override = { left: pending().length, at: clock.now() }; api.poke(); },
    onPass(fn) { passFn = fn; },
    async sweepNow(view) {
      // Start sweep works with Auto-sweep off, and stays within the limits. @req FR:reactor/sweep-driver/sweep.now @req FR:reactor/sweep-driver/sweep.now.limits
      if (paused || draining) return false;
      clearShortWaits();
      refreshed = true;
      front = new Set((view ?? []).map((k) => k.toLowerCase()));
      // The sweep shows as running from the click, and the answer does not wait for it. @req FR:reactor/sweep-driver/sweep.state
      const id = ++sweepId;
      sweeping = true;
      const repos = new Set((d.board?.()?.rows ?? []).map((x) => x.repo)).size;
      sweepPhase = { kind: 'read', text: repos ? `Reading ${repos} ${repos === 1 ? 'repo' : 'repos'}…` : 'Reading repos…' };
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
          const last = d.auto?.sweep?.().last;
          const work = pending().length + d.registry.active().filter(isAiRun).length;
          sweepPhase = { kind: 'found', text: `Found ${last?.changed ?? 0} ${last?.changed === 1 ? 'PR' : 'PRs'}, ${last?.queued ?? work} queued` }; emit();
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
    /** Why the merge step of a PR last did not merge. @req FR:reactor/chat/tori.why */
    mergeWhy(key: string) { return merges.get(key.toLowerCase())?.why; },
    /** The work Reactor does or will do, by PR, for Queued for AI. @req FR:reactor/sweep-driver/queued.subs */
    work() { return queueNow().items.filter((i) => i.sub || i.place || i.held).map((i) => ({ key: i.key, ...(i.sub ? { sub: i.sub } : {}), ...(i.place ? { place: i.place } : {}), kind: i.kind, ...(i.why ? { why: i.why } : {}), ...(i.rank ? { rank: i.rank } : {}), ...(i.origin ? { origin: i.origin } : {}), ...(i.since ? { since: i.since } : {}), ...(i.nextReason ? { nextReason: i.nextReason } : {}), ...(i.merge ? { merge: true } : {}), ...(i.gate ? { gate: i.gate } : {}), ...(i.autopilot ? { autopilot: true, approved: !!i.approved } : {}) })); },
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
  // The view is the biggest sync build of the host, so a slow one is named. @req NFR:reactor/sweep-driver/perf.stall.attribution
  const plainView = api.view.bind(api);
  api.view = () => timedOp('driver.view', plainView);
  return api;
}
