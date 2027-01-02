/**
 * The end-of-list line: the PRs that could not be read. Repo links live in the rail flyout.
 */
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { S, unreadText } from './strings';

/**
 * Only the could-not-read count; the app places every other PR itself.
 * @req FR:reactor/board-page/open.footer
 * @req FR:reactor/board-page/open.footer.unread
 * @req FR:reactor/board-page/open.footer.quiet
 */
export function QueueFooter({ list }: { list: QueueList }) {
  return (
    <footer className="rx-foot" role="group" aria-label={S.footerLabel}>
      <div className="rx-sum">{!!list.unread && <span>{unreadText(list.unread)}</span>}</div>
    </footer>
  );
}
