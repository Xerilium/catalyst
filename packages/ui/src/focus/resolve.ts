import { prName } from '../board';
import { t } from '../strings';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';

export interface Resolved { label: string; what: string }

/**
 * What happened to a step, read from the state of its PR and not from a click.
 * @req FR:reactor/focus/queue.live.gone.outcome
 */
export function outcomeOf(r: QueueRow | undefined): Resolved {
  const d = r?.detail;
  if (!r) return { label: 'Merged or closed', what: 'Merged or closed' };
  if (d?.applied?.includes('autopilot') || d?.autopilot) return { label: 'Autopilot queued', what: 'Autopilot started' };
  if (d?.queued || r.group === 'pending') return { label: 'Queued for AI', what: 'AI queued' };
  if (d?.waitsOn?.[0]) { const what = t('focusWaitsOn', { pr: prName(d.waitsOn[0].repo, d.waitsOn[0].number) }); return { label: what, what }; }
  if (d?.tori) return { label: 'AI started', what: 'AI started' };
  if (r.group === 'snoozed') return { label: 'Snoozed', what: 'Snoozed' };
  return { label: 'Handled elsewhere', what: 'Handled elsewhere' };
}
