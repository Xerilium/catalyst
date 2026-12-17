/**
 * What uses the machine: the cause line of the popover, and the top users of memory or CPU in the Capacity card of Monitoring. Read-only.
 */
import { useEffect, useId, useState } from 'react';
import { Button, ChevronRight16Regular, ErrorCircle16Regular, ToggleButton } from './genesis';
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

/** The fold and the kind the owner chose, kept across reloads. */
const KEY = 'rx.mon.usage';
interface Pref { open: boolean; kind: 'mem' | 'cpu' }
function readPref(): Pref {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Pref>; return { open: p.open === true, kind: p.kind === 'cpu' ? 'cpu' : 'mem' }; } catch { return { open: false, kind: 'mem' }; }
}
function savePref(p: Pref) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* no storage */ } }

/**
 * The top users in the Capacity card of Monitoring, under the meters: a fold with a label that names the kind, and the Memory or CPU toggle on the same row.
 * It is folded by default and opens while a metric is near or over.
 * @req FR:reactor/sweep-driver/monitor.usage
 * @req FR:reactor/sweep-driver/monitor.usage.open
 * @req FR:reactor/sweep-driver/monitor.usage.kind
 * @req FR:reactor/sweep-driver/usage.block
 * @req FR:reactor/sweep-driver/usage.block.fail
 * @req FR:reactor/sweep-driver/usage.block.windows
 * @req FR:reactor/sweep-driver/usage.readonly
 * @req FR:reactor/sweep-driver/usage.a11y
 */
export function UsageBlock({ view, usage }: { view?: DriverView | null; /** The usage read on request; the cause's usage stands in until it comes. */ usage: Usage | null }) {
  const id = useId();
  const causes = causesOf(view);
  const pressing = causes.length > 0;
  const [pref, setPref] = useState(readPref);
  const [open, setOpen] = useState(pref.open || pressing);
  // A metric that turns near or over opens the block; the owner's own fold stays saved.
  useEffect(() => { if (pressing) setOpen(true); }, [pressing]);
  const set = (p: Partial<Pref>) => { const next = { ...pref, ...p }; setPref(next); savePref(next); };
  const toggle = () => { setOpen(!open); set({ open: !open }); };
  const kind = pref.kind;
  const label = kind === 'cpu' ? S.useTopCpu : S.useTopMem;
  const u = usage ?? causes.find((c) => c.usage)?.usage ?? null;
  const list = u?.ok ? u[kind] : [];
  return (
    <div className="rx-usew">
      <div className="rx-usebar">
        <Button appearance="transparent" size="small" className="rx-usef" aria-expanded={open} aria-controls={id} icon={<ChevronRight16Regular className="rx-gchev" data-open={open || undefined} />} onClick={toggle}>{label}</Button>
        <span role="group" aria-label={S.useKind} className="rx-seg">
          <ToggleButton size="small" appearance="subtle" checked={kind === 'mem'} aria-pressed={kind === 'mem'} onClick={() => set({ kind: 'mem' })}>{S.useMem}</ToggleButton>
          <ToggleButton size="small" appearance="subtle" checked={kind === 'cpu'} aria-pressed={kind === 'cpu'} onClick={() => set({ kind: 'cpu' })}>{S.useCpu}</ToggleButton>
        </span>
      </div>
      {open && (
        <section id={id} className="rx-use" aria-label={label}>
          {causes.map((c) => <p key={c.kind} className="rx-use-l" data-level={c.level}>{causeLine(c)}</p>)}
          {!u && <p className="rx-use-c" role="status">{S.useLoading}</p>}
          {u && !u.ok && <p className="rx-use-x"><ErrorCircle16Regular aria-hidden />{t('useUnreadable')}</p>}
          {u?.ok && kind === 'cpu' && u.memOnly && <p className="rx-use-c">{t('useWindows')}</p>}
          {list.length > 0 && <ol className="rx-ulist">{list.map((c) => <Row key={c.label} c={c} kind={kind} />)}</ol>}
        </section>
      )}
    </div>
  );
}
