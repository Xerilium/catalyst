/**
 * The queue: which PRs wait on the owner, in one order, one action each.
 */
import { GROUP_ORDER, LABEL_ACTION_KINDS, type GroupId, type LabelActionKind, type HiddenWhy, type QueueList, type QueueRow, type QueueFacts, type SavedActions } from './schema';
import { openBlockers } from './blocked';
import { prRef } from './prRef';
import { actionOfGroup, boardGroupOf, flagsOf, detailOf, latestMilestones, rawAskOf, reviewedOf, savedFor, scopeDrop, staleOf, openThreadsOf } from './board';
import { withValid, labelsOf } from './valid';
import { approvedBefore, approvedByMe, autopilotIn, ciOf, isAgentText, isAutopilot, minutesOf, ownsRepo, collectionOf, same, shaAtHead, specLinesOf, stateOf, type RuleCtx } from './rules';
import { reasonOf } from './strings';
import { cardOf, isBare } from './card';
import { prExcluded, repoExcluded } from './exclude';
import { rankPrs } from './score';

/** The words of a blocker that is no thread: a merge conflict, or the failing checks. */
const otherBlock = (d: { blockers?: { conflict?: boolean; checks?: { name: string; state: string }[] } }): string | undefined => {
  if (d.blockers?.conflict) return 'Merge conflict with the base branch.';
  const f = d.blockers?.checks?.filter((c) => c.state === 'fail') ?? [];
  return f.length ? `Failing check${f.length === 1 ? '' : 's'}: ${f.slice(0, 2).map((c) => c.name).join(', ')}.` : undefined;
};

/**
 * An agent reviewed the current head: a prefixed review on the head commit, or a report record for the head.
 * @req FR:reactor/queue/mine.reviewed
 * @req FR:reactor/queue/mine.reviewed.match
 * @req FR:reactor/queue/mine.reviewed.report
 */
export function reviewedAtHead(pr: QueueFacts, ctx: RuleCtx): boolean {
  const head = pr.headOid.toLowerCase();
  if (!head) return false;
  // Only the owner's login (agents post under it) counts, never a dismissed review.
  if (pr.reviews.some((v) => same(v.author, ctx.user) && v.state !== 'DISMISSED' && v.body && isAgentText(v.body, ctx.policy) && v.commitOid?.toLowerCase() === head)) return true;
  return shaAtHead(ctx.reports?.get(pr.url.toLowerCase())?.headSha, head);
}

/**
 * Facts and the owner's saved actions to the board. Pure.
 * @req FR:reactor/queue/list.group
 * @req FR:reactor/queue/list.rank
 * @req FR:reactor/queue/list.reason
 * @req FR:reactor/queue/list.reason.once
 * @req FR:reactor/queue/list.action.set
 * @req FR:reactor/queue/list.action.only
 * @req FR:reactor/queue/groups.tree
 * @req FR:reactor/queue/mine.waiting.unasked
 * @req FR:reactor/queue/rows.stalled
 * @req FR:reactor/queue/hidden.count
 * @req FR:reactor/queue/hidden.unread
 * @req FR:reactor/queue/policy.projects.order
 * @req FR:reactor/queue/policy.first-repos
 * @req FR:reactor/queue/mine.excluded
 * @req FR:reactor/queue/rows.autopilot
 */
/**
 * The label actions of a PR: each kind whose label its repo has, or the PR itself has, so the page offers only actions that can work.
 * While the repo's labels are unknown, only the labels the PR has count.
 * @req FR:reactor/queue/rows.labels
 */
export function labelActionsOf(pr: QueueFacts, ctx: RuleCtx): LabelActionKind[] {
  const repo = ctx.repoFlags?.get(pr.repo.toLowerCase());
  const on = new Set<LabelActionKind>([...(repo ?? []), ...(flagsOf(pr) ?? [])]);
  if ((repo && autopilotIn(pr.repo, ctx)) || isAutopilot(pr, ctx.policy)) on.add('autopilot');
  return LABEL_ACTION_KINDS.filter((k) => on.has(k));
}

