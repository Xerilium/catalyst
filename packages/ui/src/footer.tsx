/**
 * The end-of-list line: the pending live review, the stalled and not-shown counts. Repo links live in the rail flyout.
 */
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { Link } from './genesis';
import { linkOpen, type Open } from './rows';
import { S, hiddenText, stalledText, unreadText } from './strings';

/**
 * The pending live review line, each PR linked by number, then the stalled and not-shown counts.
 * @req FR:reactor/board-page/open.footer
 * @req FR:reactor/board-page/open.footer.live
 * @req FR:reactor/board-page/open.footer.stalled
 * @req FR:reactor/board-page/open.footer.hidden
 * @req FR:reactor/board-page/open.footer.unread
 * @req FR:reactor/board-page/open.footer.quiet
 * @req FR:reactor/board-page/read.links
 * @req FR:reactor/app/pane.load.footer
 */
export function QueueFooter({ list, open }: { list: QueueList; open: Open }) {
  return (
    <footer className="rx-foot" aria-label={S.footerLabel}>
      <div className="rx-sum">
        <span>{S.pendingLive}{' '}
          {list.pendingLive.length
            ? list.pendingLive.map((u, i) => <span key={u}>{i > 0 && ', '}<Link href={u} {...linkOpen(u, open)}>{u.split('/').pop()}</Link></span>)
            : S.none}
        </span>
        {list.stalled > 0 && <span>{stalledText(list.stalled)}</span>}
        {list.hidden > 0 && <span>{hiddenText(list.hidden)}</span>}
        {!!list.unread && <span>{unreadText(list.unread)}</span>}
      </div>
    </footer>
  );
}
