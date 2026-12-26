/**
 * The constants, rules, and small helpers of the sweep driver. Pure: no state of a driver.
 */
import { FIX, failedChecks } from './view';
import { RECHECK_MS, causeCode, causeLook, causeReason } from './causes';
import { type Work, type LiveRun } from './executor';
import type { Preflight } from './preflight';
import type { Proof } from './verify';
import { OUTCOME } from './resolved';
import { trim } from './memory';
import { repoLabel } from '@xerilium/catalyst-queue/settings';
import { type AiActions, type Notice, type Prompt, type Run, type RunKind } from './types';

/** A status update starts no agent, so it goes first; the rest go oldest first. @req FR:reactor/sweep-driver/run.order.tier */
/** The most actions with no AI that run at once. @req FR:reactor/sweep-driver/quick.cap */
/** Updates of Auto-sweep that start for each review when both lanes have work. @req FR:reactor/sweep-driver/run.order.balance */
export const UPDATE_REVIEW_RATIO = 2;
/** The last tier of updates: no board row, or another update. @req FR:reactor/sweep-driver/run.order.tier */
export const UPDATE_TIERS = 5;
/** Auto-sweep work that waited this long goes before the rest, so no PR starves. @req FR:reactor/sweep-driver/run.order.starve */
export const STARVE_MS = 4 * 3_600_000;
/** A status update past this wall clock stops, so a hung one never holds one of the few status places. @req FR:reactor/sweep-driver/run.timeout.status */
export const STATUS_LIMIT_MS = 10 * 60_000;
export const runKind = (w: Work): RunKind => (w.kind === 'comment' ? 'assist' : w.kind);
export const TICK_MS = 10_000;
/** A local date and time with the time zone, for an entry of History. @req FR:reactor/sweep-driver/context.history.when */
export const whenOf = (iso: string): string => new Date(iso).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
/**
 * A run that uses an AI session of Reactor's cap on parallel AI runs; a check with no AI never counts as a session, and a chat the owner opened does.
 * @req FR:reactor/sweep-driver/governor.sessions.ai
 * @req FR:reactor/chat/work.count
 */
export const isAiRun = (r: { kind: string; backend: string }): boolean => r.kind !== 'server' && r.kind !== 'update-status' && r.backend !== 'check';
/** The cleanups the view and the file keep. @req FR:reactor/sweep-driver/clean.log */
export const KEEP_CLEANED = 50;
export const SAMPLE_MS = 5_000;
/** How often the queue snapshot goes to the log. @req FR:reactor/sweep-driver/snapshot.log */
export const SNAPSHOT_MS = 60_000;
export const SNAPSHOT_ITEMS = 200;
/** A snapshot with no change still goes to the log this often. */
export const HEARTBEAT_MS = 5 * 60_000;
/** The notes the view and the file keep. @req FR:reactor/sweep-driver/context.history */
export const KEEP_NOTES = 200;
/** A repeat of the same action on the same PR within this time updates its note. @req FR:reactor/sweep-driver/context.history.merge */
export const MERGE_MS = 60_000;
/** The backend name of a cloud run, which lists its own sessions. */
export const CLOUD_BACKEND = 'cloud';
/** How long Stop and save waits for the runs to save. */
export const SAVE_WAIT_MS = 120_000;
/** The groups a usage read on request ranks. @req FR:reactor/sweep-driver/governor.top.reactor */
export const TOP_ON_ASK = 3;
/** How often the sessions and servers are read. */
export const INVENTORY_MS = 15_000;

/** The kind of a systemic cause, for the page. @req FR:reactor/sweep-driver/status.banner.cause */
export const fatalCode = causeCode;

/**
 * A systemic cause in a failure, as the words the owner reads: one that holds every run, not one PR. Undefined for a failure of one PR or one repo.
 * A cause that names one repo, such as Catalyst not installed in it, is not systemic.
 * @req FR:reactor/sweep-driver/breaker.fatal
 */
export const fatalReason = causeReason;
export { RECHECK_MS };

/** The most offers to run locally that stay. @req FR:reactor/sweep-driver/memory.caps */
export const MAX_OFFERS = 50;

