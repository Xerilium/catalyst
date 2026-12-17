/**
 * What uses the machine: the cause line of the popover and of Monitoring, and the top users of memory or CPU in the machine flyout. Read-only.
 */
import { useId, useState } from 'react';
import { ErrorCircle16Regular, ToggleButton } from './genesis';
import { byReactor, causeBrief, causeLine, consumerFigure, consumerName, consumerShare, type Cause, type Consumer, type DriverView, type Usage } from './capacity';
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

/** One ranked group: name and figure, a bar of its share of the machine, then its processes and who started it. */
function Row({ c, kind }: { c: Consumer; kind: 'cpu' | 'mem' }) {
  const by = byReactor(c);
  const pct = consumerShare(c, kind);
  const name = consumerName(c);
  return (
    <li className="rx-urow">
      <span className="rx-urow-h"><span className="rx-urow-n" title={name}>{name}</span><span className="rx-urow-v">{consumerFigure(c, kind)}</span></span>
      {/* The text says the same, so the bar is hidden from assistive technology. @req FR:reactor/sweep-driver/usage.a11y */}
      <span className="rx-ubar" aria-hidden="true"><span className="rx-ubar-f" style={{ width: `${pct}%` }} /></span>
      <span className="rx-urow-c">{t(c.procs === 1 ? 'useProcOne' : 'useProcs', { n: c.procs, pct: Math.round(pct) })}{by && <> · <span className="rx-ubadge">{by}</span></>}</span>
    </li>
  );
}

/** The kind the owner chose, kept across reloads. */
const KEY = 'rx.mon.usage';
type Kind = 'mem' | 'cpu';
function readKind(): Kind {
  try { return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as { kind?: string }).kind === 'cpu' ? 'cpu' : 'mem'; } catch { return 'mem'; }
}
function saveKind(kind: Kind) { try { localStorage.setItem(KEY, JSON.stringify({ kind })); } catch { /* no storage */ } }

/**
 * The cause line of each metric near or over its limit, under the meters of Monitoring.
 * @req FR:reactor/sweep-driver/monitor.usage.open
 * @req FR:reactor/sweep-driver/usage.block
 */
export function CauseList({ view }: { view?: DriverView | null }) {
  const causes = causesOf(view);
  if (!causes.length) return null;
  return <div className="rx-use-u">{causes.map((c) => <p key={c.kind} className="rx-use-l" data-level={c.level}>{causeLine(c)}</p>)}</div>;
}

/**
 * The top users in the machine flyout of Monitoring: a label that names the kind, the Memory or CPU toggle on the same row, and the ranked list.
 * @req FR:reactor/sweep-driver/monitor.usage
 * @req FR:reactor/sweep-driver/monitor.usage.kind
 * @req FR:reactor/sweep-driver/usage.block
 * @req FR:reactor/sweep-driver/usage.block.fail
 * @req FR:reactor/sweep-driver/usage.block.windows
 * @req FR:reactor/sweep-driver/usage.readonly
 * @req FR:reactor/sweep-driver/usage.a11y
 */
export function UsageBlock({ view, usage }: { view?: DriverView | null; /** The usage read on request; the cause's usage stands in until it comes. */ usage: Usage | null }) {
  const id = useId();
  const [kind, setKind] = useState<Kind>(readKind);
  const set = (k: Kind) => { setKind(k); saveKind(k); };
  const label = kind === 'cpu' ? S.useTopCpu : S.useTopMem;
  const u = usage ?? causesOf(view).find((c) => c.usage)?.usage ?? null;
  const list = u?.ok ? u[kind] : [];
  return (
    <section className="rx-usew" aria-labelledby={id}>
      <div className="rx-usebar">
        <h3 id={id} className="rx-useh">{label}</h3>
        <span role="group" aria-label={S.useKind} className="rx-seg">
          <ToggleButton size="small" appearance="subtle" checked={kind === 'mem'} aria-pressed={kind === 'mem'} onClick={() => set('mem')}>{S.useMem}</ToggleButton>
          <ToggleButton size="small" appearance="subtle" checked={kind === 'cpu'} aria-pressed={kind === 'cpu'} onClick={() => set('cpu')}>{S.useCpu}</ToggleButton>
        </span>
      </div>
      <div className="rx-use">
        {!u && <p className="rx-use-c" role="status">{S.useLoading}</p>}
        {u && !u.ok && <p className="rx-use-x"><ErrorCircle16Regular aria-hidden />{t('useUnreadable')}</p>}
        {u?.ok && kind === 'cpu' && u.memOnly && <p className="rx-use-c">{t('useWindows')}</p>}
        {list.length > 0 && <ol className="rx-ulist">{list.map((c) => <Row key={c.label} c={c} kind={kind} />)}</ol>}
      </div>
    </section>
  );
}
