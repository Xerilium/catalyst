/**
 * The words of the notice that follows an action the owner requested, from the click to the end.
 * @req FR:reactor/board-page/act.progress
 */
import { t } from './strings';

/** What the host says of the item: waiting in the queue with a place and a reason, running, or gone as done. */
export type Progress = { state: 'waiting'; rank?: number; why?: string } | { state: 'running' } | { state: 'not-started'; reason?: string } | 'done' | undefined;

export function progressText(action: string, pr: string, p: Progress): string {
  if (p === 'done') return t('actDone', { action, pr });
  if (p?.state === 'not-started') return t('actNotStarted', { action, pr }) + (p.reason ? ` · ${p.reason}` : '');
  if (p?.state === 'running') return t('actRunning', { action, pr });
  if (p?.state === 'waiting') return t('actQueued', { action, pr, place: p.rank ? t('actPlace', { rank: p.rank }) : '', why: p.why ? ` (${p.why})` : '' });
  return t('actRequested', { action, pr });
}
