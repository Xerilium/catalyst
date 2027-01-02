/**
 * The view model of the capacity gauge, the popover, and Monitoring: the binding metric, the tone, the tip, and the limit settings. Pure.
 */
import type { DriverNotice, DriverPrompt, GithubView, Note, Server, Session, Workspace } from './driver';
import { t } from './strings';
import { timeText } from './format';

export type MeterKind = 'sessions' | 'servers' | 'cpu' | 'mem';
export interface Meter { kind: MeterKind; used: number; limit: number }
/** One group of processes, by app. @req FR:reactor/sweep-driver/$usage */
export interface Consumer { label: string; stem?: string; procs: number; /** The processes Reactor started. */ reactor: number; memMB: number; memPct: number; /** Percent of the machine; left out on Windows. */ cpu?: number }
/** One session or server on the machine; its command has `…` for the arguments. @req FR:reactor/sweep-driver/governor.census.list */
export interface Proc { pid: number; label: string; stem?: string; command: string; reactor: boolean; memMB: number; cpu?: number; /** The `owner/repo#n` of its run. */ run?: string; /** The last folder name of where a session works. @req FR:reactor/sweep-driver/governor.census.folder */ folder?: string }
/** What uses the machine. @req FR:reactor/sweep-driver/$usage */
export interface Usage { /** How many groups lie between the top 3 and Reactor. @req FR:reactor/sweep-driver/monitor.usage.others */ memOthers?: number; cpuOthers?: number; ok: boolean; memOnly?: boolean; mem: Consumer[]; cpu: Consumer[]; servers: { reactor: number; other: number }; sessions: { reactor: number; other: number }; serverList?: Proc[]; sessionList?: Proc[]; /** On request, what Reactor itself uses. @req FR:reactor/sweep-driver/memory */ reactor?: ReactorMemory }
/** What Reactor itself uses: its parts, the app host and its caches, and the total once a minute. @req FR:reactor/sweep-driver/$reactor-memory */
export interface ReactorMemory { /** Each part with its size in bytes, for the segmented gauge. @req FR:reactor/sweep-driver/monitor.usage.segments */ segments?: { id: string; group: 'process' | 'host' | 'cache'; label: string; bytes: number }[]; totalMB: number; parts: { id: string; label: string; memMB: number; /** Percent of the machine, when the sampler reads it. @req FR:reactor/sweep-driver/monitor.usage.reactor.cpu */ cpu?: number }[]; host: { rssMB: number; heapMB: number; externalMB: number; arrayBuffersMB: number; caches: { name: string; entries: number; approxMB?: number }[] }; trend: number[]; trendFrom?: string; growth?: string }
/** Whether the board may offer AI actions, and the fix when not. @req FR:reactor/sweep-driver/ai.view */
export interface AiActions { ready: boolean; reason?: string; fix?: 'setup' | 'monitoring' | 'verify' }
/** The result of one AI test. @req FR:reactor/sweep-driver/$verification */
export interface Verification { ok: boolean; at: string; durationMs: number; error?: string; backend?: string }
/** What pushes the most pressing metric. @req FR:reactor/sweep-driver/$cause */
export interface Cause { kind: MeterKind; used: number; limit: number; level: 'near' | 'over'; text: string; usage?: Usage }
/** Why nothing runs while Auto-sweep is on: the host's reason, the next check, and how many wait. @req FR:reactor/sweep-driver/gauge.popover.list */
export interface Idle { reason?: string; nextCheckAt?: string; /** The time between two sweeps, for the pie. */ intervalMs?: number; queued?: number }
/** @req FR:reactor/sweep-driver/$driver-view */
/** One running test server of a live test. @req FR:reactor/sweep-driver/gauge.popover.servers */
export interface LiveServer { key: string; repo: string; name: string; number: number; title?: string; tests: number; url?: string; prUrl: string; state: string; note?: string }
/** What the Sweep flyout shows that the host counts. @req FR:reactor/sweep-driver/flyout.sweep */
export interface FlyoutExtra { /** The sweep now: running with the repos checked so far, and the last result. @req FR:reactor/sweep-driver/sweep.run.show */ /** The adaptive limit of status checks, from the host. @req FR:reactor/sweep-driver/monitor.quick */ quickSlots?: { effective: number; base: number; ceiling: number; auto: boolean; reason: { code: 'backlog' | 'quota-low' | 'cpu-high' | 'mem-high' | 'base' | 'fixed'; drainMin?: number; periodMin?: number; cpuPct?: number; memPct?: number; quotaRemaining?: number } }; sweepRun?: { /** Minutes to clear the queue; 0 when it is empty. @req FR:reactor/sweep-driver/queue.drain */ drainMin?: number; /** One line for the step now. @req FR:reactor/sweep-driver/sweep.status */ status?: string; running: boolean; checked?: number; total?: number; last?: { at: string; changed: number; queued: number } }; /** The sessions the host counts against the one max, local and cloud. @req FR:reactor/sweep-driver/gauge.popover.kpi.source */ sessions?: { reactor: number; outside: number; limit: number; items: { id: string; key: string; kind: string; cloud?: boolean }[] }; /** The servers the host counts: live-test servers and servers of session trees. @req FR:reactor/sweep-driver/gauge.popover.kpi.source */ servers?: { reactor: number; outside: number; limit: number; items: { key: string; kind: 'live' | 'session'; count: number; name: string; url?: string }[] }; liveServers?: LiveServer[]; /** Cloud runs now, and their cap. @req FR:reactor/sweep-driver/flyout.cloud */ cloud?: { sessions: number; limit: number }; quick?: { running: number; queued: number }; nav?: { active: number; queued: number }; sweep?: { state: 'disabled' | 'running' | 'paused'; intervalMs: number; nextAt?: string } }
/** The queue of the host: counts, each item with the reason it waits, and the PRs of the WIP label group. @req FR:reactor/sweep-driver/snapshot.view */
export interface QueueView {
  /** When the host read the queue; a new time means the board follows. @req FR:reactor/board-page/state.queue.follow */
  at?: string;
  /** The one set of totals: in progress, pending (every held item), and both. @req FR:reactor/sweep-driver/gauge.popover.queue */
  totals?: { inProgress: number; pending: number; total: number };
  counts: { running: number; runningAi: number; queuedRequests: number; worklist: number; parked: number; groups: Record<string, number> };
  hold?: string;
  items: { key: string; kind: string; source: string; state: 'running' | 'waiting'; why?: string; /** Set when no run will act on the PR. @req FR:reactor/sweep-driver/queue.held */ held?: true; sub?: string; /** The place in the processing order, 1 first; status checks and runs have none. */ rank?: number; origin?: 'asked' | 'auto'; autopilot?: boolean; approved?: boolean; /** The place in the line of waiting items. */ position?: { n: number; of: number }; /** The item waits for memory and the owner may start it anyway. */ startAnyway?: boolean }[];
  /** The last runs that ended, newest first. Only an entry here marks a run as done, failed, or cancelled. */
  finished?: { key: string; kind: string; outcome: 'done' | 'failed' | 'cancelled'; reason?: string; told?: boolean; at: string }[];
  sweepActive: { key: string; reactorRun: boolean; agent?: string; wipAt?: string }[];
}
/** Why runs are held, by kind. */
export type HoldCode = 'network' | 'github-limit' | 'disk' | 'signin' | 'not-installed' | 'usage' | 'overloaded' | 'cannot-start' | 'other';
export interface DriverView { queue?: QueueView; /** The cause that holds runs, with a code the page keys on, never a vague label. @req FR:reactor/sweep-driver/status.banner.cause */ holdCause?: { code: HoldCode; text: string }; /** Set only while runs are held because Claude Code is not signed in: it expired, or the owner never signed in. @req FR:reactor/sweep-driver/held.signin */ signIn?: 'expired' | 'none'; /** True while the sign-in runs. */ signingIn?: boolean; flyout?: FlyoutExtra; /** The machine, for the Reactor scope. @req FR:reactor/sweep-driver/monitor.scope.totals */ scoped?: { totals?: { cores: number; memMB: number } }; idle?: Idle; /** How many non-AI checks wait. @req FR:reactor/sweep-driver/gauge.popover.checks */ checksQueued?: number; enabled: boolean; state: 'off' | 'running' | 'paused' | 'waiting'; /** Why it waits for capacity, or paused by the driver itself. */ reason?: string; /** While paused: who paused. @req FR:reactor/sweep-driver/switch.state.who */ pausedBy?: 'owner' | 'driver' | 'unknown'; /** While runs wait for setup: how much is blocked, the action it needs, and the detail. */ /** Set while the app waits to quit: no new starts, then quit. @req FR:reactor/sweep-driver/quit.toast */
  draining?: { left: number; /** The sessions the quit waits for. */ on?: { key: string; kind: string }[] }; /** The app quits when done: it waits for the owner, then counts down. @req FR:reactor/sweep-driver/quit.toast */ quit?: { stage: 'wait' } | { stage: 'countdown'; left: number };
  cloudDir?: { path: string; default: string; custom: boolean };
  block?: { kind: 'setup'; level: 'full' | 'partial'; label?: string; fix?: string; /** The failed check, so the button opens its fix. */ check?: 'claude' | 'limits' | 'cloud' | 'ai' }; /** While GitHub's quota holds runs. */ quota?: { resetAt?: string; detail?: string; /** The host's own call; else the reset time says: more than 15 minutes away is critical. */ severity?: 'warn' | 'critical' }; /** AI actions queued while Auto-sweep is disabled. */ aiQueued?: number; /** While held: what holds. */ hold?: 'load' | 'check' | 'lock' | 'cause' | 'stop'; /** The parked worklist PRs, each with its error and next try. @req FR:reactor/sweep-driver/park */ parked?: { key: string; at: string; retryAt: string; error?: string }[]; /** While the driver stopped itself. @req FR:reactor/sweep-driver/breaker.notice */ trip?: { failures: number; error?: string; at: string }; /** While a stop and save runs: how many sessions are left. @req FR:reactor/sweep-driver/gauge.popover.state */ stopping?: { left: number }; capacity: { meters: Meter[]; binding: MeterKind; /** The near mark, percent of each limit. */ near?: number }; /** Whether the board may offer AI actions; an older host leaves it out. */ aiActions?: AiActions; /** The last AI test, and `running` while one runs. @req FR:reactor/sweep-driver/verify.persist */ verify?: Partial<Verification> & { running?: boolean }; /** The last cleanups, oldest first. @req FR:reactor/sweep-driver/clean.log */ cleaned?: { at: string; key: string; kind: string; reason: string }[]; /** While a metric is near or over. @req FR:reactor/sweep-driver/governor.cause */ cause?: Cause; /** Each metric near or over, the most pressing first. */ causes?: Cause[]; /** @req FR:reactor/sweep-driver/view.sessions */ sessions?: Session[]; /** @req FR:reactor/sweep-driver/view.servers */ servers?: Server[]; /** @req FR:reactor/sweep-driver/view.workspace */ workspace?: Workspace; /** What the host asked GitHub for. @req FR:reactor/sweep-driver/monitor.github */ github?: GithubView; /** The Auto-sweep worklist items that wait to start. @req FR:reactor/sweep-driver/auto.count */ autoWaiting?: number; /** @req FR:reactor/sweep-driver/context.history */ notes?: Note[]; /** @req FR:reactor/sweep-driver/verify.notice */ notices?: DriverNotice[]; /** The notices whose cause cleared, each with `resolved`. @req FR:reactor/board-page/notify.resolved */ resolved?: DriverNotice[]; /** Who the AI platform is signed in as, and through what, when the host can tell. @req FR:reactor/sweep-driver/settings.card.platform */ agent?: { email?: string; via?: string }; /** While a cause blocks runs, with its reason and the `id` of its notice. @req FR:reactor/board-page/notify.blocked */ blocked?: { reason: string; notice?: string }; /** The open setup prompts, oldest first. @req FR:reactor/board-page/prompt.dialog */ prompts?: DriverPrompt[] }
