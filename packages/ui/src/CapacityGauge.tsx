/**
 * The capacity ring in the rail footer, and the popover it opens.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { ArrowSync20Regular, Button, ChevronDown16Regular, ChevronRight20Regular, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Pause12Filled, Pause20Regular, Play20Regular, Spinner, Stop20Regular, Tooltip } from './genesis';
import { AutoSetup } from './autoRun';
import { durText, fillOf, heldReason, isActive, labelOf, meterOf, meterTone, prUrl, railText, tipOf, toneOf, whyText, type DriverView, type Meter, type MeterKind, type Run } from './capacity';
import { repoName } from './board';
import type { Driver } from './driver';
import { Pop } from './pop';
import { S, actionName, t } from './strings';

const R = 8;
const C = 2 * Math.PI * R;
const MAX_SEG = 12;

/**
 * The ring: one segment for each session the limit allows, filled for each session that runs; a dashed track when off; a pause glyph when paused or held.
 * The color is the pressure of CPU and memory.
 * @req FR:reactor/sweep-driver/gauge.ring
 * @req FR:reactor/sweep-driver/gauge.ring.tone
 * @req FR:reactor/sweep-driver/gauge.ring.state
 * @req FR:reactor/sweep-driver/gauge.ring.glyph
 */
export function Ring({ view }: { view: DriverView }) {
  const tone = toneOf(view);
  const m = meterOf(view, 'sessions');
  const n = Math.min(MAX_SEG, Math.max(1, Math.round(m?.limit ?? 1)));
  const on = Math.min(n, Math.max(0, Math.round(m ? (m.limit > MAX_SEG ? (m.used / m.limit) * n : m.used) : 0)));
  const gap = n > 1 ? 2 : 0;
  const len = C / n - gap;
  const seg = (i: number) => ({ strokeDasharray: `${len} ${C - len}`, transform: `rotate(${-90 + (i * 360) / n + (gap / C) * 180} 10 10)` });
  return (
    <svg className="rx-ring" data-tone={tone} width="20" height="20" viewBox="0 0 20 20" aria-hidden focusable="false">
      {tone === 'off'
        ? <circle className="rx-ring-t" cx="10" cy="10" r={R} fill="none" strokeWidth="2" strokeDasharray="2.5 2.5" />
        : Array.from({ length: n }, (_, i) => <circle key={i} className={i < on && tone !== 'paused' && tone !== 'held' ? 'rx-ring-f' : 'rx-ring-t'} cx="10" cy="10" r={R} fill="none" strokeWidth="2" {...seg(i)} />)}
      {(tone === 'paused' || tone === 'held') && <g className="rx-ring-p"><rect x="7.25" y="6.5" width="1.9" height="7" rx=".5" /><rect x="10.85" y="6.5" width="1.9" height="7" rx=".5" /></g>}
    </svg>
  );
}

type FState = 'off' | 'running' | 'paused' | 'held' | 'stopping';

const NAMES: Record<MeterKind, 'monMeterSessions' | 'monMeterServers' | 'monMeterCpu' | 'monMeterMem'> = { sessions: 'monMeterSessions', servers: 'monMeterServers', cpu: 'monMeterCpu', mem: 'monMeterMem' };

/** The state of the flyout: off, running, paused, held, or stopping. */
const stateOf = (view: DriverView, stopping: number | null): FState => (!view.enabled || view.state === 'off' ? 'off' : stopping != null ? 'stopping' : view.state === 'paused' ? 'paused' : view.state === 'waiting' ? 'held' : 'running');
const WORD: Record<Exclude<FState, 'off'>, 'capRunning' | 'capPausedWord' | 'capHeldShort' | 'capStoppingWord'> = { running: 'capRunning', paused: 'capPausedWord', held: 'capHeldShort', stopping: 'capStoppingWord' };

/** The dot or glyph of a state. */
function StateMark({ state }: { state: Exclude<FState, 'off'> }) {
  if (state === 'paused') return <Pause12Filled className="rx-capsg" aria-hidden />;
  if (state === 'stopping') return <Spinner size="extra-tiny" aria-hidden />;
  return <span className="rx-capsd" data-state={state} aria-hidden />;
}

/**
 * One meter of the band: label, value, and the limit. The value is yellow above 90% of the limit and red above it; no other words.
 * @req FR:reactor/sweep-driver/gauge.popover.kpi
 */
