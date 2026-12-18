/**
 * What uses the machine: the cause line of the popover, and the top users of memory and of CPU in the details flyout of Monitoring. Read-only.
 */
import { useId, useState } from 'react';
import { ErrorCircle16Regular } from './genesis';
import { byReactor, causeBrief, consumerFigure, consumerName, consumerShare, memText, type Cause, type Consumer, type DriverView, type ReactorMemory, type Usage } from './capacity';
import { topRows } from './monitor';
import { S, t } from './strings';

/** The causes of the view, the most pressing first. */
export const causesOf = (view?: DriverView | null): Cause[] => (view?.causes?.length ? view.causes : view?.cause ? [view.cause] : []);

/**
 * The popover names each pressing metric and its top consumers in one line, with no list.
 * @req FR:reactor/sweep-driver/gauge.popover.usage
 */
export function CauseLines({ view }: { view?: DriverView | null }) {
  const causes = causesOf(view);
  if (!causes.length) return null;
  return <div className="rx-use-p">{causes.map((c) => <p key={c.kind} className="rx-use-l" data-level={c.level}>{causeBrief(c)}</p>)}</div>;
}

/**
 * The small trend line of the Reactor total: one point a minute, scaled to its own range. The words say the same, so it is hidden from assistive technology.
 * @req FR:reactor/sweep-driver/monitor.usage.trend
 */
export function Trend({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const lo = Math.min(...points);
  const span = Math.max(...points) - lo || 1;
  const d = points.map((p, i) => `${((i / (points.length - 1)) * 60).toFixed(1)},${(11 - ((p - lo) / span) * 10).toFixed(1)}`).join(' ');
  return <svg className="rx-utrend" viewBox="0 0 60 12" width="60" height="12" aria-hidden="true" data-testid="reactor-trend"><polyline points={d} fill="none" stroke="currentColor" strokeWidth="1" /></svg>;
}

/**
 * The parts of Reactor in plain words, then the numbers of the app host and each of its caches.
 * @req FR:reactor/sweep-driver/monitor.usage.reactor
 */
function Inside({ r, id }: { r: ReactorMemory; id: string }) {
  return (
    <div id={id} className="rx-urx" role="group" aria-label={S.useRxParts}>
      <ul className="rx-urx-l">{r.parts.map((p) => <li key={p.id}><span>{p.label}</span><span className="rx-urow-v">{memText(p.memMB)}</span></li>)}</ul>
      <p className="rx-use-c">{t('useRxHost', { heap: memText(r.host.heapMB), external: memText(r.host.externalMB), buffers: memText(r.host.arrayBuffersMB) })}</p>
      <ul className="rx-urx-c">{r.host.caches.map((c) => <li key={c.name} className="rx-use-c">{c.approxMB !== undefined ? t('useRxCacheSize', { name: c.name, n: c.entries, size: memText(c.approxMB) }) : t('useRxCache', { name: c.name, n: c.entries })}</li>)}</ul>
    </div>
  );
}

/** One ranked group: name and figure, a bar of its share of the machine, then its processes and who started it. The Reactor row has the accent, and in the memory list its trend and the toggle of its parts. */
function Row({ c, kind, reactor, mine, open, onToggle, panel }: { c: Consumer; kind: 'cpu' | 'mem'; reactor: boolean; /** What Reactor uses, on the Reactor row of the memory list. */ mine?: ReactorMemory; open?: boolean; onToggle?: () => void; panel?: string }) {
  const by = byReactor(c);
  const pct = consumerShare(c, kind);
  const name = consumerName(c);
  return (
    <li className="rx-urow" data-reactor={reactor || undefined}>
      <span className="rx-urow-h">
        {mine && onToggle
          ? <button type="button" className="rx-urow-n rx-urow-t" aria-expanded={!!open} aria-controls={panel} title={open ? S.useRxHide : S.useRxShow} onClick={onToggle}>{name}</button>
          : <span className="rx-urow-n" title={name}>{name}</span>}
        {mine && <Trend points={mine.trend} />}
        <span className="rx-urow-v">{consumerFigure(c, kind)}</span>
      </span>
      {/* The text says the same, so the bar is hidden from assistive technology. @req FR:reactor/sweep-driver/usage.a11y */}
      <span className="rx-ubar" aria-hidden="true"><span className="rx-ubar-f" style={{ width: `${pct}%` }} /></span>
      <span className="rx-urow-c">{t(c.procs === 1 ? 'useProcOne' : 'useProcs', { n: c.procs, pct: Math.round(pct) })}{by && !reactor && <> · <span className="rx-ubadge">{by}</span></>}</span>
    </li>
  );
}

/**
 * One top list of the details flyout: a heading, then the top 10, or the first 8, a `⋯` row, and the Reactor row, each row the same height.
 * @req FR:reactor/sweep-driver/monitor.usage
 * @req FR:reactor/sweep-driver/monitor.usage.top
 * @req FR:reactor/sweep-driver/monitor.usage.case
 * @req FR:reactor/sweep-driver/usage.block
 * @req FR:reactor/sweep-driver/usage.block.fail
 * @req FR:reactor/sweep-driver/usage.block.windows
 * @req FR:reactor/sweep-driver/usage.readonly
 * @req FR:reactor/sweep-driver/usage.a11y
 * @req FR:reactor/sweep-driver/monitor.usage.reactor
 * @req FR:reactor/sweep-driver/monitor.usage.trend
 */
export function TopList({ kind, view, usage }: { kind: 'cpu' | 'mem'; view?: DriverView | null; /** The usage read on request; the cause's usage stands in until it comes. */ usage: Usage | null }) {
  const id = useId();
  const panel = useId();
  const [open, setOpen] = useState(false);
  const u = usage ?? causesOf(view).find((c) => c.usage)?.usage ?? null;
  const rows = u?.ok ? topRows(u[kind], kind) : [];
  return (
    <section className="rx-usew" aria-labelledby={id}>
      <h3 id={id} className="rx-useh">{kind === 'cpu' ? S.useTopCpu : S.useTopMem}</h3>
      <div className="rx-use">
        {!u && <p className="rx-use-c" role="status">{S.useLoading}</p>}
        {u && !u.ok && <p className="rx-use-x"><ErrorCircle16Regular aria-hidden />{t('useUnreadable')}</p>}
        {u?.ok && kind === 'cpu' && u.memOnly && <p className="rx-use-c">{t('useWindows')}</p>}
        {rows.length > 0 && (
          <ol className="rx-ulist">
            {rows.map((r) => (r.kind === 'more'
              ? <li key="more" className="rx-urow rx-umore" aria-label={S.useMoreRow}><span aria-hidden>⋯</span></li>
              : <Row key={r.c.label.toLowerCase()} c={r.c} kind={kind} reactor={r.reactor} {...(kind === 'mem' && r.c.label.toLowerCase() === 'reactor' && u?.reactor ? { mine: u.reactor, open, onToggle: () => setOpen((o) => !o), panel } : {})} />))}
          </ol>
        )}
        {/* The parts show under the list, so each row keeps its height. @req FR:reactor/sweep-driver/monitor.usage.reactor */}
        {kind === 'mem' && open && u?.reactor && <Inside r={u.reactor} id={panel} />}
        {/* @req FR:reactor/sweep-driver/monitor.usage.trend */}
        {kind === 'mem' && u?.reactor?.growth && <p className="rx-use-l" data-level="near" role="status">{u.reactor.growth}</p>}
      </div>
    </section>
  );
}
