/**
 * Monitoring, in the window in place of the board, in one column: the stop card, Capacity (the meters and their top users), Queued, Sessions, Servers, and History.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Broom16Regular, Button, ErrorCircle16Regular, PauseCircle16Regular, ToggleButton, Tooltip } from './genesis';
import { cpuText, isActive, isFailed, memText, meterOf, meterTone, newestFirst, shortId, shortKey, sparkPoints, statusText, type Meter, type MeterKind, type Proc, type Run, type Usage } from './capacity';
import { POLL_MS, type Driver, type LogLine, type Queued } from './driver';
import { Pop } from './pop';
import { queuedCommand, queuedKind, queuedNumber, stillNeeded } from './queued';
import { StopCard } from './StopCard';
import { UsageBlock } from './UsageBlock';
import { S, ageText, flatTitle, t } from './strings';
import './settings.css';

const KINDS: [MeterKind, 'monMeterSessions' | 'monMeterServers' | 'monMeterCpu' | 'monMeterMem'][] = [['sessions', 'monMeterSessions'], ['servers', 'monMeterServers'], ['cpu', 'monMeterCpu'], ['mem', 'monMeterMem']];
const W = 100;
const H = 24;
const clock = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const age = (now: number, iso: string) => { const ms = now - Date.parse(iso); return Number.isNaN(ms) ? '–' : ageText(Math.max(0, ms)); };

/**
 * One meter: its value and limit, and a line of its history with the limit as a dashed line.
 * @req FR:reactor/sweep-driver/monitor.meters
 * @req FR:reactor/sweep-driver/monitor.meters.tone
 */
function MeterCard({ name, meter, history }: { name: string; meter: Meter; history: number[] }) {
  const pct = meter.kind === 'cpu' || meter.kind === 'mem';
  const text = t(pct ? 'monValuePct' : 'monValue', { used: Math.round(meter.used), limit: Math.round(meter.limit) });
  return (
    <div className="rx-meter" role="meter" data-tone={meterTone(meter)} aria-label={name} aria-valuemin={0} aria-valuemax={meter.limit} aria-valuenow={meter.used} aria-valuetext={text}>
      <div className="rx-meter-n">{name}</div>
      <div className="rx-meter-v">{pct ? `${Math.round(meter.used)}%` : meter.used}<span className="rx-m"> / {pct ? `${Math.round(meter.limit)}%` : meter.limit}</span></div>
      <svg className="rx-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden focusable="false">
        <line className="rx-spark-l" x1="0" x2={W} y1="1" y2="1" />
        {history.length > 0 && <polyline className="rx-spark-p" points={sparkPoints(history, W, H)} fill="none" />}
      </svg>
    </div>
  );
}

