/**
 * The capacity ring in the rail footer, and the popover it opens.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { ArrowSync20Regular, Button, ChevronDown16Regular, ChevronRight20Regular, ErrorCircle12Filled, InfoLabel, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Pause12Filled, Pause20Regular, Play20Regular, Spinner, Stop20Regular, Tooltip, Warning12Filled } from './genesis';
import { AutoSetup } from './autoRun';
import { causesOf } from './UsageBlock';
import { consumerName, fillOf, heldReason, isActive, labelOf, meterOf, meterTone, prUrl, railText, tipOf, toneOf, whyText, type Cause, type DriverView, type Meter, type MeterKind, type Run } from './capacity';
import { repoName } from './board';
import type { Driver } from './driver';
import { Pop } from './pop';
import { S, actionName, t } from './strings';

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
      {(tone === 'ok' || tone === 'warn' || tone === 'over') && <circle className="rx-ring-f" cx="10" cy="10" r={R} fill="none" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${f * C} ${C}`} transform="rotate(-90 10 10)" />}
      {(tone === 'paused' || tone === 'held') && <g className="rx-ring-p"><rect x="7.25" y="6.5" width="1.9" height="7" rx=".5" /><rect x="10.85" y="6.5" width="1.9" height="7" rx=".5" /></g>}
      {tone === 'over' && <circle className="rx-ring-d" cx="10" cy="10" r="1.6" />}
    </svg>
  );
}

type FState = 'off' | 'running' | 'paused' | 'held' | 'stopping';

const NAMES: Record<MeterKind, 'monMeterSessions' | 'monMeterServers' | 'monMeterCpu' | 'monMeterMem'> = { sessions: 'monMeterSessions', servers: 'monMeterServers', cpu: 'monMeterCpu', mem: 'monMeterMem' };
const INFO: Record<MeterKind, 'capInfoSessions' | 'capInfoServers' | 'capInfoCpu' | 'capInfoMem'> = { sessions: 'capInfoSessions', servers: 'capInfoServers', cpu: 'capInfoCpu', mem: 'capInfoMem' };

/** The state of the flyout: off, running, paused, held, or stopping. */
const stateOf = (view: DriverView, stopping: number | null): FState => (!view.enabled || view.state === 'off' ? 'off' : stopping !== null ? 'stopping' : view.state === 'paused' ? 'paused' : view.state === 'waiting' ? 'held' : 'running');
const WORD: Record<Exclude<FState, 'off'>, 'capRunning' | 'capPausedWord' | 'capHeldShort' | 'capStoppingWord'> = { running: 'capRunning', paused: 'capPausedWord', held: 'capHeldShort', stopping: 'capStoppingWord' };

/** The dot or glyph of a state. */
function StateMark({ state }: { state: Exclude<FState, 'off'> }) {
  if (state === 'paused') return <Pause12Filled className="rx-capsg" aria-hidden />;
  if (state === 'stopping') return <Spinner size="extra-tiny" aria-hidden />;
  return <span className="rx-capsd" data-state={state} aria-hidden />;
}

/** The names of the top consumers of a cause, at most three. */
const topNames = (c?: Cause): string => (c?.usage?.ok ? c.usage[c.kind as 'cpu' | 'mem'] ?? [] : []).slice(0, 3).map(consumerName).join(', ');

/**
 * One meter of the band: label with its info, value, and the limit, in a `role=meter`.
 * @req FR:reactor/sweep-driver/gauge.popover.kpi
 */
function Kpi({ kind, meter, outside }: { kind: MeterKind; meter: Meter | undefined; outside: number }) {
  const name = S[NAMES[kind]];
  const pct = kind === 'cpu' || kind === 'mem';
  const used = meter?.used ?? 0;
  const limit = meter?.limit ?? 0;
  const tone = meter ? meterTone(meter) : 'ok';
  const value = pct ? `${Math.round(used)}%` : String(used);
  const lim = pct ? `${Math.round(limit)}%` : String(limit);
  const text = pct ? t('capMeterText', { used: value, limit: lim }) : outside > 0 ? t('capMeterOutside', { used, limit, n: outside }) : t('capMeterText', { used, limit });
  const word = tone === 'over' ? S.capOverLimit : tone === 'warn' ? S.capNear : '';
  return (
    <div className="rx-kpi" role="meter" data-tone={tone} aria-label={name} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} aria-valuetext={word ? `${text}, ${word}` : text}>
      <div className="rx-kpil"><InfoLabel info={S[INFO[kind]]} label={t('capAbout', { name })}>{name}</InfoLabel></div>
      <div className="rx-kpiv">{value}{tone === 'warn' && <Warning12Filled aria-hidden />}{tone === 'over' && <ErrorCircle12Filled aria-hidden />}</div>
      <div className="rx-kpis rx-m">{t('capOfLimit', { limit: lim })}</div>
      {!pct && outside > 0 && <div className="rx-kpis rx-m">{t('capOutside', { n: outside })}</div>}
    </div>
  );
}