export function buildQueue(facts: QueueFacts[], ctx: RuleCtx, saved: SavedActions = { actions: [], comments: [] }): QueueList {
  const seen = new Set<string>();
  type Built = { row: QueueRow };
  const built: Built[] = [];
  const hiddenPrs: { url: string; why: HiddenWhy }[] = [];
  const latest = latestMilestones(facts);
  const factsOf = new Map(facts.map((f) => [f.url, f.labels]));
  const colorsOf = new Map(facts.map((f) => [f.url, f.labelColors]));
  let stalled = 0, unread = 0;
  const scored = [...new Map(facts.map((f) => [f.url.toLowerCase(), f])).values()];
  const blockersByUrl = new Map(facts.map((f) => [f.url, openBlockers(f, scored)]));
  for (const pr of facts) {
    const url = pr.url.toLowerCase();
    if (seen.has(url)) continue;
    seen.add(url);
    if (pr.unread) unread++;
    const pinned = !!ctx.pinned?.has(`${pr.repo}#${pr.number}`.toLowerCase());
    let pinnedHidden: 'hidden' | 'excluded' | undefined;
    const drop = scopeDrop(pr, ctx);
    // A pinned PR is hidden from the count but keeps its row. @req FR:reactor/queue/groups.pinned.always
    if (drop) { hiddenPrs.push({ url: pr.url, why: drop }); if (!pinned) continue; pinnedHidden = 'excluded'; }
    const mine = same(pr.author, ctx.user);
    const waiting = !mine && (pr.requested.some((l) => same(l, ctx.user)) || ownsRepo(pr.repo, ctx));
    // A PR that does not ask the owner stays off the board. @req FR:reactor/queue/mine.waiting.unasked
    const unasked = !mine && !waiting && !isAutopilot(pr, ctx.policy) ? 'others' : undefined;
    if (unasked) { hiddenPrs.push({ url: pr.url, why: unasked }); if (!pinned) continue; pinnedHidden ??= 'hidden'; }
    const st = stateOf(pr, ctx);
    const s = savedFor(pr, saved, ctx.now);
    if (st.stalled) stalled++;
    const group = boardGroupOf(pr, ctx, s);
    const d = detailOf(pr, ctx, group, s);
    // An open Autopilot PR keeps its action, the sweep, whatever group its state puts it in. @req FR:reactor/queue/groups.sweep
    const action = d.autopilot ? 'sweep' as const : actionOfGroup(group);
    const lines = specLinesOf(pr);
    // @req FR:reactor/queue/rows.blocked-by.row
    const waitsOn = blockersByUrl.get(pr.url)!.map((f) => ({ repo: f.repo, number: f.number, title: f.title, url: f.url }));
    // The owner's own review of another person's PR with no approval: the reason says so, with the state and the last note. @req FR:reactor/queue/rows.reviewed
    const reviewed = !mine && (group === 'changes' || group === 'waiting') && !approvedByMe(pr, ctx.user) ? reviewedOf(pr, ctx.user) : undefined;
    const base = reviewed ? `You reviewed it: ${reviewed.threads ? `${reviewed.threads} open thread${reviewed.threads === 1 ? '' : 's'}` : reviewed.state}, no approval.` : reasonOf(action, rawAskOf(pr, ctx, group) ?? d.blocker ?? d.why ?? st.blocker, { again: approvedBefore(pr, ctx.user), ci: ciOf(pr.checks), unresolved: openThreadsOf(pr, ctx.user).length, reviewComments: pr.pendingReview?.comments.length ?? 0, reviewed: reviewedAtHead(pr, ctx), ...(otherBlock(d) ? { other: otherBlock(d)! } : {}) });
    // Another person's PR in a waiting group names who it waits on, never a decision of the owner. @req FR:reactor/queue/rows.waiting.reason
    // An escalated review says what holds the PR, from the facts of the board. @req FR:reactor/queue/rows.escalated.reason
    const bl = d.blockers;
    const held = [
      ...(bl?.threads ? [`${bl.threads.count} open thread${bl.threads.count === 1 ? '' : 's'}`] : []),
      ...(bl?.checks?.filter((c) => c.state === 'fail').length ? [`failing check${bl.checks.filter((c) => c.state === 'fail').length === 1 ? '' : 's'}: ${bl.checks.filter((c) => c.state === 'fail').map((c) => c.name).slice(0, 2).join(', ')}`] : []),
      ...(bl?.conflict ? ['a merge conflict'] : []),
    ];
    const escalated = base === 'The AI review needs your decision.' && held.length ? `The AI review needs your decision: ${held.join('; ')}. What should happen?` : undefined;
    // The generic line fits no group: each names its own cause. @req FR:reactor/queue/rows.generic.reason
    const generic = base !== 'Your decision is due.' ? undefined : group === 'review' ? 'The AI review recommends changes to request.' : group === 'changes' ? `Waiting on ${pr.author} to answer your threads.` : group === 'recommend-wait' ? `The AI review recommends to wait for ${pr.author}.` : group === 'paused' ? 'Paused by label. Open the PR to decide.' : undefined;
    // A review that escalated with no reason and no fact goes back to be reviewed, with that said. @req FR:reactor/decisions/quality.thin
    const thinEscalation = group === 'unreviewed' && ctx.reports?.get(pr.url.toLowerCase())?.verdict === 'escalate';
    const reason0 = thinEscalation ? 'The AI review gave no reason. It needs a clearer review.' : escalated ?? generic ?? (!mine && (group === 'waiting' || group === 'waiting-draft' || group === 'waiting-wip' || group === 'waiting-review') && /decision/i.test(base) ? `Waiting on ${pr.author}.` : base)
    // A decision row says its question, never a tag word such as Ask. @req FR:reactor/decisions/quality.card
    const card0 = group === 'decision' ? cardOf(d) : undefined;
    const reason = card0 && (isBare(reason0) || reason0 === 'Ask' || reason0 === 'The AI review needs your decision.' || reason0 === 'Your decision is due.') ? card0.title : reason0;
    const m = pr.milestone?.name;
    const isLatest = m ? latest.get(pr.repo) === m : !latest.has(pr.repo);
    built.push({
      row: {
        url: pr.url, repo: pr.repo, number: pr.number, title: pr.title, action, group, collection: collectionOf(pr.repo, ctx.policy), autopilotAvailable: autopilotIn(pr.repo, ctx), labelActions: labelActionsOf(pr, ctx), ...staleOf(pr, ctx.user),
        // @req FR:reactor/queue/rows.blocked-by.reason
        reason: mine && action === 'autopilot' && waitsOn[0] ? `Waits on ${waitsOn[0].repo.toLowerCase() === pr.repo.toLowerCase() ? `PR ${waitsOn[0].number}` : prRef(waitsOn[0].repo, waitsOn[0].number)} to merge.` : reason,
        minutes: minutesOf(action, lines, ctx.policy), detail: { ...d, ...(waitsOn[0] ? { waitsOn, stackedOn: `${waitsOn[0].repo}#${waitsOn[0].number}` } : {}), ...(group === 'decision' ? (() => { const c = cardOf(d); return c ? { decision: c } : {}; })() : {}), ...(reviewed ? { reviewed } : {}), ...(isLatest ? { latest: true } : {}), ...(pinned && (pinnedHidden ?? (s.snoozed ? 'snoozed' : undefined)) ? { pinnedHidden: pinnedHidden ?? 'snoozed' } : {}) },
      },
    });
  }
  const known = ctx.policy.known.filter((r) => !repoExcluded(r, ctx.policy.excludeRepos)).map((repo) => ({ repo, collection: collectionOf(repo, ctx.policy) }));
  const places = rankPrs({
    facts: scored.filter((f) => !prExcluded(f, ctx.policy)), policy: ctx.policy, user: ctx.user, waitsOn: blockersByUrl,
    minutes: new Map(built.map((x) => [x.row.url, x.row.minutes])),
  });
  for (const { row } of built) { const at = places.get(row.url); if (at && row.detail) row.detail = { ...row.detail, rank: at.rank, rankWhy: at.why }; }
  const rank = (g?: string) => (GROUP_ORDER as readonly string[]).indexOf(g ?? '');
  // A pinned PR the policy excludes has no score: it goes last.
  const place = (r: QueueRow) => r.detail?.rank ?? Number.MAX_SAFE_INTEGER;
  built.sort((a, b) => rank(a.row.group) - rank(b.row.group) || place(a.row) - place(b.row));
  return {
    v: 1, at: ctx.now.toISOString(), user: ctx.user, rows: ((all) => all.map((x) => withValid(x, all, labelsOf(factsOf.get(x.url) ?? [], colorsOf.get(x.url)))))(built.map((x) => x.row)), ...(built.length ? { collections: collectionsOf(built.map((x) => x.row), ctx) } : {}), ...(ctx.policy.firstRepos.length ? { firstRepos: ctx.policy.firstRepos } : {}),
    ...(Object.keys(ctx.policy.names).length ? { names: ctx.policy.names } : {}), ...(known.length ? { repos: known } : {}),
    stalled, hidden: hiddenPrs.length, ...(hiddenPrs.length ? { hiddenPrs } : {}), ...(unread ? { unread } : {}),
  };
}

/** Collection names: policy order first, then the rest as they appear. */
const collectionsOf = (rows: QueueRow[], ctx: RuleCtx): string[] => {
  const named = ctx.policy.collections.map((p) => p.name);
  return [...new Set([...named, ...rows.map((r) => r.collection)])].filter((n) => rows.some((r) => r.collection === n));
};
