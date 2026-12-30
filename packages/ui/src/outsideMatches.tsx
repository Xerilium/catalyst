/**
 * What a search finds outside the view: the other matches, and a PR of that number that the queue keeps off the list.
 * @req FR:reactor/board-page/filter.search.outside
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { groupOfRow, prName, rowKey } from './board';
import { Button, Link, Open16Regular } from './genesis';
import { linkOpen, type Open } from './links';
import { groupTitle, S, t } from './strings';

export function OutsideMatches({ rows, hidden, open }: { rows: QueueRow[]; hidden: { repo: string; number: number; url: string }[]; open: Open }) {
  if (!rows.length && !hidden.length) return null;
  return (
    <section className="rx-outside" data-testid="other-matches" aria-label={S.otherMatches}>
      {rows.length > 0 && <h2>{S.otherMatches}</h2>}
      {/* A link and nothing more: a click opens the PR, and no filter changes. @req FR:reactor/board-page/filter.search.outside.open */}
      <ul>
        {rows.map((r) => (
          <li key={rowKey(r)}>
            <Link href={r.url} {...linkOpen(r.url, open)}>{prName(r.repo, r.number)} {r.detail?.subject ?? r.title}</Link>
            <span className="rx-m">{groupTitle(groupOfRow(r))}</span>
          </li>
        ))}
      </ul>
      {hidden.map((h) => <Button key={h.url} size="small" icon={<Open16Regular />} onClick={() => open(h.url, { external: true })}>{t('openHidden', { pr: prName(h.repo, h.number) })}</Button>)}
    </section>
  );
}