/**
 * The sentence of a cloud setup prompt, from the steps left and the PRs waiting.
 * @req FR:reactor/sweep-driver/block.notice.names
 */
export function promptText(name: string, missing: readonly string[], waiting?: number): string {
  const head = `${name} needs cloud setup. Steps left: ${missing.join(', ')}.`;
  return waiting === undefined ? head : `${head} ${plural(waiting, '1 PR is waiting', '{n} PRs are waiting')}.`;
}

/** The wait before a retry. @req FR:reactor/sweep-driver/run.retry.backoff */
export const BACKOFF_MS = 30_000;
/** The most resolve runs for one PR before the owner decides. @req FR:reactor/sweep-driver/prep.resolve.limit */
/** Resolve sessions for one PR before the AI gives up; the third runs at the highest effort. @req FR:reactor/sweep-driver/prep.resolve.limit */
export const MAX_RESOLVES = 3;
/** The wait before the first new resolve session; it doubles for each one after. */
/** The notices of the whole driver: sign-in, hold, check, AI test, rate limit, pause, and stall. @req FR:reactor/sweep-driver/notice.persistent */
/**
 * The notice of a systemic cause that holds every run. Reactor retries a limit or an overload by itself, so that is info.
 * A cause only the owner can fix is an error with the action that fixes it.
 * @req FR:reactor/board-page/notify.tone
 * @req FR:reactor/sweep-driver/status.banner.cause
 */
export const breakerNotice = (sys: { reason: string; code?: string; error?: string; at: string }): Notice => {
  const { severity, fix } = causeLook(sys.code);
  const base = { id: 'breaker', at: sys.at, text: sys.reason, details: { explain: `Auto-sweep started no new runs. ${sys.reason}`, ...(sys.error ? { cause: sys.error } : {}), runLog: true } };
  if (severity === 'info') return { ...base, kind: 'info' };
  return { ...base, kind: 'error', action: { label: fix.label, open: fix.open as 'auto-setup' | 'details' | 'storage' } };
};

export const PERSISTENT = /^(signin|network|breaker|check|verify:ai|rate-?limit|pause|paused|driver-stall)$/;
export const RESOLVE_WAIT_MS = 60_000;
/** How long a bot has to rebase its own PR before Reactor resolves it. @req FR:reactor/sweep-driver/bot.rebase */
export const BOT_REBASE_WAIT_MS = 10 * 60_000;
/** How often Driver reads a bot PR to see whether the bot rebased it. */
export const BOT_POLL_MS = 60_000;
/** How long a PR rests after the AI gave up on its conflict. @req FR:reactor/sweep-driver/decision.rebase.fail */
export const RESOLVE_REST_MS = 30 * 60_000;
/** The question a resolve session leaves for the owner. @req FR:reactor/sweep-driver/decision.rebase.ask */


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
export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('{n}', String(n)));

/** Why no run starts after the driver stopped. */
export const STOP_REASON = 'Reactor is stopping its runs. Restart Reactor to run them again.';


/** The most of an error the registry keeps. @req FR:reactor/sweep-driver/run.retry.reason */

/** Ends text with one full stop and never cuts a word. */
export const sentence = (s: string): string => { const t = s.replace(/\s+/g, ' ').trim(); return /[.!?]$/.test(t) ? t : `${t}.`; };
export const clip = (s: string | undefined): string | undefined => { const t = s?.replace(/\s+/g, ' ').trim(); return t ? (t.length > 200 ? `${t.slice(0, 199)}…` : t) : undefined; };

/** A pause an older build of the driver saved. */
export interface Trip { failures: number; error?: string; at: string }
/** A systemic cause that holds new runs, its last error, and when one run may try again. @req FR:reactor/sweep-driver/breaker.fatal */
export interface Cause { reason: string; /** The kind, for the page. */ code?: NonNullable<ReturnType<typeof fatalCode>>; error?: string; at: string; until: number }

export interface Entry { runId: string; key: string; runKind: RunKind; ac: AbortController; why?: 'timeout' | 'cancel' | 'shutdown'; request?: string; done: Promise<void>; /** The channel to the running agent, when it takes messages. @req FR:reactor/sweep-driver/live.send */ live?: LiveRun }
