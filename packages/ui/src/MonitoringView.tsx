/**
 * Monitoring: the four meters with their history, the table of the runs, and the log of the governor, in the window in place of the board.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Broom16Regular, Button, ErrorCircle16Regular, PauseCircle16Regular } from './genesis';
import { cpuText, isActive, isFailed, memText, meterOf, meterTone, newestFirst, shortId, shortKey, sparkPoints, statusText, type Meter, type MeterKind, type Proc, type Usage } from './capacity';
import { POLL_MS, type Driver, type Queued } from './driver';
import { StopCard } from './StopCard';
import { UsageBlock } from './UsageBlock';
import { S, actionName, ageText, t } from './strings';
import './settings.css';

const KINDS: [MeterKind, 'monMeterSessions' | 'monMeterServers' | 'monMeterCpu' | 'monMeterMem'][] = [['sessions', 'monMeterSessions'], ['servers', 'monMeterServers'], ['cpu', 'monMeterCpu'], ['mem', 'monMeterMem']];
const W = 100;
const H = 24;
const clock = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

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

/**
 * One section of sessions or servers: the split, the Reactor count against its limit, and a row per process, Reactor first.
 * @req FR:reactor/sweep-driver/monitor.procs
 * @req FR:reactor/sweep-driver/governor.census.list
 * @req FR:reactor/sweep-driver/usage.block.count
 */
