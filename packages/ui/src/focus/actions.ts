/**
 * The actions of a Focus card, drawn from the actions the board already has.
 * @req FR:reactor/focus/card.primary.map
 * @req FR:reactor/focus/card.alternatives
 * @req FR:reactor/focus/card.nomerge
 */
import type { ActionKind, QueueRow } from '@xerilium/catalyst-queue/schema';
import { classify } from '@xerilium/catalyst-queue/path';
import { extraOf } from './extra';
import { S, actionName } from '../strings';
import { offersAutopilot } from '../actionSets';

/** What a button of a card does: a board action, the interview, or the PR in the pane. */
export type CardAction = { id: string; label: string; kind?: ActionKind; run: 'act' | 'answer' | 'review' | 'fix' };

export type Verdict = 'approve' | 'request-changes' | 'discuss';
/** The verdict in the one-line verdict of the AI. @req FR:reactor/focus/review.verdict.words */
export function verdictOf(r: QueueRow): Verdict | undefined {
  const v = r.detail?.verdict ?? '';
  if (/discuss|talk|unsure|not sure/i.test(v)) return 'discuss';
  if (/request(ing)? changes|changes? (are )?(needed|required)|not (safe|ready)|do not approve|block/i.test(v)) return 'request-changes';
  if (/approv|safe to merge|looks good|lgtm/i.test(v)) return 'approve';
  return undefined;
}

/** The label of the Autopilot button. @req FR:reactor/focus/path.nomerge */
// @req FR:reactor/focus/card.nomerge
const TURN_ON = 'Turn on Autopilot';
const A = (kind: ActionKind, label: string): CardAction => ({ id: kind, label, kind, run: 'act' });
const ANSWER: CardAction = { id: 'answer', label: 'Answer', run: 'answer' };
const REVIEW: CardAction = { id: 'review', label: 'Review', run: 'review' };

/** The recommended action and up to 3 alternatives that apply to the PR. */
export function cardActions(r: QueueRow, hasQuestion: boolean): { primary: CardAction; alternatives: CardAction[] } {
  const draft = !!r.detail?.draft;
  const valid = extraOf(r).validActions;
  // Approve is for the PR of someone else and Autopilot for the PR of the owner, never both; the host says which apply, and the owner of the PR decides only when it says nothing. @req FR:reactor/focus/layout.actions.valid
  const mine = !!r.detail?.mine;
  // @req FR:reactor/focus/card.nomerge.actions
  const applies = (k: ActionKind) => (valid ? valid.includes(k) : mine ? k !== 'approve' && k !== 'request-changes' : k !== 'autopilot' && k !== 'loop' && k !== 'loop-autopilot') && !(r.detail?.applied ?? []).includes(k as never) && (!r.labelActions || ['approve', 'approve-merge', 'request-changes', 'done', 'hand-off', 'loop', 'loop-autopilot'].includes(k) || r.labelActions.includes(k as never));
  const verdict = hasQuestion ? undefined : verdictOf(r);
  // The primary button follows the verdict. @req FR:reactor/focus/review.primary
  // A fix that Reactor offers has a button and no question. @req FR:reactor/focus/review.fix
  const fix: CardAction | undefined = !hasQuestion && r.detail?.cta ? { id: 'fix', label: r.detail.cta, run: 'fix' } : undefined;
  const byVerdict: CardAction | undefined =
    verdict === 'approve' && applies('approve') ? A('approve', 'Approve')
    : verdict === 'request-changes' && applies('request-changes') ? A('request-changes', 'Request changes')
    : verdict === 'discuss' ? { id: 'review', label: 'Open the PR', run: 'review' }
    : undefined;
  // A draft PR takes Autopilot first, where the host offers it. @req FR:reactor/focus/card.primary.draft
  const draftPilot: CardAction | undefined = draft && !hasQuestion && !fix && applies('autopilot') && offersAutopilot(r) ? A('autopilot', TURN_ON) : undefined;
  // The step decides the main button; Focus never merges. @req FR:reactor/focus/path.nomerge
  const step = hasQuestion ? undefined : classify(r).step;
  const byStep: CardAction | undefined = step === 'stalled' ? A('assist', 'Assign to AI') : step === 'autopilot' && applies('autopilot') ? A('autopilot', TURN_ON) : step === 'publish' && applies('approve') ? A('approve', 'Publish draft review') : undefined;
  // @req FR:reactor/focus/card.primary.map
  const first: CardAction = fix ?? byStep ?? draftPilot ?? byVerdict ?? (
    hasQuestion || r.action === 'decide' ? ANSWER
    : r.action === 'approve' || r.action === 'publish' ? (applies('approve') ? A('approve', 'Approve') : REVIEW)
    : r.action === 'validate' ? A('done', 'Mark live test done')
    : r.action === 'autopilot' ? (draft ? A('ready', 'Take out of draft') : offersAutopilot(r) && applies('autopilot') ? A('autopilot', TURN_ON) : REVIEW)
    : REVIEW);
  // On a bot PR, Approve and merge leads and plain Approve is beside it. @req FR:reactor/board-page/act.bot
  const bot = !!r.detail?.bot;
  const primary: CardAction = bot && step !== 'publish' && first.id === 'approve' && applies('approve-merge') ? A('approve-merge', actionName('approve-merge')) : first;
  const pool: CardAction[] = [A('approve', bot ? S.act_approveOnly : 'Approve'), A('request-changes', 'Request changes'), A('autopilot', TURN_ON), A('ready', 'Take out of draft'), A('assign-me', 'Assign to me'), A('hand-off', 'Assign or hand off'), A('done', 'Done')]
    .filter((a) => a.id !== primary.id && applies(a.kind!) && (a.kind !== 'autopilot' || offersAutopilot(r)) && (a.kind !== 'ready' || draft) && (a.kind !== 'assign-me' || step === 'stalled'));
  // Loop and Loop then Autopilot sit in More for the PR of the owner, after the 3 alternatives, and never as the primary. @req FR:reactor/actions/loop.menu
  const loops = [A('review', actionName('review')), A('loop', actionName('loop')), A('loop-autopilot', actionName('loop-autopilot'))].filter((l) => mine && l.id !== primary.id && applies(l.kind!) && (l.kind !== 'loop-autopilot' || offersAutopilot(r)));
  return { primary, alternatives: [...pool.slice(0, 3), ...loops] };
}

/** The action in plain words, as the heading of a card with no question. @req FR:reactor/focus/layout.question.plain */
export function plainAction(a: CardAction): string {
  return ({ approve: S.focusPlainApprove, autopilot: S.focusPlainAutopilot, done: S.focusPlainDone, ready: S.focusPlainReady, review: S.focusPlainReview } as Record<string, string>)[a.id] ?? a.label;
}
