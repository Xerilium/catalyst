/**
 * What the owner can do with a PR, the phrase of what to do next, and the decision the host raises when a run changed nothing.
 * @req FR:reactor/queue/valid.actions
 * @req FR:reactor/queue/valid.loop
 * @req FR:reactor/queue/rows.doNext
 * @req FR:reactor/decisions/structured.actions.noeffect
 */
import { cleanText } from './clean';
import { isBare } from './card';
import type { ActionKind, GroupId, QueueRow } from './schema';

/**
 * Whether an action fits the author of the PR: approve and request changes are for the PRs of others; Autopilot and Loop are for the PRs of the owner; Review fits both. Approve and Autopilot never go together.
 * One place decides it for the list of valid actions, and the host asks the same question before it writes.
 * @req FR:reactor/queue/valid.author
 */
export const fitsAuthor = (kind: ActionKind, mine: boolean): boolean => (kind === 'autopilot' || kind === 'loop' || kind === 'loop-autopilot' ? mine : kind === 'approve' || kind === 'request-changes' ? !mine : true);

/** The actions that apply to this PR; Snooze always does. */
export function validActionsOf(r: QueueRow): ActionKind[] {
  const d = r.detail;
  const mine = !!d?.mine;
  const out: ActionKind[] = ['snooze', 'pin', 'refresh', 'assist', 'sweep'];
  for (const k of ['approve', 'request-changes', 'review'] as const) if (fitsAuthor(k, mine)) out.push(k);
  if (fitsAuthor('autopilot', mine) && !d?.applied?.includes('autopilot')) out.push('autopilot');
  // Loop runs review and update rounds on the owner's own PR; Loop then Autopilot only while Autopilot is off. @req FR:reactor/queue/valid.loop
  if (fitsAuthor('loop', mine)) out.push('loop');
  if (fitsAuthor('loop-autopilot', mine) && !d?.applied?.includes('autopilot')) out.push('loop-autopilot');
  // A bot PR is approved, never put on Autopilot by itself. @req FR:reactor/queue/valid.bot
  if (d?.bot) {
    for (let i = out.length - 1; i >= 0; i--) if (out[i] === 'autopilot' || out[i] === 'loop-autopilot') out.splice(i, 1);
    if (!out.includes('approve')) out.push('approve');
    out.push('approve-merge');
  }
  if (d?.draft) out.push('ready');
  if (!d?.draft) out.push('done');
  // A PR that waits in the queue for the AI can start now. @req FR:reactor/queue/valid.actions.run-now
  if (d?.queued && (d.queued.sub === 'review' || d.queued.sub === 'update')) out.push('run-now');
  // A change request waits on its reviewer: Reactor can ask again. @req FR:reactor/actions/re-request-review
  if (d?.waitingReview) out.push('re-request-review');
  return out;
}

const PHRASE: Partial<Record<GroupId, string>> = {
  'draft-review': 'Finish and publish the review', publish: 'Publish the review', approval: 'Approve or request changes', review: 'Review it, then approve or request changes', unreviewed: 'Review it, then approve or request changes',
  'live-active': 'Test it live', live: 'Test it live', 'autopilot-approved': 'Add Autopilot to merge it', 'autopilot-attention': 'Handle what blocks it', autopilot: 'Add Autopilot', 'autopilot-draft': 'Take it out of draft and add Autopilot',
};
/** One plain phrase of what to do with the PR; never empty. */
// A bare verdict word is never the phrase. @req FR:reactor/decisions/quality.card
export const doNextOf = (r: QueueRow): string => questionOf(r) || fixAsk(r) || [r.detail?.verdict?.split(/[.\n]/)[0]?.trim()].find((x) => x && !isBare(x)) || PHRASE[r.group as GroupId] || waitsOnOf(r);
/** The question of a row, in its own words: a card never says to answer a question it does not show. @req FR:reactor/queue/rows.doNext.question */
const questionOf = (r: QueueRow): string | undefined => {
  const d = r.detail;
  const asked = d?.question?.questions?.[0]?.question ?? d?.decision?.questions?.[0]?.question;
  return asked?.trim() || (r.group === 'decision' && d?.ask?.trim().endsWith('?') ? d.ask.trim() : undefined);
};
/** What a row with no question waits on. @req FR:reactor/queue/rows.doNext.wait */
const waitsOnOf = (r: QueueRow): string => {
  const d = r.detail;
  if (r.group === 'decision' && d?.mine && d.approved && !d.blockers) return 'Merge it on GitHub';
  const failed = (d?.blockers?.checks ?? []).filter((c) => c.state === 'fail').map((c) => c.name);
  if (failed.length) return `Reactor handles the failed check: ${failed.join(', ')}`;
  if (d?.blockers?.conflict) return 'Reactor fixes the conflict with the base branch';
  if (d?.blockers?.threads) return 'Reactor answers the open threads';
  if (d?.ci === 'pending') return 'Waiting on CI';
  if (d?.waitingReview) return 'Waiting for a reviewer';
  if (r.group === 'pending') return 'Waiting for Reactor to work on it';
  return /^waiting|wait$/.test(r.group ?? '') ? 'Waiting on others' : 'Nothing to decide';
};
/** The ask of a row that a button alone fixes. @req FR:reactor/queue/rows.doNext.fix */
const fixAsk = (r: QueueRow): string | undefined => (r.detail?.cta && !r.detail.question && !r.detail.decision?.questions?.length ? r.detail.ask : undefined);