/** @req FR:reactor/sweep-driver/$run */
export interface Run { id: string; key: string; kind: string; backend: string; ranArgs?: string[]; pid?: number; startedAt: string; status: 'starting' | 'running' | 'done' | 'failed' | 'gaveup' | 'cancelled' | 'timeout'; cpu?: number; memMB?: number; servers: number; attempt: number; request?: string; endedAt?: string; error?: string; /** The exit code of the agent process, when the host knows it. */ exitCode?: number; /** The repo, the PR number, and the PR title; an older host leaves them out. @req FR:reactor/sweep-driver/monitor.table.detail */ repo?: string; number?: number; title?: string; /** The Claude session of a local run; a cloud run has none to open. @req FR:reactor/board-page/act.chat */ sessionId?: string; /** The literal command the host ran. */ command?: string; /** What the run ran with, in words. */ ranWith?: string }
/** One check before the switch turns on. @req FR:reactor/sweep-driver/preflight.check.@http */
export interface PreflightCheck { id: 'claude' | 'auth' | 'limits' | 'manager' | 'cloud'; ok: boolean; optional?: boolean; reason: string }
export interface Preflight { ok: boolean; checks: PreflightCheck[] }
/** The look of the ring: `ok`, `warn`, and `error` follow the most severe cause. */
export type Tone = 'off' | 'ok' | 'warn' | 'over' | 'paused' | 'error';

