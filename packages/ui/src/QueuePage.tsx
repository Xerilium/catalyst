/**
 * The board page: PRs in attention groups with filters, row details, and one action per row.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ActionKind, PageState, QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { ArrowClockwise16Regular, Button, ErrorBoundary, Link, MessageBar, MessageBarActions, MessageBarBody, ThemeRegion, useTheme } from './genesis';
import type { LoadStatus, QueueHost } from './host';
import { groupRows, isOpen, rowKey, visible, type Sel } from './board';
import { FilterBar } from './filters';
import { BoardRow, GroupSection, linkOpen, type Open } from './rows';
import { usePane } from './paneDock';
import { S, ageText, hiddenText, limitText, snoozedText, stalledText, stepText, t, unreadText } from './strings';
// The styles read Genesis `--gen-` values only.
// @req FR:reactor/board-page/look.values.none
// @req FR:reactor/board-page/look.values.known
import './page.css';

type Phase = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; list: QueueList };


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
 * Says that only the owner's own repos are read, and how to add owners, in the loading, error, and empty states.
 * @req FR:reactor/board-page/state.loading.own
 * @req FR:reactor/board-page/state.loading.own.how
 * @req FR:reactor/board-page/state.loading.own.states
 */
function OwnNote({ status }: { status: LoadStatus }) {
  return status.ownOnly ? <p className="rx-note">{S.ownOnly}</p> : null;
}

/**
 * The host's error message with a retry button.
 * @req FR:reactor/board-page/state.error
 * @req FR:reactor/board-page/state.error.retry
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
 * @req FR:reactor/board-page/state.limit.text
 * @req FR:reactor/board-page/state.limit.queue
 */
function LimitBanner({ until }: { until: string }) {
  return <div className="rx-banner" role="status"><MessageBar intent="warning"><MessageBarBody>{limitText(until)}</MessageBarBody></MessageBar></div>;
}

/**
 * The pending live review line, each PR linked by number, then the stalled and not-shown counts.
 * @req FR:reactor/board-page/open.footer
 * @req FR:reactor/board-page/open.footer.live
 * @req FR:reactor/board-page/open.footer.stalled
 * @req FR:reactor/board-page/open.footer.hidden
 * @req FR:reactor/board-page/open.footer.unread
 * @req FR:reactor/app/pane.load.footer
 */
