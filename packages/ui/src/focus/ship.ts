import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { classify } from '@xerilium/catalyst-queue/path';
import { focusKey } from '@xerilium/catalyst-queue/focus';
import { S, t } from '../strings';

/** What one PR of the milestone is on the path. @req FR:reactor/focus/path.track */
export type SegState = 'cleared' | 'passed' | 'cur' | 'step' | 'ai' | 'others' | 'snoozed';

export interface Seg { key: string; state: SegState; row?: QueueRow }

export interface ShipInfo { segs: Seg[]; m: number; cleared: number; needs: number; ai: number; others: number; passed: number; snoozed: number }

const ORDER: SegState[] = ['cleared', 'passed', 'cur', 'step', 'snoozed', 'ai', 'others'];

/**
 * The segments of the ship track, in path order, and the counts under it.
 * @req FR:reactor/focus/path.progress
 * @req FR:reactor/focus/path.track
 */
export function shipInfo(base: string[], rows: QueueRow[], o: { done: string[]; cur?: string; snoozed?: string[] }): ShipInfo {
  const by = new Map(rows.map((r) => [focusKey(r), r] as const));
  const segs: Seg[] = base.map((key) => {
    const row = by.get(key);
    if (!row) return { key, state: 'cleared' as const };
    if (o.snoozed?.includes(key)) return { key, state: 'snoozed' as const, row };
    if (o.done.includes(key)) return { key, state: 'passed' as const, row };
    if (key === o.cur) return { key, state: 'cur' as const, row };
    const c = classify(row).state;
    return { key, state: c === 'step' ? ('step' as const) : c === 'ai' ? ('ai' as const) : ('others' as const), row };
  });
  segs.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const n = (s: SegState) => segs.filter((x) => x.state === s).length;
  return { segs, m: segs.length, cleared: n('cleared') + n('passed'), needs: n('cur') + n('step'), ai: n('ai'), others: n('others'), passed: n('passed'), snoozed: n('snoozed') };
}

const DAY = 86_400_000;
export interface DueChip { text: string; tone: 'over' | 'soon' | 'ok' }

/**
 * The due chip of the milestone: the date and the days left, red when late, yellow within 3 days.
 * @req FR:reactor/focus/path.due
 */
// @req FR:reactor/focus/path.due.tone
// @req FR:reactor/focus/path.due.none
export function dueChip(dueOn: string | undefined, now: number): DueChip | undefined {
  const due = dueOn ? Date.parse(dueOn) : NaN;
  if (Number.isNaN(due)) return undefined;
  const day = (ms: number) => Math.floor(ms / DAY);
  const days = day(due) - day(now);
  const date = new Date(due).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  if (days < 0) return { tone: 'over', text: t(days === -1 ? 'focusDueOver1' : 'focusDueOver', { date, n: -days }) };
  if (days === 0) return { tone: 'soon', text: S.focusDueToday };
  return { tone: days <= 3 ? 'soon' : 'ok', text: t(days === 1 ? 'focusDueLeft1' : 'focusDueLeft', { date, n: days }) };
}

export type FinishKind = 'ready' | 'almost' | 'idle' | 'snoozed' | 'still';

/**
 * Which finish state the counts allow. Ready to ship needs every PR cleared and none skipped, snoozed, or held.
 * @req FR:reactor/focus/path.finish.ready
 * @req FR:reactor/focus/path.finish.one
 */
export function finishOf(i: Pick<ShipInfo, 'm' | 'cleared' | 'needs' | 'ai' | 'others' | 'passed' | 'snoozed'>): FinishKind {
  if (i.needs > 0) return 'still';
  if (i.snoozed > 0) return 'snoozed';
  if (i.ai + i.others > 0) return 'idle';
  if (i.passed > 0) return 'almost';
  return i.cleared === i.m ? 'ready' : 'idle';
}