/** The notice of the flyout, by priority: the error, CPU or memory pressure, the hold reason, the pause. */
function notice(driver: Driver, view: DriverView, state: FState): { tone: 'error' | 'warn' | 'info'; text: string } | null {
  if (driver.error) return { tone: 'error', text: driver.error };
  // The meters say the pressure; the host cause stands in when a meter has no tone yet.
  const press = (['cpu', 'mem'] as const).flatMap((k) => {
    const m = meterOf(view, k);
    const c = causesOf(view).find((x) => x.kind === k);
    const tone = m ? meterTone(m) : 'ok';
    const level = tone !== 'ok' ? tone : c ? (c.level === 'over' ? 'over' : 'warn') : 'ok';
    return level === 'ok' ? [] : [{ kind: k, level, limit: m?.limit ?? c!.limit, ratio: m && m.limit > 0 ? m.used / m.limit : 0, c }];
  }).sort((a, b) => (b.level === 'over' ? 1 : 0) - (a.level === 'over' ? 1 : 0) || b.ratio - a.ratio)[0];
  if (press) {
    const names = topNames(press.c);
    const top = names ? t('capTop', { causes: names }) : '';
    const name = S[NAMES[press.kind]];
    const limit = Math.round(press.limit);
    return press.level === 'over' ? { tone: 'error', text: t('capNoticeOver', { name, limit, top }) } : { tone: 'warn', text: t('capNoticeNear', { name, limit, top }) };
  }
  if (state === 'stopping') return { tone: 'info', text: t('capNoticeStopping', { n: driver.stopping ?? 0 }) };
  if (state === 'held') { const r = heldReason(view); return r ? { tone: 'info', text: r } : null; }
  if (state === 'paused') return { tone: 'info', text: [view.reason ? whyText(view) : S.capNoticePaused, driver.resumeBlock ? t('tripBlocked', { reason: driver.resumeBlock }) : ''].filter(Boolean).join(' ') };
  return null;
}

/** The kinds in the order of the list; any other kind follows. */
const KIND_ORDER = ['sweep', 'review', 'update', 'assist', 'autopilot'];
const kindLabel = (k: string): string => (['review', 'sweep', 'assist', 'autopilot'].includes(k) ? actionName(k as 'review') : k.charAt(0).toUpperCase() + k.slice(1));