function QueueFooter({ list, open }: { list: QueueList; open: Open }) {
  return (
    <div className="rx-foot">
      <span>{S.pendingLive}{' '}
        {list.pendingLive.length
          ? list.pendingLive.map((u, i) => <span key={u}>{i > 0 && ', '}<Link href={u} {...linkOpen(u, open)}>{u.split('/').pop()}</Link></span>)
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
 * The title with the count, the subtitle, and the Refresh and Run buttons.
 * @req FR:reactor/board-page/open.count
 * @req FR:reactor/board-page/open.groups.snoozed
 * @req FR:reactor/board-page/state.age
 * @req FR:reactor/board-page/state.age.place
 * @req FR:reactor/board-page/open.shown
 * @req FR:reactor/board-page/state.refresh
 * @req FR:reactor/board-page/act.run
 * @req FR:reactor/board-page/look.controls
 */
function BoardHead({ list, shown, ageMs, onRefresh, onRun }: { list: QueueList; shown: number; ageMs: number; onRefresh: () => void; onRun: () => void }) {
  const at = new Date(list.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const sub = [t('shown', { n: shown, all: list.rows.length }), list.snoozed ? snoozedText(list.snoozed) : ''].filter(Boolean).join(' · ');
  return (
    <header className="rx-head">
      <div>
        <h1>{S.title} <span className="rx-count">({list.rows.length})</span></h1>
        <p className="rx-sub">{sub}</p>
      </div>
      <div className="rx-end">
      <p className="rx-asof">{t('asOf', { time: at, age: ageText(ageMs) })}</p>
      <div className="rx-actions">
        <Button icon={<ArrowClockwise16Regular />} onClick={onRefresh}>{S.refresh}</Button>
        <Button title={S.runTip} onClick={onRun}>{S.run}</Button>
      </div>
      </div>
    </header>
  );
}

const EMPTY: Required<PageState> = { open: {}, details: {}, repos: [], milestones: [], pane: {} };
interface Saved { actions: Record<string, ActionKind>; comments: Record<string, string>; errors: Record<string, string> }

/**
 * The approve and autopilot actions that wait for the owner's go, then a button that runs them.
 * @req FR:reactor/board-page/act.run.confirm
 */
function RunGate({ keys, onGo }: { keys: string[]; onGo: () => void }) {
  return (
    <div className="rx-banner" role="status">
      <MessageBar intent="warning">
        <MessageBarBody>{t('runConfirm', { keys: keys.join(', ') })}</MessageBarBody>
        <MessageBarActions><Button size="small" onClick={onGo}>{S.runGo}</Button></MessageBarActions>
      </MessageBar>
    </div>
  );
}

/**
 * The page behind the region and the crash boundary.
 * @req FR:reactor/board-page/state.crash
 * @req FR:reactor/board-page/keep.save
 * @req FR:reactor/board-page/keep.restore
 */
function Board({ host, now = Date.now }: { host: QueueHost; now?: () => number }) {
  const [state, setState] = useState<Phase>({ phase: 'loading' });
  const [, setTick] = useState(0);
  const [status, setStatus] = useState<LoadStatus>({});
  const [ps, setPs] = useState(EMPTY);
  const psRef = useRef(ps);
  const [psReady, setPsReady] = useState(!host.state);
  const [search, setSearch] = useState('');
  const [saved, setSaved] = useState<Saved>({ actions: {}, comments: {}, errors: {} });
  // The keys that wait for the owner's go before a run: @req FR:reactor/board-page/act.run.confirm
  const [gate, setGate] = useState<string[] | null>(null);
  const [runNote, setRunNote] = useState('');
  // Drafts live here, not in the row, so a refresh never closes a box: @req FR:reactor/board-page/act.comment.keep
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const list = state.phase === 'ready' ? state.list : null;
  // The document title carries the same number as the page: @req FR:reactor/board-page/open.count.title
  const count = list ? list.rows.length : null;
  useEffect(() => { document.title = count === null ? 'Reactor' : `Reactor (${count})`; }, [count]);

  const load = useCallback(async () => {
    try { setState({ phase: 'ready', list: await host.queue() }); }
    catch (e) { setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) }); return; }
    host.actions?.().then((a) => setSaved({ actions: Object.fromEntries(a.actions.map((x) => [x.key, x.kind])), comments: Object.fromEntries(a.comments.map((x) => [x.key, x.text])), errors: Object.fromEntries(a.actions.flatMap((x) => (x.error ? [[x.key, x.error]] : []))) })).catch(() => undefined);
  }, [host]);

  /** Runs every saved action; a 409 with keys opens the gate. @req FR:reactor/board-page/act.run.confirm */
  const run = async (confirm?: string[]) => {
    setRunNote('');
    try { await host.act(confirm ? { type: 'run', confirm } : { type: 'run' }); setGate(null); }
    catch (e) {
      const pending = (e as { pending?: unknown }).pending;
      if (Array.isArray(pending) && pending.length) setGate(pending.map(String)); else setRunNote(e instanceof Error ? e.message : String(e));
    }
    void load();
  };

  // The saved page state is read once: @req FR:reactor/board-page/keep.restore
  useEffect(() => {
    if (!host.state) return;
    let live = true;
    host.state().then((s) => { if (live) { psRef.current = { ...EMPTY, ...s }; setPs(psRef.current); } }).catch(() => undefined).finally(() => { if (live) setPsReady(true); });
    return () => { live = false; };
  }, [host]);

  // The host signals a change: @req FR:reactor/board-page/state.live
  useEffect(() => { void load(); return host.subscribe(() => void load()); }, [host, load]);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 10_000); return () => clearInterval(t); }, []);
  // The step, asked for once a second while the first queue loads: @req FR:reactor/board-page/state.loading.step.poll
  const loading = state.phase === 'loading' || !psReady;
  useEffect(() => {
    if (!host.status) return;
    let live = true;
    const poll = () => { host.status!().then((s) => { if (live) setStatus(s); }).catch(() => undefined); };
    poll();
    if (!loading) return () => { live = false; };
    const t = setInterval(poll, 1000);
    return () => { live = false; clearInterval(t); };
  }, [host, loading]);

  /** Saves what the owner changed. @req FR:reactor/board-page/keep.save */
  const patch = useCallback((p: Partial<Required<PageState>>) => {
    psRef.current = { ...psRef.current, ...p };
    setPs(psRef.current);
    host.state?.(psRef.current).catch(() => undefined);
  }, [host]);
  const savePane = useCallback((pane: Required<PageState>['pane']) => patch({ pane }), [patch]);
  const rowsNow = list ? list.rows : [];
  const nextRow = groupRows(visible(rowsNow, { repos: ps.repos, milestones: ps.milestones, search }))[0]?.rows[0];
  const pane = usePane({ host, saved: ps.pane, save: savePane, ready: !loading, rows: rowsNow, next: nextRow });
  const open = pane.openUrl;

  if (state.phase === 'error') return <><ErrorNote message={state.message} onRetry={() => void load()} /><OwnNote status={status} /></>;
  if (state.phase === 'loading' || !psReady) return <LoadingNote status={status} />;

  const setDraft = (key: string, text: string | undefined) => setDrafts((d) => { const { [key]: _gone, ...rest } = d; return text === undefined ? rest : { ...rest, [key]: text }; });
  const setComment = (key: string, text: string | null) => {
    setSaved((s) => { const { [key]: _gone, ...rest } = s.comments; return { ...s, comments: text ? { ...rest, [key]: text } : rest }; });
    setDraft(key, undefined);
    host.setComment?.(key, text).catch(() => undefined);
  };
  const setAction = (key: string, kind: ActionKind | null) => {
    setSaved((s) => { const { [key]: _gone, ...rest } = s.actions; const { [key]: _err, ...errs } = s.errors; return { ...s, actions: kind ? { ...rest, [key]: kind } : rest, errors: errs }; });
    host.setAction?.(key, kind ? { kind } : null).catch(() => undefined);
  };
  /**
   * One choice at a time: an action, a comment, or neither.
   * @req FR:reactor/board-page/act.select
   * @req FR:reactor/board-page/act.comment
   */
  const pick = (row: QueueRow, v: ActionKind | 'comment' | '') => {
    const key = rowKey(row);
    if (saved.actions[key]) setAction(key, null);
    if (v === 'comment') { setDraft(key, saved.comments[key] ?? ''); return; }
    if (saved.comments[key] !== undefined) setComment(key, null); else setDraft(key, undefined);
    if (v) setAction(key, v);
  };

  const all = state.list.rows;
  const sel: Sel = { repos: ps.repos, milestones: ps.milestones, search };
  const shown = visible(all, sel);
  const expanded = ps.milestones.length > 0;
  const focus = host.focusRepos?.() ?? [];
  const lower = focus.map((f) => f.toLowerCase());
  const isFocus = (repo: string) => lower.includes(repo.toLowerCase()) || lower.includes((repo.split('/')[1] ?? '').toLowerCase());
  const failed = Object.keys(saved.errors).length;

  return pane.wrap(
    <div className="rx-page">
      {state.list.limitedUntil && <LimitBanner until={state.list.limitedUntil} />}
      <BoardHead list={state.list} shown={shown.length} ageMs={now() - Date.parse(state.list.at)} onRefresh={() => void host.act({ type: 'refresh' })} onRun={() => void run()} />
      {gate && <RunGate keys={gate} onGo={() => void run(gate)} />}
      {runNote && <div className="rx-note" role="alert">{runNote}</div>}
      {!gate && !runNote && failed > 0 && <div className="rx-banner" role="status"><MessageBar intent="warning"><MessageBarBody>{t('runFailed', { n: failed })}</MessageBarBody></MessageBar></div>}
      {all.length === 0 ? <><EmptyNote /><OwnNote status={status} /></> : (
        <>
          <FilterBar rows={all} sel={sel} projects={state.list.projects} onSearch={setSearch} onRepos={(repos) => patch({ repos })} onMilestones={(milestones) => patch({ milestones })} />
          <div className="rx-groups">
            {shown.length === 0 && <p className="rx-note">{S.noMatch}</p>}
            {groupRows(shown).map((g) => (
              <GroupSection key={g.id} id={g.id} count={g.rows.length} isOpen={isOpen(ps.open, g.id, expanded)}
                onToggle={() => patch({ open: { ...ps.open, [g.id]: !isOpen(ps.open, g.id, expanded) } })}>
                {g.rows.map((r) => {
                  const key = rowKey(r);
                  return (
                    <BoardRow key={key} row={r} group={g.id} now={now()} open={open} active={pane.active === key} expanded={!!ps.details[key]}
                      onToggle={() => patch({ details: { ...ps.details, [key]: !ps.details[key] } })}
                      error={saved.errors[key]}
                      select={host.setAction ? { kind: saved.actions[key], focus: isFocus(r.repo), onPick: (v) => pick(r, v) } : undefined}
                      comment={host.setComment ? { draft: drafts[key], saved: saved.comments[key], onDraft: (text) => setDraft(key, text), onSave: (text) => setComment(key, text.trim() || null), onClear: () => setComment(key, null) } : undefined} />
                  );
                })}
              </GroupSection>
            ))}
          </div>
        </>
      )}
      <QueueFooter list={state.list} open={open} />
    </div>
  );
}
