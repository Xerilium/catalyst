/**
 * What uses the machine: the cause line of the popover, and the top users of memory and of CPU in the details flyout of Monitoring. Read-only.
 */
import { useId } from 'react';
import { ErrorCircle16Regular } from './genesis';
import { byReactor, causeBrief, consumerFigure, consumerName, consumerShare, memText, type Cause, type Consumer, type DriverView, type ReactorMemory, type Usage } from './capacity';
import { topRows, topRowsHost, topRowsSystem } from './monitor';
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

/** The CPU of a part: one decimal, since a part often uses under 1%. */
const partCpu = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)}%`;
/** True when the host gives the CPU of each part of Reactor. */
const hasPartCpu = (r: ReactorMemory | undefined): boolean => !!r?.parts.some((p) => p.cpu !== undefined);

type Seg = { id: string; label: string; v: number; text: string };
const MB = 1024 * 1024;

/** The parts of Reactor as processes, and what sits inside the app host, from the segments or from the older fields. */
function partsOf(r: ReactorMemory, kind: 'cpu' | 'mem'): { procs: Seg[]; kids: Seg[] } {
  if (kind === 'cpu') return { procs: r.parts.filter((p) => p.cpu !== undefined).map((p) => ({ id: p.id, label: p.label, v: p.cpu ?? 0, text: partCpu(p.cpu ?? 0) })), kids: [] };
  const mb = (n: number): Seg['text'] => memText(n);
  if (r.segments?.length) {
    const seg = (s: NonNullable<ReactorMemory['segments']>[number]): Seg => ({ id: s.id, label: s.label, v: s.bytes / MB, text: mb(s.bytes / MB) });
    return { procs: r.segments.filter((s) => s.group === 'process').map(seg), kids: r.segments.filter((s) => s.group !== 'process').map(seg) };
  }
  const h = r.host;
  return {
    procs: r.parts.map((p) => ({ id: p.id, label: p.label, v: p.memMB, text: mb(p.memMB) })),
    kids: [
      { id: 'heap', label: S.useRxHeap, v: h.heapMB, text: mb(h.heapMB) },
      { id: 'external', label: S.useRxExternal, v: h.externalMB, text: mb(h.externalMB) },
      { id: 'arrayBuffers', label: S.useRxBuffers, v: h.arrayBuffersMB, text: mb(h.arrayBuffersMB) },
      ...h.caches.map((c) => ({ id: c.name, label: c.name, v: c.approxMB ?? 0, text: c.approxMB !== undefined ? mb(c.approxMB) : t('useRxEntries', { n: c.entries }) })),
    ],
  };
}

/**
 * What Reactor uses: its own header, a flat segmented gauge with one color for each part, and each part on its own line with a matching dot and its size. The app host nests its heap and caches.
 * @req FR:reactor/sweep-driver/monitor.usage.reactor
 * @req FR:reactor/sweep-driver/monitor.usage.reactor.cpu
 * @req FR:reactor/sweep-driver/monitor.usage.segments
 */
function Inside({ r, kind }: { r: ReactorMemory; kind: 'cpu' | 'mem' }) {
  const { procs, kids } = partsOf(r, kind);
  const total = kind === 'mem' ? memText(r.totalMB) : partCpu(procs.reduce((n, p) => n + p.v, 0));
  return (
    <div className="rx-rx" role="group" aria-label={S.useRxParts}>
      <div className="rx-rxh"><h4 className="rx-rxt">{S.useRxTitle}</h4><span className="rx-rxtv">{total}</span></div>
      {/* The lines say the same, so the gauge is hidden from assistive technology. @req FR:reactor/sweep-driver/usage.a11y */}
      <div className="rx-rxbar" aria-hidden="true">{procs.map((p, i) => <span key={p.id} className="rx-rxs" data-i={Math.min(i, 8)} style={{ flexGrow: Math.max(p.v, 0.001) }} />)}</div>
      <ul className="rx-rxl">
        {procs.map((p, i) => (
          <li key={p.id}>
            <span className="rx-rxd" data-i={Math.min(i, 8)} aria-hidden="true" />
            <span className="rx-rxn">{p.label}</span>
            <span className="rx-rxv">{p.text}</span>
            {p.id === 'host' && kids.length > 0 && <ul className="rx-rxk">{kids.map((k) => <li key={k.id}><span className="rx-rxn">{k.label}</span><span className="rx-rxv">{k.text}</span></li>)}</ul>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One ranked group: name and figure, a bar of its share of the machine, then its processes and who started it. The Reactor row has the accent, and in the memory list its trend. */
function Row({ c, kind, reactor, mine, empty }: { /** No figure: the row shows a dash. */ empty?: boolean; c: Consumer; kind: 'cpu' | 'mem'; reactor: boolean; /** What Reactor uses, on the Reactor row of the memory list. */ mine?: ReactorMemory }) {
  const by = byReactor(c);
  const pct = consumerShare(c, kind);
  const name = consumerName(c);
  return (
    <li className="rx-urow" data-reactor={reactor || undefined}>
      <span className="rx-urow-h">
        <span className="rx-urow-n" title={name}>{name}</span>
        {mine && <Trend points={mine.trend} />}
        <span className="rx-urow-v">{empty ? '\uFE58' : consumerFigure(c, kind)}</span>
      </span>
      {/* The text says the same, so the bar is hidden from assistive technology. @req FR:reactor/sweep-driver/usage.a11y */}
      <span className="rx-ubar" aria-hidden="true"><span className="rx-ubar-f" style={{ width: `${pct}%` }} /></span>
      <span className="rx-urow-c">{empty ? '' : t(c.procs === 1 ? 'useProcOne' : 'useProcs', { n: c.procs, pct: Math.round(pct) })}{by && !reactor && <> · <span className="rx-ubadge">{by}</span></>}</span>
    </li>
  );
}

/**
 * One top list of the details flyout: a heading, then the top 5, or the first 3, a `⋯` row, and the Reactor row, each row the same height, then what Reactor uses.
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
 * @req FR:reactor/sweep-driver/monitor.usage.reactor.cpu
 */
export function TopList({ kind, view, usage, system }: { /** The System tab: seven rows, with Reactor in them. */ system?: boolean; kind: 'cpu' | 'mem'; view?: DriverView | null; /** The usage read on request; the cause's usage stands in until it comes. */ usage: Usage | null }) {
  const id = useId();
  const u = usage ?? causesOf(view).find((c) => c.usage)?.usage ?? null;
  const others = kind === 'mem' ? u?.memOthers : u?.cpuOthers;
  const rows = u?.ok ? (system ? topRowsSystem(u[kind], kind, others ?? 0) : others !== undefined ? topRowsHost(u[kind], kind, others) : topRows(u[kind], kind)) : [];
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
              ? <li key="more" className="rx-urow rx-umore" aria-label={r.n ? t('useMoreN', { n: r.n }) : S.useMoreRow}>{r.n ? <span aria-hidden>{t('useMoreN', { n: r.n })}</span> : <span aria-hidden>⋯</span>}</li>
              : <Row key={r.c.label.toLowerCase()} c={r.c} kind={kind} reactor={r.reactor} empty={r.empty} {...(kind === 'mem' && r.c.label.toLowerCase() === 'reactor' && u?.reactor ? { mine: u.reactor } : {})} />))}
          </ol>
        )}
        {/* The parts show under the list, so each row keeps its height; CPU shows them only when the host reads the CPU of each part. @req FR:reactor/sweep-driver/monitor.usage.reactor */}
        {u?.ok && u.reactor && (kind === 'mem' || hasPartCpu(u.reactor)) && <Inside r={u.reactor} kind={kind} />}
        {/* @req FR:reactor/sweep-driver/monitor.usage.trend */}
        {kind === 'mem' && u?.reactor?.growth && <p className="rx-use-l" data-level="near" role="status">{u.reactor.growth}</p>}
      </div>
    </section>
  );
}
