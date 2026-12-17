/**
 * What's using it: the top consumers of the metric that is near or over its limit, and the dev servers and Claude Code sessions,
 * by Reactor and other. Read-only.
 */
import { useId } from 'react';
import { ErrorCircle16Regular } from './genesis';
import { byReactor, causeLine, consumerFigure, consumerShare, type Cause, type Consumer } from './capacity';
import { t } from './strings';

const share = (n: number) => Math.round(n);

/** One ranked group: name and figure, a bar of its share of the machine, then its processes and who started it. */
function Row({ c, kind }: { c: Consumer; kind: 'cpu' | 'mem' }) {
  const by = byReactor(c);
  const pct = consumerShare(c, kind);
  return (
    <li className="rx-urow">
      <span className="rx-urow-h"><span className="rx-urow-n" title={c.stem ? `${c.label} (${c.stem})` : c.label}>{c.stem ? `${c.label} (${c.stem})` : c.label}</span><span className="rx-urow-v">{consumerFigure(c, kind)}</span></span>
      {/* The text says the same, so the bar is hidden from assistive technology. @req FR:reactor/sweep-driver/usage.a11y */}
      <span className="rx-ubar" aria-hidden="true"><span className="rx-ubar-f" style={{ width: `${pct}%` }} /></span>
      <span className="rx-urow-c">{t(c.procs === 1 ? 'useProcOne' : 'useProcs', { n: c.procs, pct: share(pct) })}{by && <> · <span className="rx-ubadge">{by}</span></>}</span>
    </li>
  );
}

/**
 * The block, shown only while the host names a cause.
 * @req FR:reactor/sweep-driver/usage.block
 * @req FR:reactor/sweep-driver/usage.block.count
 * @req FR:reactor/sweep-driver/usage.block.hide
 * @req FR:reactor/sweep-driver/usage.block.fail
 * @req FR:reactor/sweep-driver/usage.block.windows
 * @req FR:reactor/sweep-driver/usage.readonly
 * @req FR:reactor/sweep-driver/usage.a11y
 */
export function UsageBlock({ cause, className }: { cause?: Cause; className?: string }) {
  const id = useId();
  if (!cause) return null;
  const u = cause.usage;
  const pct = cause.kind === 'cpu' || cause.kind === 'mem' ? cause.kind : undefined;
  const head = pct === 'mem' ? t('useHeadMem') : pct === 'cpu' ? t('useHeadCpu') : t(cause.kind === 'sessions' ? 'useHeadSessions' : 'useHeadServers');
  const list = u?.ok && pct ? u[pct] : [];
  return (
    <section className={`rx-use${className ? ` ${className}` : ''}`} aria-labelledby={id}>
      <h4 id={id} className="rx-use-h">{head}</h4>
      <p className="rx-use-l" data-level={cause.level}>{causeLine(cause)}</p>
      {u && !u.ok && <p className="rx-use-x"><ErrorCircle16Regular aria-hidden />{t('useUnreadable')}</p>}
      {u?.ok && pct === 'cpu' && u.memOnly && <p className="rx-use-c">{t('useWindows')}</p>}
      {list.length > 0 && <ol className="rx-ulist">{list.map((c) => <Row key={c.label} c={c} kind={pct!} />)}</ol>}
      {u?.ok && <p className="rx-use-c">{t('useCounts', { sr: u.servers.reactor, so: u.servers.other, cr: u.sessions.reactor, co: u.sessions.other })}</p>}
    </section>
  );
}
