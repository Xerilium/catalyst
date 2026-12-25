/**
 * What the owner can do with a PR, the phrase of what to do next, and the decision the host raises when a run changed nothing.
 * @req FR:reactor/queue/valid.actions
 * @req FR:reactor/queue/rows.doNext
 * @req FR:reactor/decisions/structured.actions.noeffect
 */
import { cleanText } from './clean';
import { isBare } from './card';
import type { ActionKind, GroupId, QueueRow } from './schema';

/** The actions that apply to this PR; Snooze always does. */
export function validActionsOf(r: QueueRow): ActionKind[] {
  const d = r.detail;
  const mine = !!d?.mine;
  const out: ActionKind[] = ['snooze', 'pin', 'refresh', 'assist', 'sweep'];
  if (!mine) out.push('approve', 'request-changes', 'review');
  if (!d?.applied?.includes('autopilot')) out.push('autopilot');
  if (d?.draft) out.push('ready');
  if (!d?.draft) out.push('done');
  // A PR that waits in the queue for the AI can start now. @req FR:reactor/queue/valid.actions.run-now
  if (d?.queued && (d.queued.sub === 'review' || d.queued.sub === 'update')) out.push('run-now');
  // A change request waits on its reviewer: Reactor can ask again. @req FR:reactor/actions/re-request-review
  if (d?.waitingReview) out.push('re-request-review');
  return out;
}

const PHRASE: Partial<Record<GroupId, string>> = {
  'draft-review': 'Finish and publish the review', publish: 'Publish the review', approval: 'Approve or request changes', review: 'Review and add Autopilot', unreviewed: 'Review and add Autopilot',
  decision: 'Answer the question', 'live-active': 'Test it live', live: 'Test it live', 'autopilot-approved': 'Merge or hold it', 'autopilot-attention': 'Handle what blocks it', autopilot: 'Add Autopilot', 'autopilot-draft': 'Take it out of draft and add Autopilot',
};
/** One plain phrase of what to do with the PR; never empty. */
// A bare verdict word is never the phrase. @req FR:reactor/decisions/quality.card
export const doNextOf = (r: QueueRow): string => [r.detail?.verdict?.split(/[.\n]/)[0]?.trim()].find((x) => x && !isBare(x)) || PHRASE[r.group as GroupId] || 'Open it and decide';

/**
 * The task of the one targeted pass on a PR that a run left as it was: the exact blockers, and the rule to decide and fix by itself.
 * @req FR:reactor/sweep-driver/auto.resolve.pass
 */
export function targetedTask(r: QueueRow, label: string): string {
  const b = r.detail?.blockers;
  const lines: string[] = [];
  if (b?.threads?.count) lines.push(`${b.threads.count} open thread${b.threads.count > 1 ? 's' : ''}${b.threads.url ? ` (${b.threads.url})` : ''}${b.threads.snippet ? `; the last says: "${cleanText(b.threads.snippet)}"` : ''}`);
  for (const c of b?.checks ?? []) if (c.state === 'fail') lines.push(`Failing check: ${c.name}${c.url ? ` (${c.url})` : ''}`);
  if (b?.conflict) lines.push('Merge conflict with the base branch');
  if (b?.changes?.length) lines.push(`Changes requested by ${b.changes.join(', ')}`);
  return [
    `Work on ${label} with one goal: clear what blocks it. The last run changed nothing.`,
    'Blockers:', ...lines.map((l) => `- ${l}`),
    'Decide and fix each one yourself: edit the description or the diff, reply, resolve the threads, and ask for a new review. Use the specs and standards of the repo to choose.',
    'Ask the owner only when two valid directions exist and the repo cannot settle which. Then end with REACTOR-QUESTION and put the evidence in the question.',
    'If a thread or a check waits on another PR to land, end the report with one line `REACTOR-BLOCKED-BY: owner/repo#N` for each such PR.',
    'Keep the report under 120 words.',
  ].join('\n');
}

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
