/**
 * The capacity ring in the rail footer, and the popover it opens.
 */
import { useEffect, useRef, useState } from 'react';
import { Button, Tooltip } from './genesis';
import { AutoSetup } from './autoRun';
import { cpuText, fillOf, isActive, labelOf, memText, newestFirst, statusText, meterLines, railText, shortId, shortKey, stateWord, tipOf, toneOf, type DriverView, type Run } from './capacity';
import type { Driver } from './driver';
import { Pop } from './pop';
import { StopCard } from './StopCard';
import { CauseLines } from './UsageBlock';
import { S, ageText, t } from './strings';

const R = 8;
const C = 2 * Math.PI * R;

/**
 * The ring: a track, a fill of used over limit, a dashed track when off, a pause glyph when paused or held.
 * @req FR:reactor/sweep-driver/gauge.ring
 * @req FR:reactor/sweep-driver/gauge.ring.tone
 * @req FR:reactor/sweep-driver/gauge.ring.state
 * @req FR:reactor/sweep-driver/gauge.ring.glyph
 */
export function Ring({ view }: { view: DriverView }) {
  const tone = toneOf(view);
  const f = fillOf(view);
  return (
    <svg className="rx-ring" data-tone={tone} width="20" height="20" viewBox="0 0 20 20" aria-hidden focusable="false">
      <circle className="rx-ring-t" cx="10" cy="10" r={R} fill="none" strokeWidth="2" strokeDasharray={tone === 'off' ? '2.5 2.5' : undefined} />
      {(tone === 'ok' || tone === 'warn' || tone === 'limit') && <circle className="rx-ring-f" cx="10" cy="10" r={R} fill="none" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${f * C} ${C}`} transform="rotate(-90 10 10)" />}
      {(tone === 'paused' || tone === 'held') && <g className="rx-ring-p"><rect x="7.25" y="6.5" width="1.9" height="7" rx=".5" /><rect x="10.85" y="6.5" width="1.9" height="7" rx=".5" /></g>}
      {tone === 'limit' && <circle className="rx-ring-d" cx="10" cy="10" r="1.6" />}
    </svg>
  );
}

/** `repo#12` and its kind, id, age, load, and status. Only Monitoring stops a session. @req FR:reactor/sweep-driver/gauge.popover.stop */
function RunRow({ run, now }: { run: Run; now: number }) {
  const age = Math.max(0, now - Date.parse(run.startedAt));
  return (
    <li className="rx-capr">
      <span className="rx-capk" title={run.key}>{shortKey(run.key)}</span>
      <span className="rx-m">{run.kind}</span>
      <code className="rx-m rx-mono">{shortId(run.id)}</code>
      <span className="rx-m">{Number.isNaN(age) ? '–' : ageText(age)}</span>
      <span className="rx-m">{cpuText(run.cpu)}</span>
      <span className="rx-m">{memText(run.memMB)}</span>
      <span className="rx-m">{statusText(run)}</span>
    </li>
  );
}

/**
 * The ring in a button with its tip, and the popover. It shows the real Auto-sweep state: a setup panel while not set up, the capacity and Pause all while running,
 * and the stop card while paused or held. It has no on/off switch.
 * @req FR:reactor/sweep-driver/gauge.tip
 * @req FR:reactor/sweep-driver/gauge.label
 * @req FR:reactor/sweep-driver/gauge.popover
 * @req FR:reactor/sweep-driver/gauge.popover.switch
 * @req FR:reactor/sweep-driver/gauge.popover.setup
 * @req FR:reactor/sweep-driver/gauge.popover.running
 * @req FR:reactor/sweep-driver/gauge.popover.list
 * @req FR:reactor/sweep-driver/gauge.popover.stop
 * @req FR:reactor/sweep-driver/gauge.popover.open
 * @req FR:reactor/sweep-driver/gauge.popover.keys
 * @req FR:reactor/sweep-driver/gauge.toggle
 * @req FR:reactor/sweep-driver/breaker.page
 * @req FR:reactor/sweep-driver/why.card
 * @req FR:reactor/sweep-driver/why.card.one
 * @req FR:reactor/sweep-driver/why.tip
 * @req FR:reactor/sweep-driver/gauge.popover.usage
 */
export function CapacityGauge({ driver, monitoringOn, onMonitoring, onCloseMonitoring, onSettings }: { driver: Driver; monitoringOn?: boolean; onMonitoring: () => void; onCloseMonitoring?: () => void; /** Opens Settings, for a hold by load. */ onSettings?: () => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { view } = driver;
  // The focus goes to the first action of the popover, else to the popover.
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => (body.current?.querySelector<HTMLElement>('[data-autofocus]') ?? body.current?.querySelector<HTMLElement>('button:not([disabled])') ?? body.current)?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);
  if (!view) return null;
  const active = newestFirst(driver.runs.filter(isActive));
  const [sessions, load] = meterLines(view);
  const paused = view.state === 'paused';
  const off = !view.enabled || view.state === 'off';
  const close = () => { setOpen(false); btn.current?.focus(); };
  return (
    <>
      <Tooltip relationship="description" positioning="after" withArrow content={tipOf(view)}>
        <button ref={btn} type="button" className="rx-tile rx-capb" data-tile data-gear data-on={monitoringOn || undefined} tabIndex={-1} aria-haspopup="dialog" aria-expanded={open} aria-label={labelOf(view)} onClick={() => { if (monitoringOn && onCloseMonitoring) { setOpen(false); onCloseMonitoring(); } else setOpen(!open); }}>
          {/* The dot says the state in color; the ring glyph and the tip say it in shape and words. @req FR:reactor/sweep-driver/gauge.label */}
          <span className="rx-tg rx-capg"><Ring view={view} /><span className="rx-capdot" data-tone={toneOf(view)} aria-hidden /></span><span className="rx-tl">{railText(view)}</span>
        </button>
      </Tooltip>
      {open && (
        <Pop role="dialog" label={S.capSwitch} className="rx-fly rx-cap" anchor={btn.current} onClose={() => setOpen(false)}>
          <div ref={body} tabIndex={-1} className="rx-capbody">
            <div className="rx-caph">
              <span className="rx-capt">{S.capSwitch}</span>
              <span className="rx-m" role="status">{stateWord(view)}</span>
            </div>
            {off
              ? <>
                  <p className="rx-m rx-capi">{S.capSetupIntro}</p>
                  <AutoSetup host={driver.host} onStart={() => driver.setEnabled(true)} onCancel={close} />
                </>
              : <>
                  <StopCard driver={driver} onSettings={onSettings ? () => { setOpen(false); onSettings(); } : undefined} />
                  <p className="rx-capm">{sessions}<br />{load}</p>
                  <CauseLines view={view} />
                  {driver.error && <p className="rx-err" role="alert">{driver.error}</p>}
                  {active.length === 0
                    ? <p className="rx-fe">{S.capNone}</p>
                    : <ul className="rx-capl" aria-label={S.monActive}>{active.map((r) => <RunRow key={r.id} run={r} now={driver.now()} />)}</ul>}
                </>}
            <div className="rx-capf">
              {/* The card holds Resume, so the footer offers only Pause. @req FR:reactor/sweep-driver/why.card.one */}
              {!paused && !off && <Button size="small" data-autofocus onClick={() => void driver.setPaused(true)}>{S.capPause}</Button>}
              <Button size="small" appearance="subtle" onClick={() => { setOpen(false); onMonitoring(); }}>{S.capMonitor}</Button>
            </div>
          </div>
        </Pop>
      )}
      {driver.autoRun.sheet}
    </>
  );
}