/** The glyph on the nav ring: none, off, a pause, a filled warning, or a red exclamation. */
export type StatusIcon = 'none' | 'off' | 'pause' | 'warn' | 'error';
export interface Status { /** What the switch says: waits are never a state, so a wait shows the state it augments. */ base: 'disabled' | 'running' | 'paused'; icon: StatusIcon; tone: Tone; signIn?: 'expired' | 'none'; /** Setup that blocks every AI action, or only some. */ setup?: 'full' | 'partial'; quota?: { resetAt?: string }; /** The CPU or memory meter over its limit, or the one near it. */ over?: Meter; near?: Meter }

/** A quota is critical when the host says so, else when it resets more than 15 minutes from now. @req FR:reactor/sweep-driver/status.quota.severity */
export const quotaCritical = (q: NonNullable<DriverView['quota']>, now = Date.now()): boolean => (q.severity ? q.severity === 'critical' : !!q.resetAt && Date.parse(q.resetAt) - now > 15 * 60_000);

/**
 * The status of Auto-sweep: the base state, then the most severe cause that augments it. A wait is not a state.
 * @req FR:reactor/sweep-driver/status.states
 * @req FR:reactor/sweep-driver/status.state.1
 * @req FR:reactor/sweep-driver/status.state.2
 * @req FR:reactor/sweep-driver/status.state.3
 * @req FR:reactor/sweep-driver/status.state.4
 * @req FR:reactor/sweep-driver/status.state.5
 * @req FR:reactor/sweep-driver/status.state.6
 * @req FR:reactor/sweep-driver/status.state.7
 * @req FR:reactor/sweep-driver/status.state.8
 * @req FR:reactor/sweep-driver/status.state.9
 * @req FR:reactor/sweep-driver/status.stack
 */
