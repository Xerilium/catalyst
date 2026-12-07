/**
 * The queue page: PRs as one ordered list, a detail for the chosen PR, and the footer lines.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { ACTION_WORD, words } from '@xerilium/catalyst-queue/strings';
import { ArrowClockwise16Regular, Badge, Button, ErrorBoundary, Link, ListRow, MessageBar, MessageBarActions, MessageBarBody, ThemeRegion, useTheme } from './genesis';
import type { LoadStatus, QueueHost } from './host';
import { S, ageText, hiddenText, limitText, stalledText, stepText, unreadText } from './strings';
import './page.css';

type Phase = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; list: QueueList };

const ref = (r: Pick<QueueRow, 'repo' | 'number'>) => `${r.repo}#${r.number}`;
/** Title words that keep a row's action, title, and reason under 20 words. */
const TITLE_WORDS = 7;

/**
 * The line shown until the first queue arrives, with the step the host reports.
 * @req FR:reactor/board-page/state.loading
 * @req FR:reactor/board-page/state.loading.step
 */
function LoadingNote({ status }: { status: LoadStatus }) {
  return (
    <>
      <p className="rx-note" role="status">{status.step ? stepText(status.step) : S.loading}</p>
      <OwnNote status={status} />
    </>
  );
}

/**
 * Says that only the owner's own repos are read, and how to add owners.
 * @req FR:reactor/board-page/state.loading.own
 */
function OwnNote({ status }: { status: LoadStatus }) {
  return status.ownOnly ? <p className="rx-note">{S.ownOnly}</p> : null;
}

/**
 * The host's error message with a retry button.
 * @req FR:reactor/board-page/state.error
 */
function ErrorNote({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rx-note" role="alert">
      <MessageBar intent="error">
        <MessageBarBody>{message}</MessageBarBody>
        <MessageBarActions><Button size="small" onClick={onRetry}>{S.retry}</Button></MessageBarActions>
      </MessageBar>
    </div>
  );
}

/**
 * The retry time above the queue the page still shows.
 * @req FR:reactor/board-page/state.limit
 */
function LimitBanner({ until }: { until: string }) {
  return <div className="rx-banner" role="status"><MessageBar intent="warning"><MessageBarBody>{limitText(until)}</MessageBarBody></MessageBar></div>;
}

/**
 * The count, how long ago the queue was read, and the refresh button.
 * @req FR:reactor/board-page/open.count
 * @req FR:reactor/board-page/state.age
 * @req FR:reactor/board-page/state.refresh
 * @req FR:reactor/board-page/look.controls
 */
function QueueHead({ count, ageMs, onRefresh }: { count: number; ageMs: number; onRefresh: () => void }) {
  return (
    <div className="rx-head">
      <h1>{S.title} <span className="rx-count">{count}</span></h1>
      <span className="rx-age">{S.updated} {ageText(ageMs)}</span>
      <Button className="rx-refresh" icon={<ArrowClockwise16Regular />} onClick={onRefresh}>{S.refresh}</Button>
    </div>
  );
}

/**
 * One row: rank, action, title, `repo#n` link, reason, and minutes.
 * @req FR:reactor/board-page/open.rows.fields
 * @req FR:reactor/board-page/open.rows.link
 * @req FR:reactor/board-page/open.rows.cap
 * @req FR:reactor/board-page/act.open
 */
function QueueRowItem({ row, rank, selected, host, onSelect }: { row: QueueRow; rank: number; selected: boolean; host: QueueHost; onSelect: () => void }) {
  return (
    <ListRow selected={selected} onSelect={onSelect}
      label={`${ACTION_WORD[row.action]} ${row.title}`}
      lead={<span className="rx-rank">{String(rank).padStart(2, '0')}</span>}
      title={<><span className="rx-action">{ACTION_WORD[row.action]}</span> <span className="rx-title">{words(row.title, TITLE_WORDS)}</span></>}
      why={<><Link href={row.url} onClick={(e) => { e.preventDefault(); host.open(row.url); }}>{ref(row)}</Link> · <span className="rx-why-text">{row.reason}</span></>}
      trail={<Badge appearance="outline" shape="rounded" className="rx-min">{row.minutes}<span aria-hidden="true">m</span><span className="rx-sr">{' '}{S.min}</span></Badge>} />
  );
}

/**
 * The pending live review line, each PR linked by number, then the stalled and not-shown counts.
 * @req FR:reactor/board-page/open.footer
 * @req FR:reactor/board-page/open.footer.live
 * @req FR:reactor/board-page/open.footer.stalled
 * @req FR:reactor/board-page/open.footer.hidden
 * @req FR:reactor/board-page/open.footer.unread
 */
