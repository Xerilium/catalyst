/**
 * What uses the machine: the cause line of the popover, and the top users of memory and of CPU in the details flyout of Monitoring. Read-only.
 */
import { useId } from 'react';
import { ErrorCircle16Regular } from './genesis';
import { byReactor, causeBrief, consumerFigure, consumerName, consumerShare, type Cause, type Consumer, type DriverView, type Usage } from './capacity';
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

/** One ranked group: name and figure, a bar of its share of the machine, then its processes and who started it. The Reactor row has the accent. */
function Row({ c, kind, reactor }: { c: Consumer; kind: 'cpu' | 'mem'; reactor: boolean }) {
  const by = byReactor(c);
  const pct = consumerShare(c, kind);
  const name = consumerName(c);
  return (
    <li className="rx-urow" data-reactor={reactor || undefined}>
      <span className="rx-urow-h"><span className="rx-urow-n" title={name}>{name}</span><span className="rx-urow-v">{consumerFigure(c, kind)}</span></span>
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
 */
export function TopList({ kind, view, usage }: { kind: 'cpu' | 'mem'; view?: DriverView | null; /** The usage read on request; the cause's usage stands in until it comes. */ usage: Usage | null }) {
  const id = useId();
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
              : <Row key={r.c.label.toLowerCase()} c={r.c} kind={kind} reactor={r.reactor} />))}
          </ol>
        )}
      </div>
    </section>
  );
}
