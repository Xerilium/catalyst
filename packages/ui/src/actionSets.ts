/**
 * The sets that stand for an action: the options are the actions, and a choice has the effect the action had before.
 * @req FR:reactor/decisions/structured.actions
 */
import { actionSet, type Answer, type QuestionSet } from '@xerilium/catalyst-queue/question';
import type { Followup } from '@xerilium/catalyst-queue/followups';
import { S, t } from './strings';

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
  if (!label || label === 'Leave it as it is') return '';
  return set.questions[0]?.header === 'Reply' ? own : [label, own].filter(Boolean).join('\n\n');
}

/** A follow-up that waits: Start or Dismiss, as the buttons of its row. @req FR:reactor/decisions/structured.actions.followup */
export function followupSet(f: Followup): QuestionSet {
  const base = actionSet(`followup:${f.id}`, { action: 'followup', ask: f.title, ...(f.brief ? { context: f.brief } : {}), doLabel: S.fuStart, doConsequence: S.fuStartNote });
  const q = base.questions[0]!;
  return { ...base, id: `followup:${f.id}`, questions: [{ ...q, header: 'Suggested task', options: [q.options[0]!, { label: S.fuDismiss, consequence: S.fuDismissNote }] }] };
}

/** A permission prompt of the chat. @req FR:reactor/decisions/structured.actions.chat */
export function permSet(p: { id: string; tool: string; target?: string }): QuestionSet {
  const question = `${p.tool}${p.target ? `: ${p.target}` : ''}`;
  return {
    version: 1, id: `chat:${p.id}`, summary: question, state: 'open', action: 'chat',
    questions: [{ id: 'q1', header: 'Permission', question: t('chatPermQ', { tool: question }), options: [
      { label: S.chatAllow, recommended: true, consequence: S.chatAllowNote },
      { label: S.chatAlways, consequence: S.chatAlwaysNote },
      { label: S.chatDeny, consequence: S.chatDenyNote },
    ], multiSelect: false, allowOther: false }],
  };
}
export const permAnswer = (set: QuestionSet, answers: Answer[]): 'allow' | 'always' | 'deny' => {
  const o = set.questions[0]!.options;
  const label = answers[0]?.options[0];
  return label === o[1]!.label ? 'always' : label === o[2]!.label ? 'deny' : 'allow';
};
