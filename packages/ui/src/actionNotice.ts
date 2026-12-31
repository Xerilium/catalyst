/**
 * The words of the notice that follows an action the owner requested, from the click to the end.
 * @req FR:reactor/board-page/act.progress
 */
import type { ActionKind } from '@xerilium/catalyst-queue/schema';
import { S, actionName, t } from './strings';

/** The name of an action in its notices. The first phase of Loop then Autopilot is a Loop; the host ends the second phase with its own notice. @req FR:reactor/actions/loop.menu */
export const progressAction = (kind: ActionKind): string => (kind === 'hand-off' ? S.actHandOff : actionName(kind === 'loop-autopilot' ? 'loop' : kind));

/** What the host says of the item: waiting in the queue with a place and a reason, running, or gone as done. */
export type Progress = { state: 'waiting'; rank?: number; /** The place the host reports; it wins over the rank. */ position?: number; why?: string } | { state: 'ended'; outcome: 'failed' | 'cancelled'; reason?: string } | { state: 'running' } | { state: 'not-started'; reason?: string } | 'done' | undefined;

export function progressText(action: string, pr: string, p: Progress): string {
  if (p === 'done') return t('actDone', { action, pr });
  if (p?.state === 'ended') return t(p.outcome === 'failed' ? 'actFailed' : 'actCancelled', { action, pr }) + (p.reason ? ` · ${p.reason}` : '');
  if (p?.state === 'not-started') return `${t('actNotStarted', { action, pr })} · ${p.reason || S.actNoCause}`;
  if (p?.state === 'running') return t('actRunning', { action, pr });
  if (p?.state === 'waiting') return t('actQueued', { action, pr, place: (p.position ?? p.rank) ? t('actPlace', { rank: p.position ?? p.rank ?? 0 }) : '', why: p.why ? ` (${p.why})` : '' });
  return t('actRequested', { action, pr });
}

/** True when the state differs from the last one posted. @req FR:reactor/board-page/act.progress.once */
export function changed(w: { said?: string }, p: Progress): boolean {
  const now = JSON.stringify(p);
  if (w.said === now) return false;
  w.said = now;
  return true;
}

/** The key of the one progress row of a PR: a later state of any action on it replaces the row. @req FR:reactor/board-page/notify.pr.replace */
export const prNoticeKey = (rowKey: string): string => `pr:${rowKey}`;
/** The key of a failure row, apart from the progress row, so a later state never hides it. @req FR:reactor/board-page/notify.pr.replace */
export const prFailKey = (rowKey: string, action: string): string => `pr:${rowKey}:fail:${action}`;
/**
 * The sentence of a notice about a PR, as the one builder makes it: `{alias} #{n}: {Sentence}`.
 * A "Working on it" message of the host is the in-progress state of the action, named by its label.
 * @req FR:reactor/board-page/notify.pr.replace
 */
export function prSentence(pr: string, action: string, hostText?: string): string {
  const s = (hostText ?? '').trim();
  if (!s || /^working on it/i.test(s)) return t('actWorking', { action, pr });
  if (s.startsWith(`${pr}:`)) return s;
  return `${pr}: ${s.charAt(0).toUpperCase()}${s.slice(1)}`;
}