/** The heading of a section, with its count or its actions at the end. */
function Lab({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return <div className="rx-lab"><h3 id={id}>{title}</h3>{children && <span className="rx-labact rx-labsep rx-m">{children}</span>}</div>;
}

/** The split of sessions or servers, by Reactor and outside. */
function splitText(kind: 'sessions' | 'servers', usage: Usage | null): string {
  const split = usage?.ok ? usage[kind] : undefined;
  if (!split) return '';
  const n = split.reactor + split.other;
  return t(kind === 'sessions' ? (n === 1 ? 'procSessionOne' : 'procSessionsCount') : (n === 1 ? 'procServerOne' : 'procServersCount'), { n, r: split.reactor, o: split.other });
}

/** The badge of who started a process or a run. */
const By = ({ p }: { p: Pick<Proc, 'reactor' | 'run'> }) => (p.reactor ? <><span className="rx-ubadge">{S.procReactor}</span>{p.run && <> <span title={p.run}>{shortKey(p.run)}</span></>}</> : <span className="rx-m">{S.procOutside}</span>);

/** The status of a run, with an icon for a failure or a give-up. */
const RunStatus = ({ r }: { r: Run }) => <>{r.status === 'gaveup' && <PauseCircle16Regular className="rx-gave" aria-hidden />}{(r.status === 'failed' || r.status === 'timeout') && <ErrorCircle16Regular className="rx-gave" aria-hidden />}{statusText(r)}</>;

/**
 * Capacity: the four meters, and the top users of memory or CPU under them, in one card.
 * @req FR:reactor/sweep-driver/monitor.meters
 * @req FR:reactor/sweep-driver/monitor.usage
 */
function CapacitySection({ driver, usage }: { driver: Driver; usage: Usage | null }) {
  const { view, history } = driver;
  return (
    <section aria-labelledby="rx-mon-cap">
      <Lab id="rx-mon-cap" title={S.monMeters} />
      <div className="rx-card rx-capc">
        <div className="rx-mgrid">
          {view ? KINDS.map(([k, w]) => { const m = view.capacity.meters.find((x) => x.kind === k); return m ? <MeterCard key={k} name={S[w]} meter={m} history={history[k]} /> : null; }) : <p className="rx-note" role="status">{S.monLoading}</p>}
        </div>
        <UsageBlock view={view} usage={usage} />
      </div>
    </section>
  );
}

/**
 * The summary card of a PR, from the board row only.
 * @req FR:reactor/sweep-driver/monitor.queued.card
 */
function PrCard({ row, now }: { row: QueueRow | undefined; now: number }) {
  if (!row) return <span>{S.queuedCardGone}</span>;
  const d = row.detail;
  return (
    <span className="rx-qcard">
      <strong>{row.title}</strong>
      <span>{d?.author ? t('queuedCardBy', { who: d.author }) : S.queuedCardYou} · {d?.draft ? S.queuedCardDraft : S.queuedCardOpen}</span>
      {row.reason && <span>{row.reason}</span>}
      {row.group && <span>{flatTitle(row.group)}</span>}
      {d?.updatedAt && <span>{t('queuedCardUpdated', { age: age(now, d.updatedAt) })}</span>}
    </span>
  );
}

/**
 * The detail of one queued request: what it runs, whether it is still needed, Cancel, and Keep.
 * @req FR:reactor/sweep-driver/monitor.queued.detail
 * @req FR:reactor/sweep-driver/monitor.queued.needed
 * @req FR:reactor/sweep-driver/monitor.queued.act
 */
function QueuedFlyout({ q, row, runs, now, anchor, onCancel, onClose }: { q: Queued; row: QueueRow | undefined; runs: Run[]; now: number; anchor: HTMLElement | null; onCancel: () => void; onClose: () => void }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => { const id = requestAnimationFrame(() => keep.current?.focus()); return () => cancelAnimationFrame(id); }, []);
  const kind = queuedKind(q);
  const needed = stillNeeded(q, row, runs, now);
  const label = t('queuedOpen', { kind: kind.toLowerCase(), key: q.key });
  return (
    <Pop role="dialog" label={label} className="rx-qfly" anchor={anchor} onClose={onClose}>
      <h4>{kind} · <bdi>{q.key}</bdi></h4>
      {row && <p className="rx-qfly-t">{row.title}</p>}
      <p className="rx-m">{age(now, q.at)}</p>
      {q.kind === 'comment'
        ? <><div className="rx-qfly-h">{S.queuedText}</div><blockquote className="rx-qtext">{q.text}</blockquote></>
        : <><div className="rx-qfly-h">{S.queuedRuns}</div><p>{queuedCommand(q)}</p></>}
      {q.kind !== 'comment' && row?.reason && <><div className="rx-qfly-h">{S.queuedWhy}</div><p>{row.reason}</p></>}
      {q.kind === 'comment' && <p className="rx-m">{queuedCommand(q)}</p>}
      <section className="rx-qneed" aria-label={S.queuedNeeded} data-verdict={needed.verdict}>
        <div className="rx-qfly-h">{S.queuedNeeded}</div>
        <p>{needed.text}</p>
      </section>
      <div className="rx-qfly-a">
        <Button size="small" appearance={needed.verdict === 'needed' ? 'secondary' : 'primary'} onClick={onCancel}>{S.queuedCancelReq}</Button>
        <Button ref={keep} size="small" appearance={needed.verdict === 'needed' ? 'primary' : 'secondary'} onClick={onClose}>{S.queuedKeep}</Button>
      </div>
    </Pop>
  );
}

/**
 * The queued AI requests and saved comments: the PR, the kind, and the age. A click or Enter opens the detail; no row carries Cancel.
 * @req FR:reactor/sweep-driver/monitor.queued
 * @req FR:reactor/sweep-driver/monitor.queued.card
 * @req FR:reactor/sweep-driver/monitor.queued.act
 * @req FR:reactor/sweep-driver/ai.queued
 */