/** The repo and PR number of a run. */
const prOf = (r: Run): { repo: string; number: number } | undefined => {
  const m = /^([^#]+)#(\d+)$/.exec(r.key);
  const repo = r.repo ?? m?.[1];
  const number = r.number ?? (m ? Number(m[2]) : undefined);
  return repo && number !== undefined ? { repo, number } : undefined;
};

/**
 * The active sessions by repo, then by action, with the PR numbers as links.
 * @req FR:reactor/sweep-driver/gauge.popover.list
 */
function Sessions({ runs, onOpen }: { runs: Run[]; onOpen: (url: string, external: boolean) => void }) {
  const groups = new Map<string, { at: number; kinds: Map<string, Map<number, string | undefined>> }>();
  for (const r of runs) {
    const p = prOf(r);
    if (!p) continue;
    const g = groups.get(p.repo) ?? { at: 0, kinds: new Map() };
    g.at = Math.max(g.at, Date.parse(r.startedAt) || 0);
    const k = g.kinds.get(r.kind) ?? new Map();
    k.set(p.number, r.title);
    g.kinds.set(r.kind, k);
    groups.set(p.repo, g);
  }
  const repos = [...groups].sort((a, b) => b[1].at - a[1].at);
  return (
    <section className="rx-sesb" aria-label={S.capActive}>
      <div className="rx-sesh"><span>{S.capActive}</span><span className="rx-m">{runs.length}</span></div>
      {repos.length === 0
        ? <p className="rx-fe">{S.capNoSessions}</p>
        : <ul className="rx-sesl">
            {repos.map(([repo, g]) => (
              <li key={repo} className="rx-ses">
                <Tooltip relationship="description" content={repo} positioning="above" withArrow><span className="rx-sesr">{repoName(repo)}</span></Tooltip>
                {[...g.kinds].sort((a, b) => (KIND_ORDER.indexOf(a[0]) + 1 || 99) - (KIND_ORDER.indexOf(b[0]) + 1 || 99)).map(([kind, prs]) => (
                  <div key={kind} className="rx-sesk">
                    <span className="rx-m rx-sesa">{kindLabel(kind)}</span>
                    <span className="rx-sesp">
                      {[...prs].sort((a, b) => a[0] - b[0]).map(([n, title]) => (
                        <Tooltip key={n} relationship="description" content={title ?? `#${n}`} positioning="above" withArrow>
                          <Link href={prUrl(`${repo}#${n}`)} onClick={(e: React.MouseEvent) => { e.preventDefault(); onOpen(prUrl(`${repo}#${n}`), e.metaKey || e.ctrlKey || e.shiftKey); }}>#{n}</Link>
                        </Tooltip>
                      ))}
                    </span>
                  </div>
                ))}
              </li>
            ))}
          </ul>}
    </section>
  );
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
 * The ring in a button with its tip, and the popover. It shows the real Auto-sweep state: a setup panel while not set up; else a header with the state menu, a band of four meters with the way to Monitoring,
 * one notice line, and the active sessions. It has no on/off switch and never offers Force stop.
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
  // The focus goes to the state button, else to the popover.
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => (body.current?.querySelector<HTMLElement>('[data-autofocus]') ?? body.current?.querySelector<HTMLElement>('button:not([disabled])') ?? body.current)?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);
  if (!view) return null;
  const active = driver.runs.filter(isActive);
  const state = stateOf(view, driver.stopping);
  const close = () => { setOpen(false); btn.current?.focus(); };
  const toMonitoring = () => { setOpen(false); onMonitoring(); };
  const note = state === 'off' ? null : notice(driver, view, state);
  const outside = (list?: { owner: string }[]) => (list ?? []).filter((x) => x.owner === 'outside').length;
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
            <div className="rx-caph">
              <span className="rx-capt">{S.capSwitch}</span>
              {state === 'off' ? <span className="rx-m" role="status">{S.capOffWord}</span> : <StateMenu driver={driver} state={state} close={close} />}
            </div>
            {state === 'off'
              ? <>
                  <p className="rx-m rx-capi">{S.capSetupIntro}</p>
                  <AutoSetup host={driver.host} onStart={() => driver.setEnabled(true)} onCancel={close} />
                </>
              : <>
                  <div className="rx-kpib">
                    <div className="rx-kpig">
                      <Kpi kind="sessions" meter={meterOf(view, 'sessions')} outside={outside(view.sessions)} />
                      <Kpi kind="servers" meter={meterOf(view, 'servers')} outside={outside(view.servers)} />
                      <Kpi kind="cpu" meter={meterOf(view, 'cpu')} outside={0} />
                      <Kpi kind="mem" meter={meterOf(view, 'mem')} outside={0} />
                    </div>
                    <Tooltip relationship="label" content={S.capOpenMon} positioning="above" withArrow>
                      <Button className="rx-kpic" appearance="subtle" icon={<ChevronRight20Regular />} aria-label={S.capOpenMon} onClick={toMonitoring} />
                    </Tooltip>
                  </div>
                  {note && (
                    <div className="rx-capn" data-tone={note.tone} role={note.tone === 'error' ? 'alert' : 'status'}>
                      <span>{note.text}</span>
                      {view.state === 'waiting' && view.hold === 'check' && <Button size="small" appearance="subtle" onClick={() => void driver.autoRun.setup()}>{S.capSetupLink}</Button>}
                      {view.state === 'waiting' && view.hold === 'load' && onSettings && <Button size="small" appearance="subtle" onClick={() => { setOpen(false); onSettings(); }}>{S.whyLimits}</Button>}
                    </div>
                  )}
                  <Sessions runs={active} onOpen={(url, external) => { setOpen(false); if (external) driver.host.open(url, { external: true }); else driver.host.open(url); }} />
                </>}
          </div>
        </Pop>
      )}
      {driver.autoRun.sheet}
    </>
  );
}
