/**
 * Queued for AI is the one home of all the work Reactor does or will do. This puts each PR Reactor holds there, with its subgroup,
 * and flags a My WIP row that has no run of Reactor.
 * @req FR:reactor/queue/groups.pending.reactor
 * @req FR:reactor/queue/groups.pending.sub
 */
import { QUEUED_SUBS, approvedClean, isNeedsMe, type QueueList, type QueuedSub } from '@xerilium/catalyst-queue/schema';
import { isAutopilotRow } from '@xerilium/catalyst-queue/need';

/** One piece of work Reactor does or will do on a PR. */
export interface ReactorWork { key: string; sub?: QueuedSub; kind?: string; why?: string; rank?: number; origin?: 'asked' | 'auto'; since?: string; nextReason?: 'request' | 'pinned' | 'blocker' | 'priority' | 'waited'; autopilot?: boolean; /** Where a PR with no work belongs: a Waiting group with its gate, or the owner with the cause. @req FR:reactor/queue/groups.sweep */ merge?: boolean; /** The gate a PR in Refreshing PR status waits on, shown on the row. */ gate?: string; place?: { group: 'waiting-review' | 'decision' | 'draft-review'; gate?: string; cause?: string }; approved?: boolean; /** An author reply the owner must decide: the reason. */ escalate?: string }

/** A wait of Reactor's own, which ends with no act of anyone. */
const OWN_WAIT = /^(cooldown |waiting after a |waiting on |waits for |Waiting on CI: )/;

/** Who must act on a row with no work, and why. @req FR:reactor/queue/groups.pending.idle */
function idleHome(r: QueueList['rows'][number], why: string | undefined): { group: 'draft-review' | 'waiting-review' | 'decision'; cause: string } {
  const d = r.detail;
  const waits = (cause: string) => ({ group: 'waiting-review' as const, cause });
  if (d?.draftReview) return { group: 'draft-review', cause: 'You have a draft review' };
  if (d?.agent) return waits('Another AI session is on this PR');
  if (why && OWN_WAIT.test(why)) return waits(`Reactor tries again later: ${why}`);
  if (d?.waitingReview) return waits(`Waiting for ${d.waitingReview} to review`);
  const b = d?.blockers;
  const failed = (b?.checks ?? []).filter((c) => c.state === 'fail').map((c) => c.name);
  if (d?.ci === 'pending' && !b?.conflict && !b?.threads) return waits('Checks are running');
  const facts = [
    failed.length ? `The check ${failed.join(', ')} fails` : '',
    b?.conflict ? 'The PR conflicts with the base branch' : '',
    b?.threads ? 'The PR has open threads' : '',
  ].filter(Boolean);
  return { group: 'decision', cause: `${facts.join('. ') || why || 'No step is left for Reactor'}. Reactor has nothing queued for it` };
}

/** The groups that already ask the owner or hold the PR apart: a parked PR does not move out of them. */
const NOT_DECIDED = new Set<string | undefined>(['decision', 'pinned', 'snoozed', 'paused', 'my-wip', 'waiting-wip', 'draft-review', 'pending']);

export const WIP_NOTE = 'WIP label, no Reactor run';

export function withReactorWork(list: QueueList, work: ReactorWork[]): QueueList {
  // One subgroup for a PR: the first in the order of the subgroups wins.
  const best = new Map<string, ReactorWork>();
  const placed = new Map<string, ReactorWork>();
  for (const w of work) {
    const k = w.key.toLowerCase();
    const have = best.get(k);
    if (w.place && !w.sub) { placed.set(k, w); continue; }
    if (!w.sub || (have?.sub && QUEUED_SUBS.indexOf(w.sub) >= QUEUED_SUBS.indexOf(have.sub))) continue;
    best.set(k, w);
  }
  const whys = new Map(work.filter((w) => !w.sub && !w.place && w.why).map((w) => [w.key.toLowerCase(), w.why!]));
  let changed = false;
  const queued = (r: QueueList['rows'][number], q: NonNullable<NonNullable<QueueList['rows'][number]['detail']>['queued']>, gate?: string) => {
    changed = true;
    return { ...r, group: 'pending' as const, detail: { ...(r.detail ?? {}), ...(gate ? { gate } : {}), queued: q } as NonNullable<typeof r.detail> };
  };
  const rows = list.rows.map((r) => {
    const key = `${r.repo}#${r.number}`.toLowerCase();
    const w = best.get(key);
    // An Autopilot PR that waits on a reviewer, and that Reactor starts nothing on, waits on others. @req FR:reactor/queue/groups.others.review
    const p = !w ? placed.get(key)?.place : undefined;
    if (p) { changed = true; return { ...r, group: p.group, detail: { ...(r.detail ?? {}), ...(p.gate ? { gate: p.gate } : {}), held: p.cause ?? p.gate } as NonNullable<typeof r.detail> }; }
    // Reactor's own agents add the WIP label: a PR with the label that Reactor holds shows in Queued for AI > WIP. @req FR:reactor/queue/groups.pending.wip
    if (w) return queued(r, { sub: r.detail?.wip ? 'wip' : w.sub!, ...(w.merge ? { merge: true } : {}), ...(w.kind ? { kind: w.kind } : {}), ...(w.why ? { why: w.why } : {}), ...(w.rank ? { rank: w.rank } : {}), ...(w.origin ? { origin: w.origin } : {}), ...(w.since ? { since: w.since } : {}), ...(w.nextReason ? { nextReason: w.nextReason } : {}), ...(w.autopilot || isAutopilotRow(r) ? { autopilot: true, approved: approvedClean(r) } : {}) }, w.gate);
    // The WIP label of the owner's PR with no run of Reactor and no agent session: the row says why it stays. @req FR:reactor/queue/groups.pending.reactor
    if (r.group === 'my-wip' && r.detail?.wip && !r.detail.agent) { changed = true; return { ...r, detail: { ...(r.detail ?? {}), wipNote: WIP_NOTE } as NonNullable<typeof r.detail> }; }
    // No work and no request of the owner: the row is not queued, whatever the board said. @req FR:reactor/queue/groups.pending.idle
    if (r.group === 'pending' && !r.detail?.pending) {
      const { group, cause } = idleHome(r, whys.get(key));
      changed = true;
      return { ...r, group, detail: { ...(r.detail ?? {}), held: cause, doNext: cause, ...(isNeedsMe(group) ? { needsMe: true } : {}) } as NonNullable<typeof r.detail> };
    }
    return r;
  });
  // The rows of Queued for AI go in processing order: the ranked ones first by rank, the rest after in their place. @req FR:reactor/sweep-driver/queue.rank
  if (changed) {
    const slots = rows.map((r, i) => (r.group === 'pending' ? i : -1)).filter((i) => i >= 0);
    const sorted = slots.map((i) => rows[i]!).sort((a, b) => (a.detail?.queued?.rank ?? Infinity) - (b.detail?.queued?.rank ?? Infinity));
    slots.forEach((i, n) => { rows[i] = sorted[n]!; });
  }
  return changed ? { ...list, rows } : list;
}
