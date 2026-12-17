/**
 * What's using it: each metric near or over its limit, the top consumers of CPU or memory, and the dev servers and Claude Code sessions,
 * by Reactor and other. Read-only.
 */
import { useId } from 'react';
import { ErrorCircle16Regular } from './genesis';
import { byReactor, causeLine, consumerFigure, consumerShare, type Consumer, type DriverView } from './capacity';
import { t } from './strings';

/** One ranked group: name and figure, a bar of its share of the machine, then its processes and who started it. */
function Row({ c, kind }: { c: Consumer; kind: 'cpu' | 'mem' }) {
  const by = byReactor(c);
  const pct = consumerShare(c, kind);
  const name = c.stem ? `${c.label} (${c.stem})` : c.label;
  return (
    <li className="rx-urow">
      <span className="rx-urow-h"><span className="rx-urow-n" title={name}>{name}</span><span className="rx-urow-v">{consumerFigure(c, kind)}</span></span>
      {/* The text says the same, so the bar is hidden from assistive technology. @req FR:reactor/sweep-driver/usage.a11y */}
      <span className="rx-ubar" aria-hidden="true"><span className="rx-ubar-f" style={{ width: `${pct}%` }} /></span>
      <span className="rx-urow-c">{t(c.procs === 1 ? 'useProcOne' : 'useProcs', { n: c.procs, pct: Math.round(pct) })}{by && <> · <span className="rx-ubadge">{by}</span></>}</span>
    </li>
  );
}

/**
 * The block, shown only while the host names a cause. CPU or memory ranks the list even when a session or server count binds,
 * because those are what the owner can close.
 * @req FR:reactor/sweep-driver/usage.block
 * @req FR:reactor/sweep-driver/usage.block.count
 * @req FR:reactor/sweep-driver/usage.block.hide
 * @req FR:reactor/sweep-driver/usage.block.fail
 * @req FR:reactor/sweep-driver/usage.block.windows
 * @req FR:reactor/sweep-driver/usage.readonly
 * @req FR:reactor/sweep-driver/usage.a11y
 */
export function UsageBlock({ view, className }: { view?: DriverView | null; className?: string }) {
  const id = useId();
  const causes = view?.causes?.length ? view.causes : view?.cause ? [view.cause] : [];
  if (!causes.length) return null;
  const res = causes.find((c) => c.kind === 'cpu' || c.kind === 'mem');
  const kind = res?.kind as 'cpu' | 'mem' | undefined;
  const u = (res ?? causes[0]!).usage;
  const head = kind === 'mem' ? t('useHeadMem') : kind === 'cpu' ? t('useHeadCpu') : t(causes[0]!.kind === 'sessions' ? 'useHeadSessions' : 'useHeadServers');
  const list = u?.ok && kind ? u[kind] : [];
  return (
    <section className={`rx-use${className ? ` ${className}` : ''}`} aria-labelledby={id}>
      <h4 id={id} className="rx-use-h">{head}</h4>
      {causes.map((c) => <p key={c.kind} className="rx-use-l" data-level={c.level}>{causeLine(c)}</p>)}
      {u && !u.ok && <p className="rx-use-x"><ErrorCircle16Regular aria-hidden />{t('useUnreadable')}</p>}
      {u?.ok && kind === 'cpu' && u.memOnly && <p className="rx-use-c">{t('useWindows')}</p>}
      {list.length > 0 && <ol className="rx-ulist">{list.map((c) => <Row key={c.label} c={c} kind={kind!} />)}</ol>}
      {u?.ok && <p className="rx-use-c">{t('useCounts', { sr: u.servers.reactor, so: u.servers.other, cr: u.sessions.reactor, co: u.sessions.other })}</p>}
    </section>
  );
}
