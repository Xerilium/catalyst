/**
 * Monitoring: the four meters with their history, the table of the runs, and the log of the governor, in the window in place of the board.
 */
import { useEffect, useRef, useState } from 'react';
import { Broom16Regular, Button, ErrorCircle16Regular, PauseCircle16Regular } from './genesis';
import { cpuText, isActive, isFailed, memText, meterTone, newestFirst, shortId, shortKey, sparkPoints, statusText, type Meter, type MeterKind } from './capacity';
import type { Driver } from './driver';
import { StopCard } from './StopCard';
import { UsageBlock } from './UsageBlock';
import { S, ageText, t } from './strings';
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
        <UsageBlock cause={view?.cause} className="rx-card" />
        <div className="rx-lab">
          <h3>{S.monActive}</h3>
          <span className="rx-labact">
            <span className="rx-m" role="status">{cleared}</span>
            <Button size="small" appearance="subtle" icon={<Broom16Regular />} disabled={failed === 0} onClick={() => void clear()}>{S.monClearFailed}</Button>
          </span>
        </div>
        <div className="rx-card rx-tbl">
          <table>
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