function Kpi({ kind, meter }: { kind: MeterKind; meter: Meter | undefined }) {
  const name = S[NAMES[kind]];
  const pct = kind === 'cpu' || kind === 'mem';
  const used = meter?.used ?? 0;
  const limit = meter?.limit ?? 0;
  const tone = meter ? meterTone(meter) : 'ok';
  const value = pct ? `${Math.round(used)}%` : String(used);
  const lim = pct ? `${Math.round(limit)}%` : String(limit);
  return (
    <div className="rx-kpi" role="meter" data-tone={tone} aria-label={name} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} aria-valuetext={t('capMeterText', { used: value, limit: lim })}>
      <div className="rx-kpil">{name}</div>
      <div className="rx-kpiv">{value}</div>
      <div className="rx-kpis rx-m">{t('capOfLimit', { limit: lim })}</div>
    </div>
  );
}

/** The notice of the flyout, by priority: the error, the stop, the hold reason, the pause. The color of a number says CPU or memory pressure. */
function notice(driver: Driver, view: DriverView, state: FState): { tone: 'error' | 'info'; text: string } | null {
  if (driver.error) return { tone: 'error', text: driver.error };
  if (state === 'stopping') return { tone: 'info', text: t('capNoticeStopping', { n: driver.stopping ?? 0 }) };
  if (state === 'held') { const r = heldReason(view); return r ? { tone: 'info', text: r } : null; }
  if (state === 'paused') return { tone: 'info', text: [view.reason ? whyText(view) : S.capNoticePaused, driver.resumeBlock ? t('tripBlocked', { reason: driver.resumeBlock }) : ''].filter(Boolean).join(' ') };
  return null;
}

const kindLabel = (k: string): string => (['review', 'sweep', 'assist', 'autopilot'].includes(k) ? actionName(k as 'review') : k.charAt(0).toUpperCase() + k.slice(1));