export function statusOf(v: DriverView): Status {
  const base: Status['base'] = v.state === 'off' || !v.enabled ? 'disabled' : v.state === 'paused' ? 'paused' : 'running';
  const signIn = v.signIn;
  if (base === 'disabled') {
    const queued = signIn && (v.aiQueued ?? 0) > 0;
    return { base, icon: queued ? 'error' : 'off', tone: queued ? 'error' : 'off', ...(signIn ? { signIn } : {}) };
  }
  const setup = v.block?.level ?? (v.state === 'waiting' && v.hold === 'check' && !signIn ? 'full' : undefined);
  const metrics = (['cpu', 'mem'] as const).map((k) => meterOf(v, k)).filter((m): m is Meter => !!m);
  const over = base === 'running' ? metrics.find((m) => meterTone(m) === 'over') : undefined;
  const near = base === 'running' ? metrics.find((m) => meterTone(m) === 'warn') : undefined;
  const base2 = { base, ...(signIn ? { signIn } : {}), ...(setup ? { setup } : {}), ...(v.quota ? { quota: v.quota } : {}), ...(over ? { over } : {}), ...(near ? { near } : {}) } as const;
  if (signIn || (base === 'running' && (setup === 'full' || over || (v.quota && quotaCritical(v.quota))))) return { ...base2, icon: 'error', tone: 'error' };
  if (base === 'running' && (setup === 'partial' || v.quota || near)) return { ...base2, icon: 'warn', tone: 'warn' };
  return base === 'paused' ? { ...base2, icon: 'pause', tone: 'paused' } : { ...base2, icon: 'none', tone: 'ok' };
}

/** Used over limit, from 0 to 1. A limit of 0 is full once anything uses it. */
export const ratio = (m: Meter): number => (m.limit > 0 ? Math.min(1, Math.max(0, m.used / m.limit)) : m.used > 0 ? 1 : 0);

/** The meter of one kind. */
export const meterOf = (v: DriverView, kind: MeterKind): Meter | undefined => v.capacity.meters.find((m) => m.kind === kind);

/**
 * The binding metric: the one the host names, else the highest used over limit.
 * @req FR:reactor/sweep-driver/gauge.ring
 */
export function binding(v: DriverView): Meter | undefined {
  const named = meterOf(v, v.capacity.binding);
  if (named) return named;
  return [...v.capacity.meters].sort((a, b) => ratio(b) - ratio(a))[0];
}

/**
 * The tone: off, paused, held, or the pressure of the binding metric (`meterTone`).
 * @req FR:reactor/sweep-driver/gauge.ring.tone
 * @req FR:reactor/sweep-driver/gauge.ring.state
 */
export const toneOf = (v: DriverView): Tone => statusOf(v).tone;

/**
 * The pressure of one meter: CPU and memory are ok up to 90% of the limit, warn above it, and over above the limit; sessions and servers are always ok, because a full count is normal.
 * The ratio is not rounded.
 * @req FR:reactor/sweep-driver/monitor.meters.tone
 * @req FR:reactor/sweep-driver/gauge.ring.tone
 */
export function meterTone(m: Meter): 'ok' | 'warn' | 'over' {
  if (m.kind === 'sessions' || m.kind === 'servers') return 'ok';
  const r = m.limit > 0 ? m.used / m.limit : m.used > 0 ? Infinity : 0;
  return r > 1 ? 'over' : r > 0.9 ? 'warn' : 'ok';
}

/** The fill of the ring, from 0 to 1. */
export const fillOf = (v: DriverView): number => { const m = meterOf(v, 'sessions') ?? binding(v); return m ? ratio(m) : 0; };

