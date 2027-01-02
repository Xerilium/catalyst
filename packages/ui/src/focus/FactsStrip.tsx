/**
 * The facts of a PR as one wrapping strip of icon and value items: the author with the shared avatar, the size, the checks as a status dot, the review state, and the last activity.
 * @req FR:reactor/focus/review.facts
 * @req FR:reactor/focus/path.details
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { PersonAvatar } from '../chatParts';
import { CheckmarkCircle16Regular, Circle16Regular, Clock16Regular, Edit16Regular } from '../genesis';
import { S, sinceText, t } from '../strings';
import { numText } from '../format';

const CI = { passing: S.focusCiPassing, failing: S.focusCiFailing, pending: S.focusCiPending } as const;

export function FactsStrip({ row, now }: { row: QueueRow; now: number }) {
  const d = row.detail;
  if (!d) return null;
  const size = d.size ?? (d.files !== undefined ? { files: d.files, added: d.added ?? 0, deleted: d.deleted ?? 0 } : undefined);
  const updated = d.updatedAt && Number.isFinite(Date.parse(d.updatedAt)) ? t('focusFactAgo', { age: sinceText(Math.max(0, now - Date.parse(d.updatedAt))) }) : '';
  const review = d.draft ? S.focusFactDraft : d.approved ? S.focusFactApproved : d.waitingReview ? t('focusFactWaiting', { name: d.waitingReview }) : S.focusFactNotApproved;
  const item = (id: string, label: string, children: React.ReactNode) => <span key={id} role="listitem" data-fact={id} aria-label={label} className="rx-fact">{children}</span>;
  return (
    <div className="rx-fo-facts" role="list" aria-label={S.focusFacts}>
      {d.author && item('author', S.focusFactAuthor, <><PersonAvatar login={d.author} size={20} /><span>{d.author}</span></>)}
      {size && item('size', S.focusFactSize, <><span>{size.files === 1 ? S.focusFile1 : t('focusFiles', { files: size.files })}</span><span className="rx-fadd">+{size.added}</span><span className="rx-fdel">-{size.deleted}</span>{d.xeLines ? <span className="rx-fmuted">{t('focusFactSpec', { n: numText(d.xeLines) })}</span> : null}</>)}
      {d.ci && d.ci !== 'none' && item('checks', S.focusFactChecks, <><i className="rx-fdot" data-state={d.ci} aria-hidden /><span data-state={d.ci}>{CI[d.ci as keyof typeof CI] ?? d.ci}</span></>)}
      {item('review', S.focusFactReview, <>{d.approved ? <CheckmarkCircle16Regular aria-hidden /> : d.draft ? <Edit16Regular aria-hidden /> : <Circle16Regular aria-hidden />}<span>{review}</span></>)}
      {updated && item('activity', S.focusFactActivity, <><Clock16Regular aria-hidden /><span>{updated}</span></>)}
    </div>
  );
}