function ProcSection({ kind, usage, meter }: { kind: 'sessions' | 'servers'; usage: Usage | null; meter?: Meter }) {
  const id = `rx-proc-${kind}`;
  const split = usage?.ok ? usage[kind] : undefined;
  const list: Proc[] = (usage?.ok ? (kind === 'sessions' ? usage.sessionList : usage.serverList) : undefined) ?? [];
  const n = split ? split.reactor + split.other : 0;
  const count = split ? t(kind === 'sessions' ? (n === 1 ? 'procSessionOne' : 'procSessionsCount') : (n === 1 ? 'procServerOne' : 'procServersCount'), { n, r: split.reactor, o: split.other }) : '';
  return (
    <section aria-labelledby={id}>
      <div className="rx-lab">
        <h3 id={id}>{S[kind === 'sessions' ? 'procSessions' : 'procServers']}</h3>
        <span className="rx-labact rx-labsep rx-m">{count && <span>{count}</span>}{meter && <span>{t('procLimit', { used: meter.used, limit: meter.limit })}</span>}</span>
      </div>
      <div className="rx-card rx-tbl rx-mtbl">
        <table>
          <thead><tr>{[S.procColApp, S.procColCommand, S.procColMem, S.procColCpu, S.procColBy].map((h, i) => <th key={h} scope="col" className={i === 2 || i === 3 ? 'rx-num' : undefined}>{h}</th>)}</tr></thead>
          <tbody>
            {!usage && <tr><td colSpan={5} className="rx-note">{S.useLoading}</td></tr>}
            {usage && !usage.ok && <tr><td colSpan={5} className="rx-note">{t('useUnreadable')}</td></tr>}
            {usage?.ok && list.length === 0 && <tr><td colSpan={5} className="rx-note">{S[kind === 'sessions' ? 'procNoSessions' : 'procNoServers']}</td></tr>}
            {list.map((p) => (
              <tr key={p.pid}>
                <th scope="row">{p.label}</th>
                <td><code className="rx-mono" title={p.command}>{p.command}</code></td>
                <td className="rx-num">{memText(p.memMB)}</td>
                <td className="rx-num">{cpuText(p.cpu)}</td>
                <td>{p.reactor ? <><span className="rx-ubadge">{S.procReactor}</span>{p.run && <> <span title={p.run}>{shortKey(p.run)}</span></>}</> : <span className="rx-m">{S.procOutside}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * The queued AI requests and saved comments, with Cancel on each, so none waits unseen.
 * @req FR:reactor/sweep-driver/monitor.queued
 * @req FR:reactor/sweep-driver/ai.queued
 */
function QueuedSection({ items, now, onCancel }: { items: Queued[]; now: number; onCancel: (q: Queued) => void }) {
  const kindText = (q: Queued) => (q.kind === 'comment' ? S.queuedComment : actionName(q.kind));
  return (
    <section aria-labelledby="rx-queued">
      <div className="rx-lab"><h3 id="rx-queued">{S.queuedTitle}</h3></div>
      <div className="rx-card rx-tbl rx-mtbl">
        <table>
          <thead><tr>{[S.queuedColItem, S.queuedColKind, S.queuedColAge, S.queuedColCancel].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {items.length === 0 && <tr><td colSpan={4} className="rx-note">{S.queuedNone}</td></tr>}
            {items.map((q) => {
              const age = now - Date.parse(q.at);
              return (
                <tr key={`${q.key}|${q.kind}`}>
                  <th scope="row" title={q.key}>{shortKey(q.key)}</th>
                  <td>{kindText(q)}</td>
                  <td>{Number.isNaN(age) ? '–' : ageText(Math.max(0, age))}</td>
                  <td><Button size="small" appearance="subtle" aria-label={t('queuedCancelLabel', { kind: kindText(q).toLowerCase(), key: q.key })} onClick={() => onCancel(q)}>{S.queuedCancel}</Button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
 * @req FR:reactor/sweep-driver/monitor.table
 * @req FR:reactor/sweep-driver/monitor.log
 * @req FR:reactor/sweep-driver/monitor.table.order
 * @req FR:reactor/sweep-driver/monitor.table.gaveup
 * @req FR:reactor/sweep-driver/monitor.clear
 * @req FR:reactor/sweep-driver/breaker.reason
 * @req FR:reactor/sweep-driver/breaker.page
 * @req FR:reactor/sweep-driver/why.card
 * @req FR:reactor/sweep-driver/monitor.usage
 * @req FR:reactor/sweep-driver/monitor.procs
 * @req FR:reactor/sweep-driver/monitor.queued
 */
export function MonitoringView({ driver, onDone, onSettings }: { driver: Driver; onDone: () => void; /** Opens Settings, for a hold by load. */ onSettings?: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=dialog]')) done.current(); };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, []);
  const { view, runs, history, log } = driver;
  const clockNow = driver.now();
  const [cleared, setCleared] = useState('');
  const live = useLive(driver);
  const cancel = async (q: Queued) => { await driver.cancelQueued(q); live.read(); };
  const failed = runs.filter(isFailed).length;
  const clear = async () => { const n = await driver.clearFailed(); setCleared(n === 0 ? S.monClearNone : n === 1 ? S.monClearedOne : t('monCleared', { n })); };
  return (
    <main className="rx-set rx-mon" aria-label={S.monTitle}>
      <div className="rx-sc rx-monc">
        <h2 className="rx-st">{S.monTitle}</h2>
        {driver.error && <p className="rx-err" role="alert">{driver.error}</p>}
        {driver.view && (driver.view.state !== 'running' || !driver.view.enabled) && <div className="rx-stopped"><StopCard driver={driver} offToo onSettings={onSettings} /></div>}
        <div className="rx-lab"><h3>{S.monMeters}</h3></div>
        <div className="rx-mgrid">
          {view ? KINDS.map(([k, w]) => { const m = view.capacity.meters.find((x) => x.kind === k); return m ? <MeterCard key={k} name={S[w]} meter={m} history={history[k]} /> : null; }) : <p className="rx-note" role="status">{S.monLoading}</p>}
        </div>
        <UsageBlock view={view} usage={live.usage} />
        <QueuedSection items={live.queued} now={clockNow} onCancel={(q) => void cancel(q)} />
        <div className="rx-lab">
          <h3>{S.monActive}</h3>
          <span className="rx-labact">
            <span className="rx-m" role="status">{cleared}</span>
            <Button size="small" appearance="subtle" icon={<Broom16Regular />} disabled={failed === 0} onClick={() => void clear()}>{S.monClearFailed}</Button>
          </span>
        </div>
        <div className="rx-card rx-tbl rx-mtbl">
          <table aria-label={S.monActive}>
            <thead>
              <tr>{[S.monColItem, S.monColKind, S.monColId, S.monColAge, S.monColCpu, S.monColMem, S.monColStatus, S.monColStop].map((h) => <th key={h} scope="col">{h}</th>)}</tr>
            </thead>
            <tbody>
              {runs.length === 0 && <tr><td colSpan={8} className="rx-note">{S.monEmpty}</td></tr>}
              {newestFirst(runs).map((r) => {
                const age = clockNow - Date.parse(r.startedAt);
                return (
                  <tr key={r.id}>
                    <th scope="row" title={r.key}>{shortKey(r.key)}</th>
                    <td>{r.kind}</td>
                    <td><code className="rx-mono">{shortId(r.id)}</code></td>
                    <td>{Number.isNaN(age) ? '–' : ageText(age)}</td>
                    <td>{cpuText(r.cpu)}</td>
                    <td>{memText(r.memMB)}</td>
                    <td data-status={r.status} title={r.error}>{r.status === 'gaveup' && <PauseCircle16Regular className="rx-gave" aria-hidden />}{(r.status === 'failed' || r.status === 'timeout') && <ErrorCircle16Regular className="rx-gave" aria-hidden />}{statusText(r)}</td>
                    <td>{isActive(r) && <Button size="small" appearance="subtle" aria-label={t('capStop', { id: shortId(r.id) })} onClick={() => void driver.stop(r.id)}>{S.monStop}</Button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ProcSection kind="sessions" usage={live.usage} meter={view ? meterOf(view, 'sessions') : undefined} />
        <ProcSection kind="servers" usage={live.usage} meter={view ? meterOf(view, 'servers') : undefined} />
        <div className="rx-lab"><h3>{S.monLog}</h3></div>
        <div className="rx-card">
          {log.length === 0
            ? <p className="rx-note rx-srow">{S.monLogNone}</p>
            : <ul className="rx-monlog" aria-label={S.monLog}>{[...log].reverse().map((l, i) => <li key={`${l.at}-${i}`} className="rx-srow"><time className="rx-m rx-mono">{clock(l.at)}</time><span>{l.text}</span></li>)}</ul>}
        </div>
      </div>
    </main>
  );
}