const pct = (n: number) => Math.round(n);

/** One metric as words: `Sessions: 2 of 3`, `CPU 41%`. */
export function meterTip(m: Meter): string {
  switch (m.kind) {
    case 'sessions': return t('capSessionsTip', { used: m.used, limit: m.limit });
    case 'servers': return t('capServersTip', { used: m.used, limit: m.limit });
    case 'cpu': return t('capCpuTip', { used: pct(m.used) });
    case 'mem': return t('capMemTip', { used: pct(m.used) });
  }
}

/** Why the governor holds: the host's reason, else the CPU or memory meter over its limit. */
export function heldReason(v: DriverView): string {
  if (v.reason) return v.reason;
  const over = v.capacity.meters.filter((m) => (m.kind === 'cpu' || m.kind === 'mem') && m.used > m.limit)[0];
  return over ? t('capOver', { name: t(over.kind === 'cpu' ? 'capCpuName' : 'capMemName'), used: pct(over.used), limit: pct(over.limit) }) : '';
}

/** A text that ends in one full stop. */
const sentence = (s: string): string => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/**
 * Why runs wait while held, and that they start again by themselves; a failed check names the fix instead.
 * @req FR:reactor/sweep-driver/why.card.held
 * @req FR:reactor/sweep-driver/switch.state.check
 */
export const heldText = (v: DriverView): string => { const r = heldReason(v); return v.hold === 'check' ? t('whyHeldCheck', { reason: sentence(r || t('whyHeldCheckNone')) }) : r ? t('whyHeld', { reason: sentence(r) }) : t('whyHeldNone'); };

/**
 * Why Auto-sweep does not run, as the stop card says it; empty while it runs.
 * @req FR:reactor/sweep-driver/why.card
 */
export function whyText(v: DriverView): string {
  if (!v.enabled || v.state === 'off') return t('whyOff');
  if (v.state === 'paused') return v.reason ? t('capPausedGov', { reason: v.reason }) : t(v.pausedBy === 'owner' ? 'whyOwner' : 'whyUnknown');
  if (v.state === 'waiting') return heldText(v);
  return '';
}

/** The share of the system disk used, from 0 to 100, or undefined. */
export const diskPct = (v: DriverView): number | undefined => { const d = v.workspace?.volume; return d && d.totalMB > 0 ? (d.usedMB / d.totalMB) * 100 : undefined; };
/** The tone of a disk by its use: warning from 90%, critical from 97%. @req FR:reactor/sweep-driver/status.banner.disk */
export const diskTone = (pct: number | undefined): 'ok' | 'warn' | 'error' => (pct === undefined ? 'ok' : pct >= 97 ? 'error' : pct >= 90 ? 'warn' : 'ok');

/**
 * The tip: `Auto-sweep:` and the state, then, while it runs, the binding metric and the CPU, such as `Auto-sweep: Running · Sessions: 2 of 3 · CPU 41%`.
 * @req FR:reactor/sweep-driver/gauge.tip
 * @req FR:reactor/sweep-driver/gauge.tip.cause
 */
export const tipOf = (v: DriverView): string => t('capTip', { text: tipText(v) });

function tipText(v: DriverView): string {
  const st = statusOf(v);
  // The tip says why and names the action. @req FR:reactor/sweep-driver/why.tip
  if (st.base === 'disabled') return st.signIn && st.icon === 'error' ? t('capTipSignIn', { why: st.signIn === 'expired' ? t('capSignInExpired') : t('capSignInNone') }) : t('capOff');
  // The driver stops itself on failures and says why. @req FR:reactor/sweep-driver/breaker.fatal
  if (st.base === 'paused') return st.signIn ? t('capTipSignIn', { why: st.signIn === 'expired' ? t('capSignInExpired') : t('capSignInNone') }) : v.reason ? t('capPausedGov', { reason: v.reason }) : t(v.pausedBy === 'owner' ? 'capTipOwner' : 'capTipUnknown');
  // A wait is not a state: the tip names the state and adds the cause. @req FR:reactor/sweep-driver/status.tip
  if (st.signIn) return t('capTipSignIn', { why: st.signIn === 'expired' ? t('capSignInExpired') : t('capSignInNone') });
  if (st.setup === 'full') return v.block?.label ?? v.block?.fix ?? t('capTipSetup');
  const extra: string[] = [];
  if (st.setup === 'partial') extra.push(v.block?.label ?? t('capTipSetup'));
  if (v.quota) extra.push(v.quota.resetAt ? t('capQuotaTip', { time: timeText(v.quota.resetAt) }) : t('capQuotaTipNone'));
  if (st.over) extra.push(t('capOver', { name: t(st.over.kind === 'cpu' ? 'capCpuName' : 'capMemName'), used: pct(st.over.used), limit: pct(st.over.limit) }));
  // The host's own reason for a wait names the cause when no meter does. @req FR:reactor/sweep-driver/status.tip
  if (!st.over && v.state === 'waiting' && v.reason && v.hold !== 'check') extra.push(v.reason.trim().replace(/\.$/, ''));
  if (diskTone(diskPct(v)) !== 'ok') extra.push(t('causeDisk').replace(/\.$/, ''));
  if (extra.length) return [t('capRunning'), ...extra].join(' · ');
  // A metric near or over its limit names what uses it. @req FR:reactor/sweep-driver/gauge.tip.cause
  if (v.cause) return [t('capRunning'), v.cause.text.trim().replace(/\.$/, '')].join(' · ');
  const b = binding(v);
  const cpu = meterOf(v, 'cpu');
  const other = otherOf(v);
  return [t('capRunning'), b ? meterTip(b) : '', cpu && b?.kind !== 'cpu' ? meterTip(cpu) : '', other > 0 ? t('capOther', { n: other }) : ''].filter(Boolean).join(' · ');
}

