/**
 * The sets that stand for an action: the options are the actions, and a choice has the effect the action had before.
 * @req FR:reactor/decisions/card.only
 */
import { actionSet, type Answer, type QuestionSet } from '@xerilium/catalyst-queue/question';
import type { Followup } from '@xerilium/catalyst-queue/followups';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { S, t } from './strings';

/** True for a PR of the owner: the host says so, else it has no other author. */
export const ownsPr = (r: Pick<QueueRow, 'detail'>): boolean => r.detail?.mine ?? !r.detail?.author;

/** True when a run on this PR only reads and comments: the owner did not write it, and it is no bot PR they took over. @req FR:reactor/sweep-driver/switch.untrusted.tools.note */
export const aiReadsOnly = (r: Pick<QueueRow, 'detail'>): boolean => !ownsPr(r) && r.detail?.adopted !== 'bot';

/**
 * The one rule for the Autopilot action, for every surface: offer it for every PR of the owner that lacks the label, in any group, draft or not, paused or not; never for the PR of someone else or one that has it.
 * The groups under Needs Autopilot hold PRs without the label, so they keep it.
 * @req FR:reactor/board-page/act.autopilot.once
 */
export function offersAutopilot(r: Pick<QueueRow, 'group' | 'detail'>): boolean {
  const d = r.detail;
  return ownsPr(r) && !d?.applied?.includes('autopilot') && !d?.autopilot;
}

/** The labels a PR has for the action menu, with Autopilot added when it is not offered, so every menu hides it the same way. */
export const appliedOf = (r: Pick<QueueRow, 'group' | 'detail'>): string[] => [...(r.detail?.applied ?? []), ...(offersAutopilot(r) ? [] : ['autopilot'])];

/** True when the owner picked the first option of the set, the action itself. */
export const choseFirst = (set: QuestionSet, answers: Answer[]): boolean => {
  const first = set.questions[0]?.options[0]?.label;
  return !!first && !!answers[0]?.options.includes(first);
};

/** The text of the owner as a comment: the free text for a reply, else the option and the note. @req FR:reactor/decisions/structured.actions.reply */
export function replyText(set: QuestionSet, answers: Answer[]): string {
  const a = answers[0];
  const label = a?.options[0];
  const own = [a?.other?.trim(), a?.note?.trim()].filter(Boolean).join('\n\n');
  if (!label) return '';
  return set.questions[0]?.header === 'Reply' ? own : [label, own].filter(Boolean).join('\n\n');
}

/** A follow-up that waits: Start or Dismiss, as the buttons of its row. @req FR:reactor/decisions/structured.actions.followup */
export function followupSet(f: Followup): QuestionSet {
  const base = actionSet(`followup:${f.id}`, { action: 'followup', ask: f.title, ...(f.brief ? { context: f.brief } : {}), doLabel: S.fuStart, doConsequence: S.fuStartNote });
  const q = base.questions[0]!;
  return { ...base, id: `followup:${f.id}`, questions: [{ ...q, header: 'Suggested task', options: [q.options[0]!, { label: S.fuDismiss, consequence: S.fuDismissNote }] }] };
}

