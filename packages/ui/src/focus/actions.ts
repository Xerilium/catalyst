/**
 * The actions of a Focus card, drawn from the actions the board already has.
 * @req FR:reactor/focus/card.primary.map
 * @req FR:reactor/focus/card.alternatives
 * @req FR:reactor/focus/card.nomerge
 */
import type { ActionKind, QueueRow } from '@xerilium/catalyst-queue/schema';

/** What a button of a card does: a board action, the interview, or the PR in the pane. */
export type CardAction = { id: string; label: string; kind?: ActionKind; run: 'act' | 'answer' | 'review' };

const A = (kind: ActionKind, label: string): CardAction => ({ id: kind, label, kind, run: 'act' });
const ANSWER: CardAction = { id: 'answer', label: 'Answer', run: 'answer' };
const REVIEW: CardAction = { id: 'review', label: 'Review', run: 'review' };

/** The recommended action and up to 3 alternatives that apply to the PR. */
export function cardActions(r: QueueRow, hasQuestion: boolean): { primary: CardAction; alternatives: CardAction[] } {
  const draft = !!r.detail?.draft;
  const applies = (k: ActionKind) => !(r.detail?.applied ?? []).includes(k as never) && (!r.labelActions || ['approve', 'request-changes', 'done', 'hand-off'].includes(k) || r.labelActions.includes(k as never));
  const primary: CardAction =
    hasQuestion || r.action === 'decide' ? ANSWER
    : r.action === 'approve' || r.action === 'publish' ? A('approve', 'Approve')
    : r.action === 'validate' ? A('done', 'Mark live test done')
    : r.action === 'autopilot' ? (draft ? A('ready', 'Take out of draft') : A('autopilot', 'Autopilot'))
    : REVIEW;
  const pool: CardAction[] = [A('approve', 'Approve'), A('request-changes', 'Request changes'), A('autopilot', 'Autopilot'), A('ready', 'Take out of draft'), A('hand-off', 'Assign or hand off'), A('done', 'Done')]
    .filter((a) => a.id !== primary.id && applies(a.kind!) && (a.kind !== 'ready' || draft) && (a.kind !== 'autopilot' || !draft));
  return { primary, alternatives: pool.slice(0, 3) };
}