/** The word of the state, for the popover and the label. @req FR:reactor/sweep-driver/why.waiting */
export const stateWord = (v: DriverView): string => (statusOf(v).base === 'disabled' ? t('capOffWord') : v.state === 'paused' ? t('capPausedWord') : t('capRunning'));

/** The label of the ring button: the tip, which says the state. @req FR:reactor/sweep-driver/gauge.ring.glyph */
export const labelOf = (v: DriverView): string => tipOf(v);

/**
 * The work now, from one source for the nav text, the ring, and the flyout: what runs, what waits, and both together.
 * @req FR:reactor/sweep-driver/gauge.progress
 */
export const workOf = (v: DriverView, active = 0): { active: number; queued: number; remaining: number } => {
  const { running, queued } = queueTotals(v, active);
  return { active: running, queued, remaining: running + queued };
};
/**
 * The one set of totals for the nav count, the Queue line of the flyout, and Monitoring: the running work, the pending work (not the running), and the parked PRs.
 * The totals of the host queue win (`view.queue.totals`); the nav counts come from the same host function. The UI never derives them from the queue counts.
 * @req FR:reactor/sweep-driver/gauge.popover.queue
 */
export const queueTotals = (v: DriverView, active = 0): { running: number; queued: number; parked: number } => {
  const c = v.queue?.counts;
  return {
    running: v.queue?.totals?.inProgress ?? v.flyout?.nav?.active ?? active,
    queued: v.queue?.totals?.pending ?? v.flyout?.nav?.queued ?? v.idle?.queued ?? 0,
    parked: c?.parked ?? 0,
  };
};
/** The actions that run with no AI now; the ring shows them as one extra segment. @req FR:reactor/sweep-driver/gauge.ring.other */
export const otherOf = (v: DriverView): number => v.flyout?.quick?.running ?? 0;
/**
 * The badge of the collapsed Sweep button: the active number alone while work runs; else the queued number in the warning tone; else nothing.
 * @req FR:reactor/sweep-driver/gauge.tip.count
 */
export const badgeOf = (v: DriverView, active = 0): { text: string; warn: boolean } => {
  const { active: a, queued: q } = workOf(v, active);
  return a > 0 ? { text: String(a), warn: false } : q > 0 ? { text: String(q), warn: true } : { text: '', warn: false };
};
/** The text beside the ring in a wide rail: `{active} + {queued}`, one number alone when the other is 0; the ring and the tip say the state. @req FR:reactor/sweep-driver/gauge.tip.count */
export const railText = (v: DriverView, active = 0): string => {
  const { active: a, queued: q } = workOf(v, active);
  return a > 0 && q > 0 ? `${a} + ${q}` : a > 0 ? String(a) : q > 0 ? String(q) : '';
};

/** The two lines of the popover meters. */
export function meterLines(v: DriverView): [string, string] {
  const get = (k: MeterKind) => meterOf(v, k);
  const pair = (m?: Meter) => (m ? `${m.used}/${m.limit}` : '0/0');
  return [t('capMeters', { sessions: pair(get('sessions')), servers: pair(get('servers')) }), t('capLoad', { cpu: pct(get('cpu')?.used ?? 0), mem: pct(get('mem')?.used ?? 0) })];
}

/** The runs, newest first. @req FR:reactor/sweep-driver/monitor.table.order */
export const newestFirst = (runs: Run[]): Run[] => [...runs].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || 0);

