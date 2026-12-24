/**
 * What the owner can do with a PR, the phrase of what to do next, and the decision the host raises when a run changed nothing.
 * @req FR:reactor/queue/valid.actions
 * @req FR:reactor/queue/rows.doNext
 * @req FR:reactor/decisions/structured.actions.noeffect
 */
import { cutWord, setId, LIMITS, type QuestionSet } from './question';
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
  return out;
}

const PHRASE: Partial<Record<GroupId, string>> = {
  'draft-review': 'Finish and publish the review', publish: 'Publish the review', approval: 'Approve or request changes', review: 'Review and add Autopilot', unreviewed: 'Review and add Autopilot',
  decision: 'Answer the question', 'live-active': 'Test it live', live: 'Test it live', 'autopilot-approved': 'Merge or hold it', 'autopilot-attention': 'Handle what blocks it', autopilot: 'Add Autopilot', 'autopilot-draft': 'Take it out of draft and add Autopilot', sweep: 'Check what the AI did',
};
/** One plain phrase of what to do with the PR; never empty. */
export const doNextOf = (r: QueueRow): string => r.detail?.verdict?.split(/[.\n]/)[0]?.trim() || PHRASE[r.group as GroupId] || 'Open it and decide';

/** One line for each open blocker. */
export function blockedLines(r: QueueRow): string[] {
  const b = r.detail?.blockers;
  const out: string[] = [];
  if (b?.threads?.count) out.push(`${b.threads.count} open thread${b.threads.count > 1 ? 's' : ''}${b.threads.author ? `, the last by ${b.threads.author}` : ''}${b.threads.snippet ? `: "${b.threads.snippet.replace(/\s+/g, ' ').slice(0, 80)}"` : ''}`);
  for (const c of b?.checks ?? []) if (c.state === 'fail') out.push(`Check failing: ${c.name}`);
  if (b?.conflict) out.push('A merge conflict with the base branch');
  if (b?.changes?.length) out.push(`Changes requested by ${b.changes.join(', ')}`);
  return out;
}

/** The decision for an owner-blocked PR where the last run changed nothing: short question, forward options, deep context apart. */
export function noEffectSet(key: string, r: QueueRow, label: string, tried?: string): QuestionSet {
  const lines = blockedLines(r);
  const question = cutWord(`${label} is still blocked: ${lines[0] ?? 'it has open blockers'}${lines.length > 1 ? ` and ${lines.length - 1} more` : ''}. How should it go on?`, LIMITS.question);
  const context = lines.map((l) => `- ${l}`).join('\n');
  const q = {
    id: 'q1', header: 'Blocked', question, context,
    options: [
      { label: 'Tell the AI what to do', recommended: true, description: 'Type an instruction. Only the AI sees it, and it is not posted to the PR.', consequence: 'The AI tries again with your instruction.' },
      { label: 'Let the AI try again', description: 'Same task, fresh look.', consequence: 'The AI runs on the PR again.' },
      { label: 'I will handle it myself', description: 'Open the PR and fix the blocker.', consequence: 'Reactor stops asking until the PR changes.' },
    ],
    multiSelect: false, allowOther: true,
  };
  return { version: 1, id: setId(key, undefined, question), summary: question, questions: [q], state: 'open', action: 'assist', ...(tried ? { more: tried } : {}) };
}

/** The row with the actions that are valid for it and the phrase of what to do. */
export function withValid(r: QueueRow): QueueRow {
  return { ...r, detail: { ...(r.detail ?? { subject: r.title }), validActions: validActionsOf(r), doNext: doNextOf(r) } };
}