function QueuedSection({ items, rows, runs, now, onCancel }: { items: Queued[]; rows: QueueRow[]; runs: Run[]; now: number; onCancel: (q: Queued) => void }) {
  const [open, setOpen] = useState<{ q: Queued; el: HTMLElement | null } | null>(null);
  const rowOf = (key: string) => rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === key.toLowerCase());
  const close = () => { const el = open?.el; setOpen(null); el?.focus(); };
  return (
    <section aria-labelledby="rx-queued">
      <Lab id="rx-queued" title={S.queuedTitle} />
      <div className="rx-card rx-tbl rx-mtbl">
        <table>
          <thead><tr>{[S.queuedColItem, S.queuedColTitle, S.queuedColKind, S.queuedColAge].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {items.length === 0 && <tr><td colSpan={4} className="rx-note">{S.queuedNone}</td></tr>}
            {items.map((q) => {
              const row = rowOf(q.key);
              const kind = queuedKind(q);
              return (
                <tr key={`${q.key}|${q.kind}`} className="rx-qrow" onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) setOpen({ q, el: (e.currentTarget as HTMLElement).querySelector('button') }); }}>
                  <th scope="row"><span className="rx-m">{q.key.replace(/#.*$/, '')}</span><Tooltip relationship="description" withArrow positioning="above-start" content={<PrCard row={row} now={now} />}><span className="rx-qnum" tabIndex={0}>#{queuedNumber(q.key)}</span></Tooltip></th>
                  <td><Button appearance="transparent" size="small" className="rx-qopen" aria-label={t('queuedOpen', { kind: kind.toLowerCase(), key: q.key })} aria-haspopup="dialog" onClick={(e) => setOpen({ q, el: e.currentTarget })}>{row ? row.title : S.queuedCardGone}</Button></td>
                  <td>{kind}</td>
                  <td>{age(now, q.at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {open && <QueuedFlyout q={open.q} row={rowOf(open.q.key)} runs={runs} now={now} anchor={open.el} onClose={close} onCancel={() => { onCancel(open.q); close(); }} />}
    </section>
  );
}

/**
 * The active agent sessions: each active run of Reactor once, with its figures and Stop, then each other session, Reactor first.
 * @req FR:reactor/sweep-driver/monitor.procs
 * @req FR:reactor/sweep-driver/monitor.procs.active
 * @req FR:reactor/sweep-driver/monitor.procs.once
 * @req FR:reactor/sweep-driver/governor.census.list
 * @req FR:reactor/sweep-driver/usage.block.count
 */
function SessionsSection({ driver, usage, meter }: { driver: Driver; usage: Usage | null; meter?: Meter }) {
  const now = driver.now();
  const live = newestFirst(driver.runs.filter(isActive));
  const keys = new Set(live.map((r) => r.key));
  const others = (usage?.ok ? usage.sessionList : undefined)?.filter((p) => !(p.reactor && p.run && keys.has(p.run))) ?? [];
  const cols = [S.sessColSession, S.sessColKind, S.sessColBy, S.sessColAge, S.procColCpu, S.procColMem, S.sessColStatus, S.sessColStop];
  return (
    <section aria-labelledby="rx-proc-sessions">
      <Lab id="rx-proc-sessions" title={S.procSessions}>{splitText('sessions', usage) && <span>{splitText('sessions', usage)}</span>}{meter && <span>{t('procLimit', { used: meter.used, limit: meter.limit })}</span>}</Lab>
      <div className="rx-card rx-tbl rx-mtbl">
        <table>
          <thead><tr>{cols.map((h, i) => <th key={h} scope="col" className={i === 4 || i === 5 ? 'rx-num' : undefined}>{h}</th>)}</tr></thead>
          <tbody>
            {live.length === 0 && others.length === 0 && <tr><td colSpan={8} className="rx-note">{usage && !usage.ok ? t('useUnreadable') : S.procNoSessions}</td></tr>}
            {live.map((r) => (
              <tr key={r.id}>
                <th scope="row" title={r.key}>{shortKey(r.key)}</th>
                <td>{r.kind}</td>
                <td><span className="rx-ubadge">{S.procReactor}</span></td>
                <td>{age(now, r.startedAt)}</td>
                <td className="rx-num">{cpuText(r.cpu)}</td>
                <td className="rx-num">{memText(r.memMB)}</td>
                <td data-status={r.status}><RunStatus r={r} /></td>
                <td><Button size="small" appearance="subtle" aria-label={t('capStop', { id: shortId(r.id) })} onClick={() => void driver.stop(r.id)}>{S.monStop}</Button></td>
              </tr>
            ))}
            {others.map((p) => (
              <tr key={p.pid}>
                <th scope="row">{p.label}</th>
                <td><code className="rx-mono" title={p.command}>{p.command}</code></td>
                <td><By p={p} /></td>
                <td>–</td>
                <td className="rx-num">{cpuText(p.cpu)}</td>
                <td className="rx-num">{memText(p.memMB)}</td>
                <td>{S.capRunning}</td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * The dev servers: the split, the Reactor count against its limit, and a row per server, Reactor first.
 * @req FR:reactor/sweep-driver/monitor.procs
 * @req FR:reactor/sweep-driver/governor.census.list
 */
function ServersSection({ usage, meter }: { usage: Usage | null; meter?: Meter }) {
  const list: Proc[] = (usage?.ok ? usage.serverList : undefined) ?? [];
  return (
    <section aria-labelledby="rx-proc-servers">
      <Lab id="rx-proc-servers" title={S.procServers}>{splitText('servers', usage) && <span>{splitText('servers', usage)}</span>}{meter && <span>{t('procLimit', { used: meter.used, limit: meter.limit })}</span>}</Lab>
      <div className="rx-card rx-tbl rx-mtbl">
        <table>
          <thead><tr>{[S.procColApp, S.procColCommand, S.procColMem, S.procColCpu, S.procColBy].map((h, i) => <th key={h} scope="col" className={i === 2 || i === 3 ? 'rx-num' : undefined}>{h}</th>)}</tr></thead>
          <tbody>
            {!usage && <tr><td colSpan={5} className="rx-note">{S.useLoading}</td></tr>}
            {usage && !usage.ok && <tr><td colSpan={5} className="rx-note">{t('useUnreadable')}</td></tr>}
            {usage?.ok && list.length === 0 && <tr><td colSpan={5} className="rx-note">{S.procNoServers}</td></tr>}
            {list.map((p) => (
              <tr key={p.pid}>
                <th scope="row">{p.label}</th>
                <td><code className="rx-mono" title={p.command}>{p.command}</code></td>
                <td className="rx-num">{memText(p.memMB)}</td>
                <td className="rx-num">{cpuText(p.cpu)}</td>
                <td><By p={p} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Chip = 'runs' | 'pauses' | 'failures';
type Entry = { at: number; kind: 'run'; run: Run } | { at: number; kind: 'pause'; line: LogLine };

/**
 * History: the finished runs and the pause, resume, and hold events in one list, newest first, with filter chips and Clear failed runs.
 * @req FR:reactor/sweep-driver/monitor.table
 * @req FR:reactor/sweep-driver/monitor.table.order
 * @req FR:reactor/sweep-driver/monitor.table.chips
 * @req FR:reactor/sweep-driver/monitor.table.gaveup
 * @req FR:reactor/sweep-driver/monitor.procs.once
 * @req FR:reactor/sweep-driver/monitor.clear
 * @req FR:reactor/sweep-driver/monitor.log
 */
function HistorySection({ driver }: { driver: Driver }) {
  const [chips, setChips] = useState<Set<Chip>>(new Set());
  const [cleared, setCleared] = useState('');
  const failed = driver.runs.filter(isFailed).length;
  const clear = async () => { const n = await driver.clearFailed(); setCleared(n === 0 ? S.monClearNone : n === 1 ? S.monClearedOne : t('monCleared', { n })); };
  const all: Entry[] = [
    ...driver.runs.filter((r) => !isActive(r)).map((run) => ({ at: Date.parse(run.endedAt ?? run.startedAt) || 0, kind: 'run' as const, run })),
    ...driver.log.map((line) => ({ at: line.at, kind: 'pause' as const, line })),
  ].sort((a, b) => b.at - a.at);
  const shown = chips.size === 0 ? all : all.filter((e) => (e.kind === 'run' ? chips.has('runs') || (chips.has('failures') && isFailed(e.run)) : chips.has('pauses')));
  const flip = (c: Chip) => setChips((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  return (
    <section aria-labelledby="rx-mon-hist">
      <div className="rx-lab">
        <h3 id="rx-mon-hist">{S.histTitle}</h3>
        <span className="rx-labact">
          <span role="group" aria-label={S.histFilter} className="rx-chips">
            {([['runs', S.histRuns], ['pauses', S.histPauses], ['failures', S.histFailures]] as [Chip, string][]).map(([c, w]) => <ToggleButton key={c} size="small" shape="circular" appearance="subtle" checked={chips.has(c)} aria-pressed={chips.has(c)} onClick={() => flip(c)}>{w}</ToggleButton>)}
          </span>
          <span className="rx-m" role="status">{cleared}</span>
          <Button size="small" appearance="subtle" icon={<Broom16Regular />} disabled={failed === 0} onClick={() => void clear()}>{S.monClearFailed}</Button>
        </span>
      </div>
      <div className="rx-card">
        {shown.length === 0
          ? <p className="rx-note rx-srow">{all.length === 0 ? S.histNone : S.histNoMatch}</p>
          : <ul className="rx-monlog" aria-label={S.histTitle}>
              {shown.map((e, i) => e.kind === 'run'
                ? <li key={e.run.id} className="rx-srow" data-kind="run" data-status={e.run.status} title={e.run.error}><time className="rx-m rx-mono">{e.at ? clock(e.at) : '–'}</time><span className="rx-grow"><span title={e.run.key}>{t('histRun', { kind: e.run.kind, key: shortKey(e.run.key) })}</span> <code className="rx-m rx-mono">{shortId(e.run.id)}</code></span><span className="rx-hst"><RunStatus r={e.run} /></span></li>
                : <li key={`${e.at}-${i}`} className="rx-srow" data-kind="pause"><time className="rx-m rx-mono">{clock(e.at)}</time><span className="rx-grow">{e.line.text}</span></li>)}
            </ul>}
      </div>
    </section>
  );
}

/** Reads the usage and the queue while Monitoring shows, at the rate of the driver poll. */
function useLive(driver: Driver) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [queued, setQueued] = useState<Queued[]>([]);
  const ref = useRef(driver);
  ref.current = driver;
  const read = useCallback(() => {
    void ref.current.readUsage().then((u) => { if (u) setUsage(u); });
    void ref.current.readQueued().then(setQueued);
  }, []);
  useEffect(() => { read(); const id = setInterval(read, POLL_MS); return () => clearInterval(id); }, [read]);
  return { usage, queued, read };
}

/**
 * The Monitoring view. Esc closes it when nothing else took the key.
 * @req FR:reactor/sweep-driver/monitor.page
 * @req FR:reactor/sweep-driver/monitor.order
 * @req FR:reactor/sweep-driver/breaker.reason
 * @req FR:reactor/sweep-driver/breaker.page
 * @req FR:reactor/sweep-driver/why.card
 */
export function MonitoringView({ driver, rows = [], onDone, onSettings }: { driver: Driver; /** The board rows, for the queued requests. */ rows?: QueueRow[]; onDone: () => void; /** Opens Settings, for a hold by load. */ onSettings?: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=dialog]')) done.current(); };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, []);
  const { view } = driver;
  const live = useLive(driver);
  const cancel = async (q: Queued) => { await driver.cancelQueued(q); live.read(); };
  return (
    <main className="rx-set rx-mon" aria-label={S.monTitle}>
      <div className="rx-sc rx-monc">
        <h2 className="rx-st">{S.monTitle}</h2>
        {driver.error && <p className="rx-err" role="alert">{driver.error}</p>}
        {view && (view.state !== 'running' || !view.enabled) && <div className="rx-stopped"><StopCard driver={driver} offToo onSettings={onSettings} /></div>}
        <CapacitySection driver={driver} usage={live.usage} />
        <QueuedSection items={live.queued} rows={rows} runs={driver.runs} now={driver.now()} onCancel={(q) => void cancel(q)} />
        <SessionsSection driver={driver} usage={live.usage} meter={view ? meterOf(view, 'sessions') : undefined} />
        <ServersSection usage={live.usage} meter={view ? meterOf(view, 'servers') : undefined} />
        <HistorySection driver={driver} />
      </div>
    </main>
  );
}
