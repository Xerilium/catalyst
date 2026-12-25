import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { S, sinceText, t } from '../strings';

/** One fact of a PR: a label and its value. */
export interface Fact { id: string; label: string; value: string }

/**
 * The facts the board already knows about a PR, shown while the AI has no brief: author, size, checks, review state, and last activity.
 * @req FR:reactor/focus/review.facts
 */
export function factsOf(row: QueueRow, now: number, why?: string): Fact[] {
  const d = row.detail;
  if (!d) return [];
  const out: Fact[] = [];
  const ago = (iso?: string) => (iso && Number.isFinite(Date.parse(iso)) ? t('focusFactAgo', { age: sinceText(Math.max(0, now - Date.parse(iso))) }) : '');
  if (why) out.push({ id: 'why', label: S.focusFactWhy, value: why });
  if (d.author) out.push({ id: 'author', label: S.focusFactAuthor, value: d.author });
  const size = d.size ?? (d.files !== undefined ? { files: d.files, added: d.added ?? 0, deleted: d.deleted ?? 0 } : undefined);
  if (size) out.push({ id: 'size', label: S.focusFactSize, value: [t('focusSize', { files: size.files, added: size.added, deleted: size.deleted }), d.xeLines ? t('focusFactSpec', { n: d.xeLines }) : ''].filter(Boolean).join(', ') });
  if (d.ci && d.ci !== 'none') out.push({ id: 'checks', label: S.focusFactChecks, value: ({ passing: S.focusCiPassing, failing: S.focusCiFailing, pending: S.focusCiPending } as Record<string, string>)[d.ci] ?? '' });
  out.push({ id: 'review', label: S.focusFactReview, value: d.draft ? S.focusFactDraft : d.approved ? S.focusFactApproved : d.waitingReview ? t('focusFactWaiting', { name: d.waitingReview }) : S.focusFactNotApproved });
  const last = ago(d.updatedAt);
  if (last) out.push({ id: 'activity', label: S.focusFactActivity, value: last });
  return out.filter((f) => f.value);
}
