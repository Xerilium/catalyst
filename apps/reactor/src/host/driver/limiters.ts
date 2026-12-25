/**
 * The limits that delay or cap work, each with the reason it exists. A limit with no reason is removed, not kept.
 * @req FR:reactor/sweep-driver/monitor.limiters
 */
import { COOLDOWN_MS } from './scheduler';
import { STATUS_COOLDOWN_MS } from './status';
import { RESOLVE_EVERY_MS, RESOLVE_MAX } from './resolve-threads';
import { NATIVE_FRESH_MS, NATIVE_PER_PASS } from './dependents';
import { SCAN_TIMEOUT_MS } from './disk';
import { SWEEP_LIMIT } from './worktree';

export interface Limiter {
  id: string;
  /** What it limits, in plain words. */
  what: string;
  /** The value, with its unit. */
  value: string;
  /** Why it exists, in one sentence. */
  why: string;
  /** True when the value follows the machine or a setting, so the page explains what it is now. */
  dynamic?: boolean;
}

const min = (ms: number) => `${Math.round(ms / 60_000)} min`;

export function limiters(o: { starveMs: number; backoffMs: number; resolves: number; botWaitMs: number; resolveRestMs: number; statusLimitMs: number; checkFreshMs: number; updateReview: number }): Limiter[] {
  return [
    { id: 'auto.cooldown', what: 'Actions on one PR', value: `1 per ${min(COOLDOWN_MS)}`, why: 'A run that changes nothing must not start again at once; most PRs need a person or a new push before the next run helps.' },
    { id: 'status.cooldown', what: 'Status updates of one PR', value: `1 per ${min(STATUS_COOLDOWN_MS)}`, why: 'A status update rewrites the PR comment; one an hour keeps GitHub writes and notifications low.' },
    { id: 'status.fresh', what: 'Status check of a PR in the same state', value: `${Math.round(o.checkFreshMs / 3_600_000)} h`, why: 'A PR whose state did not change has the same status; the check is only a safety net against a missed change.' },
    { id: 'status.timeout', what: 'One status update', value: min(o.statusLimitMs), why: 'A hung update must not hold one of the few status places.' },
    { id: 'order.starve', what: 'Wait before work goes first', value: `${Math.round(o.starveMs / 3_600_000)} h`, why: 'Work that waited this long goes before the rest, so no PR starves behind newer work.' },
    { id: 'order.balance', what: 'Updates for each review', value: `${o.updateReview} to 1`, why: 'Both lanes progress when both have work; reviews never wait behind all updates.' },
    { id: 'retry.backoff', what: 'Wait before a retry', value: `${Math.round(o.backoffMs / 1000)} s`, why: 'A failed start usually fails again at once; a short wait lets a transient cause pass.' },
    { id: 'resolve.max', what: 'Resolve sessions for one PR', value: String(o.resolves), why: 'After three tries the conflict needs the owner; more sessions repeat the same failure.' },
    { id: 'resolve.rest', what: 'Rest of a PR after the AI gave up on its conflict', value: min(o.resolveRestMs), why: 'The owner or the author may fix it; trying again at once wastes a session.' },
    { id: 'bot.rebase', what: 'Time a bot has to rebase its own PR', value: min(o.botWaitMs), why: 'Dependency bots rebase themselves; resolving first would fight the bot.' },
    { id: 'threads.pass', what: 'Threads resolved in one pass', value: `${RESOLVE_MAX}, every ${min(RESOLVE_EVERY_MS)}`, why: 'Each resolve is a GitHub write; a small pass keeps the rate low and the History readable.' },
    { id: 'depends.read', what: 'Dependency reads', value: `${NATIVE_PER_PASS} per pass, each PR every ${min(NATIVE_FRESH_MS)}`, why: 'Each read is one GitHub call; a dependency rarely changes within minutes.' },
    { id: 'worktree.sweep', what: 'Worktrees removed in one pass', value: String(SWEEP_LIMIT), why: 'Removing hundreds at once loads the disk and slows runs; passes finish a backlog over a few reads.' },
    { id: 'disk.scan', what: 'One size scan of a folder', value: `${Math.round(SCAN_TIMEOUT_MS / 1000)} s`, why: 'A scan of a huge tree took minutes and loaded the machine; the last good value is kept.' },
    { id: 'governor.hold', what: 'New sessions while the machine is busy', value: 'by CPU and memory marks', why: 'Sessions start only below the CPU and memory marks you set, so the Mac stays usable.', dynamic: true },
    { id: 'quick.slots', what: 'Actions with no AI at once', value: 'by speed of the machine', why: 'Status updates are light; the count follows how fast the last ones finished.', dynamic: true },
    { id: 'github.budget', what: 'GitHub reads', value: 'by the rate limit left', why: 'Reads slow down when the hourly GitHub limit runs low, and resume after it resets.', dynamic: true },
  ];
}