/** The repo and PR number of a run. */
const prOf = (r: Run): { repo: string; number: number } | undefined => {
  const m = /^([^#]+)#(\d+)$/.exec(r.key);
  const repo = r.repo ?? m?.[1];
  const number = r.number ?? (m ? Number(m[2]) : undefined);
  return repo && number !== undefined ? { repo, number } : undefined;
};

/** One group of sessions: its name and figure, then one line for each repo with its PR numbers in a column of their own. */
function Group({ title, figure, runs, onOpen }: { title: string; figure: string; runs: Run[]; onOpen: (url: string, external: boolean) => void }) {
  const repos = new Map<string, { at: number; prs: Map<number, string> }>();
  for (const r of runs) {
    const p = prOf(r);
    if (!p) continue;
    const g = repos.get(p.repo) ?? { at: 0, prs: new Map() };
    g.at = Math.max(g.at, Date.parse(r.startedAt) || 0);
    g.prs.set(p.number, [kindLabel(r.kind), r.title].filter(Boolean).join(' · '));
    repos.set(p.repo, g);
  }
  const list = [...repos].sort((a, b) => b[1].at - a[1].at);
  return (
    <section className="rx-sesb" aria-label={title}>
      <div className="rx-sesh"><span>{title}</span><span className="rx-m">{figure}</span></div>
      {list.length > 0 && (
        <ul className="rx-sesl">
          {list.map(([repo, g]) => (
            <li key={repo} className="rx-ses">
              <Tooltip relationship="description" content={repo} positioning="above" withArrow><span className="rx-sesr">{repoName(repo)}</span></Tooltip>
              <span className="rx-sesp">
                {[...g.prs].sort((a, b) => a[0] - b[0]).map(([n, tip]) => (
                  <Tooltip key={n} relationship="description" content={tip} positioning="above" withArrow>
                    <Link href={prUrl(`${repo}#${n}`)} onClick={(e: React.MouseEvent) => { e.preventDefault(); onOpen(prUrl(`${repo}#${n}`), e.metaKey || e.ctrlKey || e.shiftKey); }}>{n}</Link>
                  </Tooltip>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the host says while nothing runs: why, when it looks next, and how many wait. @req FR:reactor/sweep-driver/gauge.popover.list */
function Nothing({ view, now }: { view: DriverView; now: number }) {
  const i = view.idle;
  const next = i?.nextCheckAt ? Date.parse(i.nextCheckAt) - now : NaN;
  const lines = [i?.reason ?? S.capNothing, Number.isFinite(next) ? t('capNextCheck', { when: next > 0 ? t('capIn', { age: durText(next) }) : S.capSoon }) : '', typeof i?.queued === 'number' ? t('capQueued', { n: i.queued }) : ''].filter(Boolean);
  return <div className="rx-fe rx-nothing">{lines.map((l) => <p key={l}>{l}</p>)}</div>;
}

/** The state button and its menu. @req FR:reactor/sweep-driver/gauge.popover.state */
function StateMenu({ driver, state, close }: { driver: Driver; state: Exclude<FState, 'off'>; close: () => void }) {
  const { view } = driver;
  const word = S[WORD[state]];
  const stopping = state === 'stopping';
  const item = (key: string, icon: ReactElement, name: string, desc: string, run: () => void, disabled = false) => (
    <MenuItem key={key} icon={icon} disabled={disabled} secondaryContent={undefined} onClick={run}>
      <span className="rx-mi"><span>{name}</span><span className="rx-m rx-mid">{desc}</span></span>
    </MenuItem>
  );
  const resume = item('resume', <Play20Regular />, S.capResume, S.capResumeDesc, () => void driver.setPaused(false), !!driver.resumeBlock && state === 'paused');
  const pause = item('pause', <Pause20Regular />, S.capPause, S.capPauseDesc, () => void driver.setPaused(true));
  const stop = item('stop', <Stop20Regular />, S.capStopSave, S.capStopSaveDesc, () => void driver.stopAndSave(), stopping);
  const check = item('check', <ArrowSync20Regular />, S.capCheckAgain, S.capCheckAgainDesc, () => driver.refresh());
  const items = state === 'running' ? [pause, stop] : state === 'paused' ? [resume, stop] : state === 'held' ? [pause, stop, check] : [resume, stop];
  void view; void close;
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <button type="button" className="rx-capst" data-state={state} aria-label={t('capStateMenu', { state: word })}><StateMark state={state} /><span>{word}</span><ChevronDown16Regular aria-hidden /></button>
      </MenuTrigger>
      <MenuPopover><MenuList>{items}</MenuList></MenuPopover>
    </Menu>
  );
}


/**
 * The Auto-sweep row: its name at the start and its state, as a button with a menu, at the end. The flyout and Settings show it.
 * @req FR:reactor/sweep-driver/gauge.popover.state
 */
export function AutoSweepRow({ driver, onSetup }: { driver: Driver; /** What the owner may do while it is off. */ onSetup?: () => void }) {
  const { view } = driver;
  if (!view) return null;
  const state = stateOf(view, driver.stopping);
  return (
    <div className="rx-capr">
      <span className="rx-capt">{S.capAutoRow}</span>
      {state === 'off'
        ? <span className="rx-capoff"><span className="rx-m" role="status">{S.capOffWord}</span>{onSetup && <Button size="small" appearance="subtle" onClick={onSetup}>{S.capSetupLink}</Button>}</span>
        : <StateMenu driver={driver} state={state} close={() => undefined} />}
    </div>
  );
}

/**
 * The Sweep rail button with its tip, and the popover. The popover shows the Auto-sweep row; a setup panel while it is off; else a band of three meters that opens Monitoring, one notice line, and the local and cloud sessions.
 * It has no on/off switch and never offers Force stop.
 * @req FR:reactor/sweep-driver/gauge.tip
 * @req FR:reactor/sweep-driver/gauge.label
 * @req FR:reactor/sweep-driver/gauge.popover
 * @req FR:reactor/sweep-driver/gauge.popover.switch
 * @req FR:reactor/sweep-driver/gauge.popover.state
 * @req FR:reactor/sweep-driver/gauge.popover.setup
 * @req FR:reactor/sweep-driver/gauge.popover.running
 * @req FR:reactor/sweep-driver/gauge.popover.kpi
 * @req FR:reactor/sweep-driver/gauge.popover.list
 * @req FR:reactor/sweep-driver/gauge.popover.stop
 * @req FR:reactor/sweep-driver/gauge.popover.open
 * @req FR:reactor/sweep-driver/gauge.popover.keys
 * @req FR:reactor/sweep-driver/gauge.popover.usage
 * @req FR:reactor/sweep-driver/gauge.dblclick
 * @req FR:reactor/sweep-driver/gauge.toggle
 * @req FR:reactor/sweep-driver/breaker.page
 * @req FR:reactor/sweep-driver/why.card
 * @req FR:reactor/sweep-driver/why.card.one
 * @req FR:reactor/sweep-driver/why.tip
 */
export function CapacityGauge({ driver, monitoringOn, onMonitoring, onCloseMonitoring, onSettings }: { driver: Driver; monitoringOn?: boolean; onMonitoring: () => void; onCloseMonitoring?: () => void; /** Opens Settings, for a hold by load. */ onSettings?: () => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { view } = driver;
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => (body.current?.querySelector<HTMLElement>('[data-autofocus]') ?? body.current?.querySelector<HTMLElement>('button:not([disabled])') ?? body.current)?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);
  if (!view) return null;
  const active = driver.runs.filter(isActive);
  const local = active.filter((r) => r.backend !== 'cloud' && r.backend !== 'check');
  const cloud = active.filter((r) => r.backend === 'cloud');
  const checks = active.filter((r) => r.backend === 'check');
  const state = stateOf(view, driver.stopping);
  const close = () => { setOpen(false); btn.current?.focus(); };
  const toMonitoring = () => { setOpen(false); onMonitoring(); };
  const note = state === 'off' ? null : notice(driver, view, state);
  const sessions = meterOf(view, 'sessions');
  const openPr = (url: string, external: boolean) => { setOpen(false); if (external) driver.host.open(url, { external: true }); else driver.host.open(url); };
  return (
    <>
      <Tooltip relationship="description" positioning="after" withArrow content={S.capNavTip}>
        <button ref={btn} type="button" className="rx-tile rx-capb" data-tile data-gear data-on={monitoringOn || undefined} tabIndex={-1} aria-haspopup="dialog" aria-expanded={open} aria-label={labelOf(view)}
          onClick={(e) => { if (e.detail >= 2) { toMonitoring(); return; } if (monitoringOn && onCloseMonitoring) { setOpen(false); onCloseMonitoring(); } else setOpen(!open); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); toMonitoring(); } }}>
          {/* The dot says the state in color; the ring glyph and the tip say it in shape and words. @req FR:reactor/sweep-driver/gauge.label */}
          <span className="rx-tg rx-capg"><Ring view={view} /><span className="rx-capdot" data-tone={toneOf(view)} aria-hidden /></span><span className="rx-tl">{railText(view)}</span>
        </button>
      </Tooltip>
      {open && (
        <Pop role="dialog" label={S.capSwitch} className="rx-fly rx-cap" anchor={btn.current} onClose={() => setOpen(false)}>
          <div ref={body} tabIndex={-1} className="rx-capbody">
            <div className="rx-caph"><span className="rx-capt">{S.capSwitch}</span></div>
            <AutoSweepRow driver={driver} />
            {state === 'off'
              ? <>
                  <p className="rx-m rx-capi">{S.capSetupIntro}</p>
                  <AutoSetup host={driver.host} onStart={() => driver.setEnabled(true)} onCancel={close} />
                </>
              : <>
                  <div className="rx-kpib" onClick={toMonitoring}>
                    <div className="rx-kpig">
                      <Kpi kind="servers" meter={meterOf(view, 'servers')} />
                      <Kpi kind="cpu" meter={meterOf(view, 'cpu')} />
                      <Kpi kind="mem" meter={meterOf(view, 'mem')} />
                    </div>
                    <Button className="rx-kpic" appearance="subtle" icon={<ChevronRight20Regular />} aria-label={S.capOpenMon} onClick={(e) => { e.stopPropagation(); toMonitoring(); }} />
                  </div>
                  {note && (
                    <div className="rx-capn" data-tone={note.tone} role={note.tone === 'error' ? 'alert' : 'status'}>
                      <span>{note.text}</span>
                      {view.state === 'waiting' && view.hold === 'check' && <Button size="small" appearance="subtle" onClick={() => void driver.autoRun.setup()}>{S.capSetupLink}</Button>}
                      {view.state === 'waiting' && view.hold === 'load' && onSettings && <Button size="small" appearance="subtle" onClick={() => { setOpen(false); onSettings(); }}>{S.whyLimits}</Button>}
                    </div>
                  )}
                  <Group title={S.capLocal} figure={sessions ? t('capNOfMax', { n: sessions.used, max: sessions.limit }) : String(local.length)} runs={local} onOpen={openPr} />
                  <Group title={S.capCloud} figure={String(cloud.length)} runs={cloud} onOpen={openPr} />
                  {checks.length > 0 && <Group title={S.capChecks} figure={String(checks.length)} runs={checks} onOpen={openPr} />}
                  {active.length === 0 && state === 'running' && <Nothing view={view} now={driver.now()} />}
                </>}
          </div>
        </Pop>
      )}
      {driver.autoRun.sheet}
    </>
  );
}
