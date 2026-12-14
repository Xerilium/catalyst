/**
 * The footer: summary lines, the Filtered row, and the repo links by project.
 */
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { Link } from './genesis';
import { filteredLinks, footerColumns, type Sel } from './board';
import { linkOpen, type Open } from './rows';
import { S, hiddenText, stalledText, t, unreadText } from './strings';

/**
 * The pending live review line, each PR linked by number, then the stalled and not-shown counts, the Filtered row, and the repo links.
 * @req FR:reactor/board-page/open.footer
 * @req FR:reactor/board-page/open.footer.live
 * @req FR:reactor/board-page/open.footer.stalled
 * @req FR:reactor/board-page/open.footer.hidden
 * @req FR:reactor/board-page/open.footer.unread
 * @req FR:reactor/board-page/open.footer.quiet
 * @req FR:reactor/board-page/open.footer.repos
 * @req FR:reactor/board-page/open.footer.repos.open
 * @req FR:reactor/board-page/open.footer.filtered
 * @req FR:reactor/board-page/read.links
 * @req FR:reactor/board-page/open.brand.maker
 * @req FR:reactor/board-page/settings.@page.open
 * @req FR:reactor/app/pane.load.footer
 */
export function QueueFooter({ list, rows, sel, open, onSettings, onAbout }: { list: QueueList; rows: QueueRow[]; sel: Sel; open: Open; onSettings?: () => void; onAbout?: () => void }) {
  const filtered = filteredLinks(rows, sel);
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
      {filtered.length > 0 && (
        <section className="rx-fil" aria-label={S.filtered}>
          <h2>{S.filtered}</h2>
          {filtered.map((f) => (
            <Link key={`${f.repo}${f.ms}`} href={f.url} title={f.ms ? t('repoFiltered', { repo: f.name, ms: f.ms === 'none' ? S.noMilestoneWord : f.ms }) : t('repoPulls', { repo: f.name })} {...linkOpen(f.url, open)}>
              {f.name}{f.ms && <span className="rx-fm"> · {f.ms === 'none' ? S.noRepoName : f.ms}</span>}
            </Link>
          ))}
        </section>
      )}
      <div className="rx-fcols">
        {footerColumns(rows, list.projects, list.repos).map((c) => (
          <section key={c.name} className="rx-fcol" data-wide={c.wide || undefined} aria-label={c.name}>
            <h2>{c.name}</h2>
            <div className="rx-fu">{c.repos.map((r) => <Link key={r.repo} href={r.url} title={t('repoPulls', { repo: r.name })} {...linkOpen(r.url, open)}>{r.name}</Link>)}</div>
          </section>
        ))}
      </div>
      <p className="rx-about">
        <span>{S.title}</span><span aria-hidden>·</span><span>{S.madeByLine}</span>
        {onSettings && <><span aria-hidden>·</span><Link as="button" onClick={onSettings}>{S.settings}</Link></>}
        {onAbout && <><span aria-hidden>·</span><Link as="button" onClick={onAbout}>{S.about}</Link></>}
      </p>
    </footer>
  );
}
