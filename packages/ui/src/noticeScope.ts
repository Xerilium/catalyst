/**
 * The items a counted notice link stands for. The count of the notice and the view its link opens both read this one selector, so they cannot differ.
 * @req FR:reactor/board-page/notify.scope.count
 */
import { waitsOnOwner } from '@xerilium/catalyst-queue/focus';
import { classify } from '@xerilium/catalyst-queue/path';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { isFollowupRow } from './FollowupsGroup';
import { isSuggestionRow } from './SuggestionsGroup';
import { t } from './strings';

export type ScopeKind = 'decisions' | 'suggested';

/** The rows of a scope, from every row of the board and no saved view. */
export const scopeRows = (kind: ScopeKind, rows: QueueRow[]): QueueRow[] => (kind === 'suggested'
  ? rows.filter(isFollowupRow)
  : rows.filter((r) => !isFollowupRow(r) && !isSuggestionRow(r) && waitsOnOwner(r) && classify(r).step === 'decision'));

/** The notices of the host that name a count, by id. */
const COUNTED: Record<string, ScopeKind> = { decisions: 'decisions', followups: 'suggested' };

export type ScopeCounts = Partial<Record<ScopeKind, number>>;

/** A counted notice says the count of its scope, and leaves when the scope is empty; until the items load, the host's words stay. */
export function recount<T extends { id: string; text: string; details?: { explain?: string } }>(n: T, counts: ScopeCounts): T | undefined {
  const kind = COUNTED[n.id];
  const count = kind && counts[kind];
  if (!kind || count === undefined) return n;
  if (count === 0) return undefined;
  const text = kind === 'decisions' ? (count === 1 ? t('noticeDecision1') : t('noticeDecisions', { n: count })) : (count === 1 ? t('noticeTask1') : t('noticeTasks', { n: count }));
  return { ...n, text, ...(n.details && kind === 'suggested' ? { details: { ...n.details, explain: t('noticeTasksExplain', { n: count }) } } : {}) };
}
