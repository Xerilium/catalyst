/**
 * The end-of-list lines: PRs awaiting live validation, then the stalled, not-shown, and unread counts. Repo links live in the rail flyout.
 */
import { useId, useState, type ReactNode } from 'react';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { Link } from './genesis';
import { linkOpen, type Open } from './rows';
import { S, hiddenText, stalledText, unreadText, whyText } from './strings';

/** `repo#9` for a PR url. */
const shortOf = (u: string): string => { const m = /github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/i.exec(u); return m ? `${m[1]}#${m[2]}` : u.split('/').pop() ?? u; };

const PrLinks = ({ urls, open }: { urls: string[]; open: Open }) => <>{urls.map((u, i) => <span key={u}>{i > 0 && ', '}<Link href={u} {...linkOpen(u, open)}>{shortOf(u)}</Link></span>)}</>;

/** A count line that opens the PRs behind it; plain text when the list holds no PRs to open. */
function Count({ text, tip, children }: { text: string; tip: string; children?: ReactNode }) {
  const [on, setOn] = useState(false);
  const id = useId();
  if (!children) return <span>{text}</span>;
  return (
    <span className="rx-cnt">
      <button type="button" className="rx-fl" aria-expanded={on} aria-controls={id} title={tip} onClick={() => setOn(!on)}>{text}</button>
      {on && <span id={id} className="rx-cl">{children}</span>}
    </span>
  );
}

/**
 * The live validation line, each PR linked by number, then the stalled and not-shown counts, each a toggle that lists its PRs.
 * @req FR:reactor/board-page/open.footer
 * @req FR:reactor/board-page/open.footer.live
 * @req FR:reactor/board-page/open.footer.stalled
 * @req FR:reactor/board-page/open.footer.stalled.list
 * @req FR:reactor/board-page/open.footer.hidden
 * @req FR:reactor/board-page/open.footer.hidden.why
 * @req FR:reactor/board-page/open.footer.unread
 * @req FR:reactor/board-page/open.footer.quiet
 * @req FR:reactor/board-page/read.links
 * @req FR:reactor/app/pane.load.footer
 */
export function QueueFooter({ list, open }: { list: QueueList; open: Open }) {
  const why = [...new Set((list.hiddenPrs ?? []).map((h) => h.why))].map((w) => ({ why: w, urls: (list.hiddenPrs ?? []).filter((h) => h.why === w).map((h) => h.url) }));
  return (
    <footer className="rx-foot" aria-label={S.footerLabel}>
      <div className="rx-sum">
        <span title={S.pendingLiveTip}>{S.pendingLive}{' '}
          {list.pendingLive.length ? <PrLinks urls={list.pendingLive} open={open} /> : S.none}
        </span>
        {list.stalled > 0 && <Count text={stalledText(list.stalled)} tip={S.stalledTip}>{list.stalledPrs?.length ? <PrLinks urls={list.stalledPrs} open={open} /> : null}</Count>}
        {list.hidden > 0 && (
          <Count text={hiddenText(list.hidden)} tip={S.hiddenTip}>
            {why.length ? why.map((g) => <span key={g.why} className="rx-cw"><b>{whyText(g.why)} · {g.urls.length}:</b> <PrLinks urls={g.urls} open={open} /></span>) : null}
          </Count>
        )}
        {!!list.unread && <span>{unreadText(list.unread)}</span>}
      </div>
    </footer>
  );
}