/** The status as words; a run that ran out of retries says how many tries it took. @req FR:reactor/sweep-driver/monitor.table.gaveup */
export function statusText(r: Run): string {
  switch (r.status) {
    case 'gaveup': return r.attempt === 1 ? t('runGaveUpOne') : t('runGaveUp', { n: r.attempt });
    case 'failed': return t('runFailed');
    case 'timeout': return t('runTimeout');
    case 'cancelled': return t('runCancelled');
    case 'done': return t('runDone');
    case 'starting': return t('runStarting');
    default: return t('runRunning');
  }
}

/** A run that ended without success. */
export const isFailed = (r: Run): boolean => r.status === 'failed' || r.status === 'gaveup' || r.status === 'timeout';

/** A run is active while it starts or runs. */
export const isActive = (r: Run): boolean => r.status === 'starting' || r.status === 'running';

/** `repo#12` from `owner/repo#12`. */
export const shortKey = (key: string): string => key.replace(/^[^/]*\//, '');

/** How long a run took, such as `2 min 5 s`; a dash when unknown. @req FR:reactor/sweep-driver/monitor.table.row */
export function durText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '–';
  const s = Math.round(ms / 1000);
  if (s < 60) return t('durSeconds', { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? t('durMinSec', { m, s: s % 60 }) : t('durMinutes', { m });
  return t('durHours', { h: Math.floor(m / 60), m: m % 60 });
}

/** The run time of a run, from its start to its end. */
export const runMs = (r: Pick<Run, 'startedAt' | 'endedAt'>): number => (r.endedAt ? Date.parse(r.endedAt) - Date.parse(r.startedAt) : NaN);

/** The GitHub page of the PR of `owner/repo#12`. */
export const prUrl = (key: string): string => { const m = /^([^#]+)#(\d+)$/.exec(key); return m ? `https://github.com/${m[1]}/pull/${m[2]}` : ''; };

/** The first characters of a run id. */
export const shortId = (id: string): string => id.slice(0, 6);

/** `340 MB`, or `1.2 GB`; a dash when unknown. */
export const memText = (mb?: number): string => (mb === undefined ? '–' : mb >= 1024 * 1024 ? `${(mb / 1024 / 1024).toFixed(1)} TB` : mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
/** A disk size in decimal units, as Finder shows it: 1 GB is 1,000 MB. @req FR:reactor/sweep-driver/monitor.volume.decimal */
export const diskText = (mb?: number): string => (mb === undefined ? '–' : mb >= 1_000_000 ? `${(mb / 1_000_000).toFixed(1)} TB` : mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);
export const cpuText = (cpu?: number): string => (cpu === undefined ? '–' : `${pct(cpu)}%`);

/** The figure of one consumer: memory, or CPU to one decimal. */
export const consumerFigure = (c: Consumer, kind: 'cpu' | 'mem'): string => (kind === 'mem' ? memText(c.memMB) : `${Math.round((c.cpu ?? 0) * 10) / 10}%`);
/** The share of the machine of one consumer, from 0 to 100. */
export const consumerShare = (c: Consumer, kind: 'cpu' | 'mem'): number => Math.min(100, Math.max(0, kind === 'mem' ? c.memPct : (c.cpu ?? 0)));
/** `By Reactor` when Reactor started all of it, `Partly by Reactor` when some, else empty. @req FR:reactor/sweep-driver/usage.block */
export const byReactor = (c: Consumer): string => (c.reactor <= 0 ? '' : c.reactor >= c.procs ? t('useByReactor') : t('usePartly'));
/** A consumer as one name: `Dev servers (vite)`. */
export const consumerName = (c: Pick<Consumer, 'label' | 'stem'>): string => (c.stem ? `${c.label} (${c.stem})` : c.label);

/**
 * The cause as one line for the popover: the metric and the names of its top consumers, with no figures, such as `Memory 87%: Chrome, Claude, Docker`.
 * @req FR:reactor/sweep-driver/gauge.popover.usage
 */
export function causeBrief(c: Cause): string {
  if (c.kind === 'sessions' || c.kind === 'servers') {
    const s = c.usage?.[c.kind];
    const head = t('useLineCountShort', { name: t(c.kind === 'sessions' ? 'useSessionsName' : 'useServersName'), used: c.used, limit: c.limit });
    return s ? `${head}: ${t('procSplitShort', { r: s.reactor, o: s.other })}` : head;
  }
  const list = c.usage?.ok ? c.usage[c.kind] : [];
  if (!list.length) return c.text.trim().replace(/\.$/, '');
  return `${t(c.kind === 'cpu' ? 'capCpuName' : 'capMemName')} ${pct(c.used)}%: ${list.map(consumerName).join(', ')}`;
}

/** What the action menu may offer. @req FR:reactor/sweep-driver/ai.menu */
export type Gate = AiActions;
/**
 * The gate of the AI actions, from the host: every action for a host with no driver, none while the state is unknown.
 * @req FR:reactor/sweep-driver/ai.menu
 * @req FR:reactor/sweep-driver/ai.menu.host
 */
export function gateOf(d: { view: DriverView | null; error: string } | undefined): Gate {
  if (!d) return { ready: true };
  if (!d.view) return { ready: false, reason: d.error ? t('aiNoAnswer') : t('aiChecking') };
  const gate = d.view.aiActions ?? { ready: true };
  // While a test runs, the fix is on its way. @req FR:reactor/sweep-driver/verify.page
  return !gate.ready && d.view.verify?.running ? { ready: false, reason: t('aiTesting') } : gate;
}

/** The history of one meter, newest last, kept for the sparkline. */
export type History = Record<MeterKind, number[]>;
export const HISTORY_MAX = 60;
export const emptyHistory = (): History => ({ sessions: [], servers: [], cpu: [], mem: [] });
/**
 * Adds one poll to the history, as used over limit, and keeps the last 60.
 * @req FR:reactor/sweep-driver/monitor.meters
 */
export function pushHistory(h: History, v: DriverView): History {
  const next = { ...h };
  for (const m of v.capacity.meters) next[m.kind] = [...(h[m.kind] ?? []), m.limit > 0 ? m.used / m.limit : 0].slice(-HISTORY_MAX);
  return next;
}

/** The points of a sparkline in a `w` by `h` box, as a polyline `points` value, with values from 0 to 1. */
export function sparkPoints(values: number[], w: number, h: number): string {
  if (values.length === 0) return '';
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  return values.map((x, i) => `${Math.round(i * step * 10) / 10},${Math.round((h - Math.min(1, Math.max(0, x)) * h) * 10) / 10}`).join(' ');
}

/** The limit settings, with the defaults of the host. @req FR:reactor/sweep-driver/governor.config */
export interface Limits { sessions: number; servers: number; cpu: [number, number]; mem: [number, number]; retries: number; /** Status checks at once; undefined lets Reactor choose. @req FR:reactor/sweep-driver/settings.card.quick */ quickSlots?: number; quickAuto: boolean; /** Minutes before a run on this computer is stopped. @req FR:reactor/sweep-driver/settings.card.timeout */ localTimeoutMin: number; /** Minutes before a Loop is stopped. @req FR:reactor/actions/loop.timeout */ loopTimeoutMin: number; /** The total size of the kept worktrees, in GB. @req FR:reactor/sweep-driver/limits.worktree */ worktreeGB: number; /** The near mark the owner saved; undefined when it is not set. */ near?: number }
const pair = (raw: string | undefined, def: [number, number]): [number, number] => {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(raw ?? '');
  return m ? [Number(m[1]), Number(m[2])] : def;
};
export function limitsOf(values: Record<string, string>): Limits {
  const whole = (raw: string | undefined, def: number) => (raw !== undefined && /^\d+$/.test(raw.trim()) ? Number(raw) : def);
  const sessions = whole(values['queue.agent.maxSessions'], whole(values['queue.agent.maxWorkers'], 3));
  const near = wholeIn(values['queue.driver.nearPercent'] ?? '', 50, 99);
  return { sessions, servers: whole(values['queue.agent.maxServers'], 1), cpu: pair(values['queue.agent.cpu'], [80, 60]), mem: pair(values['queue.agent.mem'], [85, 70]), retries: Math.min(5, whole(values['queue.agent.maxRetries'], 3)), quickSlots: wholeIn(values['queue.agent.quickSlots'] ?? '', 1, 12), quickAuto: values['queue.agent.quickSlotsAuto'] !== 'false', localTimeoutMin: wholeIn(values['queue.agent.localTimeoutMin'] ?? '', 5, 1440) ?? 60, loopTimeoutMin: wholeIn(values['queue.loop.timeoutMin'] ?? '', 5, 1440) ?? 120, worktreeGB: wholeIn(values['queue.agent.worktreeGB'] ?? '', 1, 5000) ?? 20, ...(near !== undefined ? { near } : {}) };
}

/** The switch, from the policy: a missing key is off. @req FR:reactor/sweep-driver/switch.config.default */
export const autoOn = (values: Record<string, string>): boolean => values['queue.agent.auto']?.trim().toLowerCase() === 'true';

/**
 * A whole number in its range, else undefined.
 * @req FR:reactor/sweep-driver/settings.card.range
 */
export function wholeIn(text: string, min: number, max: number): number | undefined {
  const s = text.trim();
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return n >= min && n <= max ? n : undefined;
}

/** The `high/low` text after a new high mark: the low mark stays when it is under the high mark, else it drops 20 points (at least 1). */
export function withHigh(current: [number, number], high: number): string {
  const low = current[1] < high ? current[1] : Math.max(1, high - 20);
  return `${high}/${low}`;
}
