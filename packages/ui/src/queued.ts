/**
 * A queued AI request as Monitoring explains it: the command it runs, and whether the board says it is still needed. Pure.
 */
import type { GroupId, QueueRow } from '@xerilium/catalyst-queue/schema';
import type { Queued } from './driver';
import { actionName, ageText, flatTitle, S, t } from './strings';

/** The board groups where each kind still has work to do. A kind with no entry fits any group. */
const SERVES: Partial<Record<Queued['kind'], (g: GroupId) => boolean>> = {
  review: (g) => ['pending', 'unreviewed', 'review', 'approval'].includes(g),
  sweep: (g) => ['pending', 'sweep', 'my-wip', 'changes', 'autopilot-attention', 'autopilot'].includes(g),
  autopilot: (g) => !g.startsWith('autopilot'),
};

export const queuedNumber = (key: string): string => key.replace(/^.*#/, '');
export const queuedKind = (q: Pick<Queued, 'kind'>): string => (q.kind === 'comment' ? S.queuedComment : actionName(q.kind));

/** What the board says about a queued request: `stale`, `maybe`, or `needed`, in plain words. */
export interface Needed { verdict: 'stale' | 'maybe' | 'needed'; text: string }

/**
 * Whether a queued request is still needed, from the cached board row and the runs. It reads no network.
 * @req FR:reactor/sweep-driver/monitor.queued.needed
 */
export function stillNeeded(q: Queued, row: QueueRow | undefined, runs: { key: string; status: string }[], now: number): Needed {
  const words = { n: queuedNumber(q.key), kind: queuedKind(q).toLowerCase() };
  if (!row) return { verdict: 'stale', text: t('queuedGone', words) };
  const busy = runs.some((r) => r.key === q.key && (r.status === 'running' || r.status === 'starting'));
  if (busy || row.detail?.agent) return { verdict: 'stale', text: t('queuedBusy', words) };
  const serves = SERVES[q.kind];
  const group = row.group ? flatTitle(row.group) : '';
  if (serves && row.group && !serves(row.group)) return { verdict: 'maybe', text: t('queuedMoved', { ...words, group }) };
  const updated = row.detail?.updatedAt ? Date.parse(row.detail.updatedAt) : NaN;
  if (updated > Date.parse(q.at)) return { verdict: 'maybe', text: t('queuedChanged', { ...words, age: ageText(Math.max(0, now - updated)) }) };
  return { verdict: 'needed', text: group ? t('queuedYes', { ...words, group }) : t('queuedYesAny', words) };
}

/**
 * The command a queued request runs: the Catalyst command of a review or a sweep, else what the kind does.
 * @req FR:reactor/sweep-driver/monitor.queued.detail
 */
export function queuedCommand(q: Queued): string {
  const n = queuedNumber(q.key);
  if (q.kind === 'review' || q.kind === 'sweep') return `/catalyst:pr-${q.kind} ${n}`;
  if (q.kind === 'autopilot') return t('queuedCmdAutopilot', { cmd: `/catalyst:pr-sweep ${n}` });
  if (q.kind === 'assist') return S.queuedCmdAssist;
  return S.queuedCmdComment;
}

/**
 * Whether a row of Queued for AI is pending work: not idle (waiting for a change), not a running AI session, and not a running check.
 * The header counts use it, so they match the nav count.
 * @req FR:reactor/board-page/open.groups.pending.counts
 */
export const isPendingRow = (r: QueueRow, running: ReadonlySet<string>): boolean => {
  const q = r.detail?.queued;
  if (!q) return true;
  return !q.idle && q.sub !== 'running' && !(q.sub === 'checking' && running.has(`${r.repo}#${r.number}`.toLowerCase()));
};