function QueueFooter({ list, host }: { list: QueueList; host: QueueHost }) {
  return (
    <div className="rx-foot">
      <span>{S.pendingLive}{' '}
        {list.pendingLive.length
          ? list.pendingLive.map((u, i) => <span key={u}>{i > 0 && ', '}<Link href={u} onClick={(e) => { e.preventDefault(); host.open(u); }}>{u.split('/').pop()}</Link></span>)
          : S.none}
      </span>
      {list.stalled > 0 && <span>{stalledText(list.stalled)}</span>}
      {list.hidden > 0 && <span>{hiddenText(list.hidden)}</span>}
      {!!list.unread && <span>{unreadText(list.unread)}</span>}
    </div>
  );
}

/**
 * The line shown when the queue has no rows.
 * @req FR:reactor/board-page/open.empty
 */
const EmptyNote = () => <p className="rx-note">{S.empty}</p>;

/**
 * The chosen row: one primary button that opens the PR.
 */
function Detail({ row, host }: { row: QueueRow; host: QueueHost }) {
  return (
    <aside className="rx-pane" aria-label={S.details}>
      <div className="rx-tk">
        <div>
          <h2>{row.title}</h2>
          <div className="rx-sub"><Link href={row.url} onClick={(e) => { e.preventDefault(); host.open(row.url); }}>{ref(row)}</Link></div>
        </div>
        <Button appearance="primary" onClick={() => host.open(row.url)}>{ACTION_WORD[row.action]}</Button>
      </div>
    </aside>
  );
}

/**
 * The queue page. It takes a host, never a token, and offers no merge, approve, or close.
 * @req FR:reactor/board-page/open.@page
 * @req FR:reactor/github-connection/auth.token.private
 * @req FR:reactor/board-page/act.nomerge
 */
export function QueuePage(props: { host: QueueHost; now?: () => number }) {
  return (
    <Region>
      <ErrorBoundary><Board {...props} /></ErrorBoundary>
    </Region>
  );
}

/**
 * The Genesis theme region, set from the `ui.theme` setting.
 * @req FR:reactor/board-page/look.region
 * @req FR:reactor/board-page/look.region.theme
 */
function Region({ children }: { children: ReactNode }) {
  return <ThemeRegion themeId={useTheme()} className="rx-region">{children}</ThemeRegion>;
}

/**
 * The page behind the region and the crash boundary.
 * @req FR:reactor/board-page/state.crash
 */
function Board({ host, now = Date.now }: { host: QueueHost; now?: () => number }) {
  const [state, setState] = useState<Phase>({ phase: 'loading' });
  const [picked, setPicked] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const [status, setStatus] = useState<LoadStatus>({});

  const list = state.phase === 'ready' ? state.list : null;
  // The document title carries the same number as the page: @req FR:reactor/board-page/open.count.title
  const count = list ? list.rows.length : null;
  useEffect(() => { document.title = count === null ? 'Reactor' : `Reactor (${count})`; }, [count]);

  const load = useCallback(async () => {
    try { setState({ phase: 'ready', list: await host.queue() }); }
    catch (e) { setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) }); }
  }, [host]);

  // The host signals a change: @req FR:reactor/board-page/state.live
  useEffect(() => { void load(); return host.subscribe(() => void load()); }, [host, load]);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 10_000); return () => clearInterval(t); }, []);
  // The step, asked for once a second while the first queue loads: @req FR:reactor/board-page/state.loading.step.poll
  const loading = state.phase === 'loading';
  useEffect(() => {
    if (!host.status) return;
    let live = true;
    const poll = () => { host.status!().then((s) => { if (live) setStatus(s); }).catch(() => undefined); };
    poll();
    if (!loading) return () => { live = false; };
    const t = setInterval(poll, 1000);
    return () => { live = false; clearInterval(t); };
  }, [host, loading]);

  if (state.phase === 'loading') return <LoadingNote status={status} />;
  if (state.phase === 'error') return <><ErrorNote message={state.message} onRetry={() => void load()} /><OwnNote status={status} /></>;

  const all = state.list.rows;
  const rows = all;
  // The first row is chosen on load: @req FR:reactor/board-page/act.select
  const current = rows.find((r) => r.url === picked) ?? rows[0];

  return (
    <div className="rx-page">
      {state.list.limitedUntil && <LimitBanner until={state.list.limitedUntil} />}
      <section className="rx-list-col" aria-label={S.listLabel}>
        <QueueHead count={all.length} ageMs={now() - Date.parse(state.list.at)} onRefresh={() => void host.act({ type: 'refresh' })} />
        {rows.length === 0 ? <><EmptyNote /><OwnNote status={status} /></> : (
          <ol className="rx-rows" aria-label={S.listLabel}>
            {rows.map((r) => <QueueRowItem key={r.url} row={r} rank={all.indexOf(r) + 1} selected={r.url === current?.url} host={host} onSelect={() => setPicked(r.url)} />)}
          </ol>
        )}
        <QueueFooter list={state.list} host={host} />
      </section>
      {current && <Detail key={current.url} row={current} host={host} />}
    </div>
  );
}