/** The labels of a PR with their colors; the labels the board reads itself are left out. */
export function labelsOf(names: string[], colors: Record<string, string> = {}): { name: string; color?: string }[] {
  return names.filter((n) => !/^(needs|status):/i.test(n)).map((name) => ({ name, ...(colors[name] ? { color: colors[name] } : {}) }));
}

/** The PRs that are stacked on this one: merging it unblocks them. */
export function unblocksOf(r: QueueRow, all: QueueRow[]): { repo: string; number: number; num: number; title: string }[] {
  const k = `${r.repo}#${r.number}`.toLowerCase();
  return all.filter((o) => o.detail?.stackedOn?.toLowerCase() === k).map((o) => ({ repo: o.repo, number: o.number, num: o.number, title: o.title }));
}

const verdictOf = (v: string | undefined): 'approve' | 'request-changes' | 'discuss' | undefined => (!v ? undefined : /request/i.test(v) ? 'request-changes' : /approve|ok|lgtm/i.test(v) ? 'approve' : /discuss|question|unsure/i.test(v) ? 'discuss' : undefined);
const concernOf = (c: string): { text: string; file?: string; line?: number } => { const m = /^(\S+\.\w+):(\d+)\s+(.*)$/.exec(c); return m ? { text: m[3]!, file: m[1]!, line: Number(m[2]) } : { text: c }; };

/** The row with the actions that are valid for it and the phrase of what to do. */
export function withValid(r: QueueRow, all: QueueRow[] = [], labels: { name: string; color?: string }[] = []): QueueRow {
  const unblocks = unblocksOf(r, all);
  const d = r.detail;
  const waits = ['draft-review', 'publish', 'approval', 'review', 'unreviewed'].includes(r.group ?? '');
  const brief = cleanText(d?.why) || undefined;
  const concerns = (d?.items ?? []).map((c) => cleanText(c)).filter(Boolean);
  return { ...r, detail: { ...(r.detail ?? { subject: r.title }), validActions: validActionsOf(r), doNext: doNextOf(r), ...(brief && waits ? { brief } : {}), ...(waits && concerns.length ? { concerns, concernsTotal: concerns.length } : {}), ...(waits && d?.files !== undefined ? { size: { files: d.files, added: d.added ?? 0, deleted: d.deleted ?? 0 } } : {}), ...(waits && !brief && !d?.verdict ? { preparing: true } : {}),
    ...(waits && (brief || concerns.length || verdictOf(d?.verdict)) ? { review: { ...(brief ? { brief } : {}), ...(verdictOf(d?.verdict) ? { verdict: verdictOf(d?.verdict)! } : {}), ...(concerns.length ? { concerns: concerns.map(concernOf), concernsTotal: concerns.length } : {}), ...(d?.files !== undefined ? { size: `+${d.added ?? 0} -${d.deleted ?? 0}, ${d.files} files` } : {}) } } : {}), ...(labels.length ? { labels } : {}), ...(unblocks.length ? { unblocks } : {}) } };
}
