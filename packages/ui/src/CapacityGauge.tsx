/**
 * The capacity ring in the rail footer, and the popover it opens.
 */
import { askConfirm } from './confirmPopover';
import { menuPlace } from './menuPlace';
import { useFlyoutRoot } from './flyout';
import { cloneElement, useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { causesOf, runCauseAction, visibleCauses, DISK_TILE, type Cause, type CauseAction, type Here } from './sweepCause';
import { Callout, CalloutAction, calloutTone } from './callout';
import { requestHighlight } from './highlight';
import { Popover, PopoverSurface, PopoverTrigger, ErrorCircle16Regular, ArrowClockwise20Regular, ArrowSync20Regular, Person20Regular, Button, Settings20Regular, ChevronDown16Regular, ChevronRight20Regular, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Pause12Filled, Pause20Regular, Play20Regular, Spinner, Stop20Regular, Tooltip } from './genesis';
import { AutoSetup } from './autoRun';
import { type LiveServer, statusOf, quotaCritical, durText, fillOf, heldReason, isActive, labelOf, badgeOf, queueTotals, meterOf, meterTone, otherOf, prUrl, railText, tipOf, toneOf, whyText, type DriverView, type Meter, type MeterKind, type Run } from './capacity';
import { prRef } from '@xerilium/catalyst-queue/prRef';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { AUTO_MIN_DEFAULT } from '@xerilium/catalyst-queue/settings';
import { repoName } from './board';
import { serverOf } from './rows';
import type { Driver, Server } from './driver';
import { StopServer, serverKind } from './serverContext';
import { FlyRow, FlySection } from './flySection';
import { Pop } from './pop';
import { ErrorFlyout } from './errorReport';
import { linkOpen } from './links';
import { StatusIcon } from './statusIcon';
import { S, actionName, ageText, t } from './strings';

const R = 8;
const C = 2 * Math.PI * R;

/**
 * The glyphs of the ring, each as the points of its outline in the 20-unit ring. Each is about 40% of the ring (about half of its inside), centered on the ring (the triangle sits a little low, as its weight is at the base), and clear of the ring stroke.
 * @req FR:reactor/sweep-driver/gauge.ring.glyph
 */
const GLYPHS = {
  pause: { pts: [[7.6, 6.5], [12.4, 13.5]] },
} as const;
/** The measure of a glyph: its largest side as a share of the ring, its center, and the space between its farthest point and the inside of the ring stroke. */
export const glyphFit = (icon: keyof typeof GLYPHS) => {
  const g = GLYPHS[icon];
  const xs = g.pts.map((p) => p[0]), ys = g.pts.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  const far = Math.max(...g.pts.map(([x, y]) => Math.hypot(x - 10, y - 10)));
  return { fit: Math.round((Math.max(w, h) / 18) * 100) / 100, cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, clear: Math.round(((R - 1) - far) * 100) / 100 };
};
const glyphAttrs = (icon: keyof typeof GLYPHS) => { const m = glyphFit(icon); return { 'data-icon': icon, 'data-fit': m.fit, 'data-cy': m.cy, 'data-clear': m.clear }; };
/** The glyph shape of the ring, drawn in its 20-unit box. */
function GlyphShape({ icon }: { icon: 'pause' }) {
  return (
    <g className="rx-ring-p" {...glyphAttrs(icon)}>
      <rect x="7.6" y="6.5" width="1.8" height="7" rx=".5" /><rect x="10.6" y="6.5" width="1.8" height="7" rx=".5" />
    </g>
  );
}

/** The ring glyph alone, for a banner: the same shape, cropped and sized for text. @req FR:reactor/sweep-driver/status.quota.severity */
export function GlyphIcon({ icon }: { icon: 'error' | 'warn' }) {
  return <StatusIcon tone={icon === 'warn' ? 'warning' : 'critical'} />;
}

/**
 * The banner of the Sweep state: a solid tinted bar with an icon, the one-line reason of the most severe cause, and its action.
 * The action sits at the end of the line when it fits, else alone at the start of the next line. No action shows for a cause the owner cannot fix.
 * @req FR:reactor/sweep-driver/status.banner
 * @req FR:reactor/sweep-driver/status.banner.cta
 * @req FR:reactor/sweep-driver/status.banner.more
 */
export function SweepBanner({ causes: all, onAction, extra, here }: { causes: Cause[]; onAction: (a: CauseAction) => void; /** Where the owner is: an action that would point there hides. @req FR:reactor/sweep-driver/status.banner.target */ here?: Here; /** More buttons of the top cause, after its own. */ extra?: ReactNode }) {
  const [more, setMore] = useState(false);
  const causes = visibleCauses(all, here);
  const top = causes[0];
  if (!top) return null;
  return (
    <Callout tone={calloutTone(top.tone)} data-cause={top.id}>
      <GlyphIcon icon={top.tone} />
      <span className="rx-sbt">{top.text}</span>
      {top.cta && <CalloutAction onClick={() => onAction(top.cta!.action)}>{top.cta.label}</CalloutAction>}
      {top.cta2 && <CalloutAction secondary onClick={() => onAction(top.cta2!.action)}>{top.cta2.label}</CalloutAction>}
      {extra}
      {causes.length > 1 && <Button size="small" appearance="subtle" className="rx-sbm" aria-haspopup="dialog" onClick={() => setMore(true)}>{t('causeMore', { n: causes.length - 1 })}</Button>}
      {more && (
        <ErrorFlyout open onClose={() => setMore(false)} title={S.causeMoreTitle} what={S.causeMoreTitle}>
          <ul className="rx-sbl">{causes.map((c) => <li key={c.id} data-tone={c.tone}><GlyphIcon icon={c.tone} /><span>{c.text}</span>{c.cta && <Button size="small" appearance="subtle" onClick={() => { setMore(false); onAction(c.cta!.action); }}>{c.cta.label}</Button>}{c.cta2 && <Button size="small" appearance="subtle" onClick={() => { setMore(false); onAction(c.cta2!.action); }}>{c.cta2.label}</Button>}</li>)}</ul>
        </ErrorFlyout>
      )}
    </Callout>
  );
}

const MAX_SEG = 12;

/**
 * The ring: one segment for each session the limit allows, lit in order from the first for each session that runs, in the one color of the state; the extra non-AI slot is the next segment, lit only when every session slot is; a dashed track when off; a pause glyph when paused or held.
 * The color is the pressure of CPU and memory.
 * @req FR:reactor/sweep-driver/gauge.ring
 * @req FR:reactor/sweep-driver/gauge.ring.tone
 * @req FR:reactor/sweep-driver/gauge.ring.state
 * @req FR:reactor/sweep-driver/gauge.ring.glyph
 * @req FR:reactor/sweep-driver/status.defaults.icon
 * @req FR:reactor/sweep-driver/status.defaults.count
 */
export function Ring({ view }: { view: DriverView }) {
  const status = statusOf(view);
  const tone = status.tone;
  const m = meterOf(view, 'sessions');
  const n = Math.min(MAX_SEG, Math.max(1, Math.round(m?.limit ?? 1)));
  const on = Math.min(n, Math.max(0, Math.round(m ? (m.limit > MAX_SEG ? (m.used / m.limit) * n : m.used) : 0)));
  // The other-actions segment exists only while a non-AI action runs, set apart by a wider gap. @req FR:reactor/sweep-driver/gauge.ring.other
  const other = otherOf(view);
  const slots = n + (other > 0 ? 1 : 0);
  const gap = slots > 1 ? 2 : 0;
  const apart = other > 0 ? 2 : 0;
  const len = (C - gap * slots - apart) / slots;
  const seg = (i: number) => ({ strokeDasharray: `${len} ${C - len}`, transform: `rotate(${-90 + ((i * (len + gap) + (i >= n ? apart : 0)) / C) * 360 + (gap / C) * 180} 10 10)` });
  const oseg = seg(n);
  return (
    <span className="rx-ringw" data-tone={tone}>
    <svg className="rx-ring" data-tone={tone} width="20" height="20" viewBox="0 0 20 20" aria-hidden focusable="false">
      {tone === 'off'
        ? <circle className="rx-ring-t" cx="10" cy="10" r={R} fill="none" strokeWidth="2" strokeDasharray="2.5 2.5" />
        : <>
            {Array.from({ length: n }, (_, i) => <circle key={i} className={i < on ? 'rx-ring-f' : 'rx-ring-t'} cx="10" cy="10" r={R} fill="none" strokeWidth="2" {...seg(i)} />)}
            {other > 0 && <circle className={`rx-ring-o ${on >= n ? 'rx-ring-f' : 'rx-ring-t'}`} cx="10" cy="10" r={R} fill="none" strokeWidth="2" {...oseg} />}
          </>}
      {status.icon === 'pause' && <GlyphShape icon='pause' />}
    </svg>
    {/* The warning and critical mark is the status icon, centered in the ring by flex. @req FR:reactor/sweep-driver/gauge.ring.glyph */}
    {(status.icon === 'error' || status.icon === 'warn') && <span className="rx-ringsi"><StatusIcon tone={status.icon === 'warn' ? 'warning' : 'critical'} /></span>}
    </span>
  );
}

type FState = 'off' | 'running' | 'paused' | 'stopping';

const NAMES: Record<MeterKind, 'monMeterSessions' | 'monMeterServers' | 'monMeterCpu' | 'monMeterMem'> = { sessions: 'monMeterSessions', servers: 'monMeterServers', cpu: 'monMeterCpu', mem: 'monMeterMem' };

/** The state of the flyout: off, running, paused, held, or stopping. */
const stateOf = (view: DriverView, stopping: number | null): FState => (!view.enabled || view.state === 'off' ? 'off' : stopping != null ? 'stopping' : view.state === 'paused' ? 'paused' : 'running');
const WORD: Record<Exclude<FState, 'off'>, 'capRunning' | 'capPausedWord' | 'capStoppingWord'> = { running: 'capRunning', paused: 'capPausedWord', stopping: 'capStoppingWord' };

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
function notice(driver: Driver, view: DriverView, state: FState): { tone: 'error' | 'warn' | 'info'; text: string } | null {
  if (driver.error) return { tone: 'error', text: driver.error };
  if (state === 'stopping') return { tone: 'info', text: t('capNoticeStopping', { n: driver.stopping ?? 0 }) };
  // The GitHub quota says so in a banner, with when it resets. A capacity cause or a sign-in adds no line. @req FR:reactor/sweep-driver/status.quota
  // The paused block names why Resume does not work. The causes show in the banner. @req FR:reactor/sweep-driver/status.banner
  if (state === 'paused' && driver.resumeBlock) return { tone: 'info', text: t('tripBlocked', { reason: driver.resumeBlock }) };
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
    <FlySection title={title} figure={figure}>
      {list.length > 0 && (
        <ul className="rx-sesl">
          {list.map(([repo, g]) => (
            <li key={repo} className="rx-ses">
              <Tooltip relationship="description" content={repo} positioning="above" withArrow><span className="rx-sesr">{repoName(repo)}</span></Tooltip>
              <span className="rx-sesp">
                {[...g.prs].sort((a, b) => a[0] - b[0]).map(([n, tip]) => (
                  <Tooltip key={n} relationship="description" content={tip} positioning="above" withArrow>
                    <Link href={prUrl(`${repo}#${n}`)} {...linkOpen(prUrl(`${repo}#${n}`), (u, o) => onOpen(u, !!o?.external))}>{n}</Link>
                  </Tooltip>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </FlySection>
  );
}

/** The state button and its menu. @req FR:reactor/sweep-driver/gauge.popover.state */
/**
 * The cause of a yellow or red state, as an icon button at the start of the state button. Its popover holds the one line and the action of the cause.
 * @req FR:reactor/sweep-driver/status.banner.icon
 */
function CauseButton({ cause, onAction }: { cause: Cause; onAction?: (a: CauseAction) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={(_, d) => setOpen(d.open)} positioning="below-end" withArrow>
      <Tooltip relationship="label" content={cause.text} positioning="above" withArrow>
        <PopoverTrigger disableButtonEnhancement>
          <Button className="rx-tbb rx-causeb" appearance="subtle" data-tone={cause.tone} icon={<GlyphIcon icon={cause.tone} />} />
        </PopoverTrigger>
      </Tooltip>
      <PopoverSurface role="dialog" aria-label={cause.text} className="rx-causep">
        <span data-tone={cause.tone}>{cause.text}</span>
        {cause.cta && onAction && <Button size="small" appearance="primary" onClick={() => { setOpen(false); onAction(cause.cta!.action); }}>{cause.cta.label}</Button>}
      </PopoverSurface>
    </Popover>
  );
}

// @req FR:reactor/sweep-driver/status.defaults.state
function StateMenu({ driver, state, close, mark = true, onSettings, onCause }: { driver: Driver; state: FState; close: () => void; /** False in the flyout, where the color of the control says the state. */ mark?: boolean; /** Runs the action of the cause. */ onCause?: (a: CauseAction) => void; /** Opens Settings > Sweep from the menu. @req FR:reactor/sweep-driver/gauge.popover.auto */ onSettings?: () => void }) {
  const { view } = driver;
  const word = state === 'off' ? S.capDisabled : S[WORD[state]];
  const why = view && state !== 'off' ? causesOf(view)[0] : undefined;
  const stopping = state === 'stopping';
  // The text of an item is its name; the hover balloon explains it. @req FR:reactor/sweep-driver/gauge.popover.auto
  const item = (key: string, icon: ReactElement, name: string, desc: string, run: () => void, disabled = false) => (
    <Tooltip key={key} relationship="description" content={desc} positioning="after" withArrow>
      <MenuItem icon={icon} disabled={disabled} onClick={run}>{name}</MenuItem>
    </Tooltip>
  );
  // Commands the status cannot run are off; Run now is never held back by a limit. @req FR:reactor/sweep-driver/status.menu
  const st = view ? statusOf(view) : undefined;
  const locked = !!st?.signIn;
  const noStart = locked || st?.setup === 'partial';
  const resume = item('resume', <Play20Regular />, S.capResume, S.capResumeDesc, () => void driver.setPaused(false), (!!driver.resumeBlock && state === 'paused') || noStart);
  const pause = item('pause', <Pause20Regular />, S.capPause, S.capPauseDesc, () => void driver.setPaused(true));
  // While a sweep or a run works, the first choice ends nothing by force: it finishes what started, then stops. @req FR:reactor/sweep-driver/stop.finish
  const finish = item('finish', <Stop20Regular />, S.capStopFinish, S.capStopFinishDesc, () => void driver.stopFinish(), stopping);
  const stop = item('stop', <Stop20Regular />, S.capStopSave, S.capStopSaveDesc, () => void driver.stopAndSave(), stopping);
  const start = item('start', <Play20Regular />, S.capStart, S.capStartDesc, () => void driver.setEnabled(true), noStart);
  const check = item('check', <ArrowSync20Regular />, state === 'off' ? S.capRunOnce : S.capRunNow, S.capRunNowDesc, () => void driver.sweepNow(), locked);
  // Rebuild queue asks first: it clears the marks and reads every PR once. @req FR:reactor/sweep-driver/rebuild
  const rebuild = driver.rebuildQueue ? [item('rebuild', <ArrowClockwise20Regular />, S.capRebuild, S.capRebuildDesc, () => { void (async () => { const ask = { message: S.capRebuild, detail: S.capRebuildAsk, confirm: S.capRebuild, cancel: S.approveCancel }; const ok = await askConfirm(ask); if (ok) await driver.rebuildQueue!(); })(); }, locked)] : [];
  const root = useFlyoutRoot();
  const menuOf = (list: ReactElement[]) => (
    <>
    {/* Not in the flyout: its banner already says the cause. */}
    {why && mark && <CauseButton cause={why} onAction={onCause} />}
    <Menu mountNode={root} positioning={menuPlace(root, 'below', 'start')}>
      <MenuTrigger disableButtonEnhancement>
        <button type="button" className="rx-capst" data-state={state} data-tone={driver.view ? toneOf(driver.view) : undefined} aria-label={t('capStateMenu', { state: word })} {...(why ? { title: why.text } : {})}>{mark && state !== 'off' && <StateMark state={state} />}<span>{word}</span><ChevronDown16Regular aria-hidden /></button>
      </MenuTrigger>
      <MenuPopover><MenuList>{list}</MenuList></MenuPopover>
    </Menu>
    </>
  );
  const settings = onSettings ? [item('settings', <Settings20Regular />, S.capSettings, S.capSettingsDesc, () => { close(); onSettings(); })] : [];
  // Work first, then the run state from the softest stop to the hardest, and Settings last. @req FR:reactor/sweep-driver/status.menu
  const control = state === 'running' ? [pause, finish, stop] : state === 'paused' || state === 'stopping' ? [resume, finish, stop] : [start];
  return menuOf([check, ...rebuild, ...control, ...settings]);
}

/** A filled pie of the share left, with no numbers. @req FR:reactor/sweep-driver/gauge.popover.pie */
function Pie({ left, state }: { left: number; state: 'off' | 'running' | 'paused' }) {
  const a = 2 * Math.PI * left;
  const x = 10 + 8 * Math.sin(a);
  const y = 10 - 8 * Math.cos(a);
  return (
    <svg className="rx-pie" width="16" height="16" viewBox="0 0 20 20" data-state={state} data-left={String(Math.round(left * 100) / 100)} aria-hidden focusable="false">
      <circle className="rx-pie-t" cx="10" cy="10" r="8" />
      {left >= 1 ? <circle className="rx-pie-f" cx="10" cy="10" r="8" /> : left > 0 ? <path className="rx-pie-f" d={`M10 10 L10 2 A8 8 0 ${left > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z`} /> : null}
    </svg>
  );
}

/**
 * The Auto-sweep control at the end of the header line: an Auto segment with a pie, and the state segment with its menu.
 * @req FR:reactor/sweep-driver/gauge.popover.auto
 * @req FR:reactor/sweep-driver/gauge.popover.pie
 * @req FR:reactor/sweep-driver/status.defaults.label
 */
function AutoSeg({ driver, state, onSettings, onCause }: { driver: Driver; state: FState; onSettings?: () => void; onCause?: (a: CauseAction) => void }) {
  const { view } = driver;
  const idle = view?.idle;
  const sw = view?.flyout?.sweep;
  const at = sw?.nextAt ?? idle?.nextCheckAt;
  const next = at ? Date.parse(at) - driver.now() : NaN;
  const total = sw?.intervalMs ?? idle?.intervalMs ?? AUTO_MIN_DEFAULT * 60_000;
  const left = state === 'off' || !Number.isFinite(next) ? 0 : Math.min(1, Math.max(0, next / total));
  const tip = Number.isFinite(next) && state !== 'off' ? t('capPieTip', { age: next > 0 ? durText(next) : S.capSoon }) : S.capPieNone;
  const kind = state === 'off' ? 'off' : state === 'paused' ? 'paused' : 'running';
  const st = view ? statusOf(view) : undefined;
  // The state segment is a button when the sign-in is needed while it runs, or first run; a full setup block shows its required action. @req FR:reactor/sweep-driver/status.auto
  const signInBtn = !!st?.signIn && (state === 'running' || (state === 'off' && st.signIn === 'none'));
  const setupBtn = !signInBtn && st?.setup === 'full' && state === 'running';
  return (
    <div className="rx-aseg" data-state={signInBtn || (st?.icon === 'error' && state === 'running') ? 'error' : kind}>
      <Tooltip relationship="description" content={tip} positioning="below" withArrow>
        <span className="rx-asa" role="status" tabIndex={0}>{driver.sweeping ? <><span>{S.capSweeping}</span><Spinner size="extra-tiny" /></> : <><span>{S.capAuto}</span>{kind === 'running' && <Pie left={left} state={kind} />}</>}</span>
      </Tooltip>
      {signInBtn
        ? <Button className="rx-asb" size="small" appearance="primary" data-appearance="primary" disabled={!!view?.signingIn} icon={view?.signingIn ? <Spinner size="extra-tiny" /> : undefined} onClick={() => void driver.setPaused(false)}>{S.capSignIn}</Button>
        : setupBtn
          ? <Button className="rx-asb" size="small" appearance="primary" data-appearance="primary" onClick={() => onSettings?.()}>{view?.block?.label ?? S.capSetupLink}</Button>
          : <StateMenu driver={driver} state={state === 'off' ? 'off' : state} close={() => undefined} mark={false} onSettings={onSettings} onCause={onCause} />}
    </div>
  );
}

/**
 * The sweep in the Quick actions area while no check runs: the repos checked so far, else the last result.
 * @req FR:reactor/sweep-driver/sweep.run.show
 * @req FR:reactor/sweep-driver/sweep.run.last
 */
function SweepStatus({ run, sweeping, now }: { run?: NonNullable<DriverView['flyout']>['sweepRun']; sweeping: boolean; now: number }) {
  const text = sweeping
    ? (run?.status ?? (run?.running && run.total ? t('capChecking', { checked: run.checked ?? 0, total: run.total }) : S.capSweeping))
    : '';
  if (!text) return null;
  return (
    <FlySection title={S.capChecks}>
      <p className="rx-m rx-swst" role="status">{sweeping && <Spinner size="extra-tiny" />}<span title={text}>{text}</span></p>
    </FlySection>
  );
}

/** One running test server: the friendly repo, the PR, the title, the tests, and the link to it. @req FR:reactor/sweep-driver/gauge.popover.servers */
/**
 * The PRs Tori works on now, in the style of Sessions and Servers. It shows nowhere else: no group, row, or mark of the list.
 * @req FR:reactor/sweep-driver/gauge.popover.tori
 */
function ToriList({ list, onOpen }: { list: QueueRow[]; onOpen: (url: string) => void }) {
  if (list.length === 0) return null;
  return (
    <FlySection title={S.capTori} figure={list.length} className="rx-tori">
      <ul className="rx-sesl">
        {list.map((r) => (
          <FlyRow key={`${r.repo}#${r.number}`} main={<span className="rx-srvm" title={r.repo}>
            {repoName(r.repo)}{' '}<Link href={r.url} {...linkOpen(r.url, () => onOpen(r.url))}>{r.number}</Link>{r.detail?.tori?.what ? `: ${r.detail.tori.what}` : ''}
          </span>} />
        ))}
      </ul>
    </FlySection>
  );
}

function Servers({ list, ctx, driver, onOpen, onMonitoring }: { /** The host server of each PR, for its kind, address, and Stop. @req FR:reactor/sweep-driver/servers.context */ ctx: Map<string, Server>; driver: Driver; list: LiveServer[]; onOpen: (r: LiveServer, options?: { external?: boolean }) => void; /** Opens Monitoring at the Activity tab. */ onMonitoring: () => void }) {
  if (list.length === 0) return null;
  return (
    <FlySection title={S.capServers} figure={list.length} className="rx-srvs" head={<button type="button" className="rx-sesht" aria-label={S.capOpenServers} onClick={onMonitoring}>{S.capServers}</button>} onClick={(e) => { if (!(e.target as Element).closest("a, button")) onMonitoring(); }}>
      <ul className="rx-sesl">
        {list.map((r) => {
          const h = ctx.get(r.key.toLowerCase());
          return (
            <FlyRow key={r.key}
              main={<span className="rx-srvm" title={r.repo}>
                {r.name}{' '}
                {r.url && r.number ? <Link href={r.url} {...linkOpen(r.url, (_u, o) => onOpen(r, o))}>{r.number}</Link> : r.number ? r.number : null}
                {r.number && r.title ? `: ${r.title}` : ''}
              </span>}
              note={<>{r.tests ? (r.tests === 1 ? S.capTestsOne : t('capTests', { n: r.tests })) : ''}{h ? <> {serverKind(h)}{h.port !== undefined ? ` :${h.port}` : ''}</> : null}</>}
              stop={h ? <StopServer s={h} driver={driver} /> : undefined}
              chevron={<Button className="rx-srvc" size="small" appearance="subtle" icon={<ChevronRight20Regular />} aria-label={S.capOpenServers} onClick={(e) => { e.stopPropagation(); onMonitoring(); }} />} />
          );
        })}
      </ul>
    </FlySection>
  );
}

/**
 * The Auto-sweep row: its name at the start and its state, as a button with a menu, at the end. The flyout and Settings show it.
 * @req FR:reactor/sweep-driver/gauge.popover.state
 */
export function AutoSweepRow({ driver, onSetup, onCause, inline = false }: { driver: Driver; /** Runs the action of the cause. */ onCause?: (a: CauseAction) => void; /** What the owner may do while it is off. */ onSetup?: () => void; /** The control alone, for a group header. */ inline?: boolean }) {
  const { view } = driver;
  if (!view) return null;
  const state = stateOf(view, driver.stopping);
  return (
    <div className={inline ? 'rx-capr rx-capgh' : 'rx-capr'}>
      {!inline && <span className="rx-capt">{S.capAutoRow}</span>}
      {state === 'off'
        ? <span className="rx-capoff"><span className="rx-m" role="status">{S.capDisabled}</span>{onSetup && <Button size="small" appearance="subtle" onClick={onSetup}>{S.capStart}</Button>}</span>
        : <StateMenu driver={driver} state={state} close={() => undefined} mark={false} onCause={onCause} />}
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
 * @req FR:reactor/sweep-driver/breaker.notice
 * @req FR:reactor/sweep-driver/why.card
 * @req FR:reactor/sweep-driver/why.card.one
 * @req FR:reactor/sweep-driver/why.tip
 */
export function CapacityGauge({ place = 'rail', driver, rows = [], monitoringOn, onMonitoring, onCloseMonitoring, onSettings, onSweepSettings, onFocusPr }: { /** Where the control sits: a rail tile, or a top bar button. @req FR:reactor/board-page/nav.tools.top */ place?: 'rail' | 'top'; /** Puts a PR in focus in the board list, by its key. */ onFocusPr?: (key: string) => void; driver: Driver; /** Opens Settings at the Sweep section, for the state menu. @req FR:reactor/sweep-driver/gauge.popover.auto */ onSweepSettings?: () => void; /** The board rows, for the servers. */ rows?: QueueRow[]; monitoringOn?: boolean; onMonitoring: (tab?: string) => void; onCloseMonitoring?: () => void; /** Opens Settings, for a hold by load. */ onSettings?: () => void }) {
  // Open means pinned by a click. The flyout also shows while the pointer is over its button or itself. @req FR:reactor/sweep-driver/gauge.popover.open
  const [pinned, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const dismissed = useRef(false);
  const open = pinned || hover;
  // An open flyout closes the toast of a notice. @req FR:reactor/board-page/notify.toast.flyout
  useEffect(() => { if (open) window.dispatchEvent(new Event('rx-flyout-open')); }, [open]);
  const btn = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { view } = driver;
  const [quotaOpen, setQuotaOpen] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const move = (e: PointerEvent) => {
      const el = e.target as Element | null;
      const onBtn = !!el && !!btn.current?.contains(el);
      const onFly = !!el && (!!body.current?.closest('.rx-fly')?.contains(el) || !!el.closest?.('.fui-MenuPopover'));
      if (onBtn || onFly) { clearTimeout(timer); if (onBtn && !dismissed.current) setHover(true); return; }
      dismissed.current = false;
      clearTimeout(timer);
      timer = setTimeout(() => setHover(false), 200);
    };
    document.addEventListener('pointermove', move);
    return () => { document.removeEventListener('pointermove', move); clearTimeout(timer); };
  }, []);
  useEffect(() => {
    if (!pinned) return;
    const id = requestAnimationFrame(() => (body.current?.querySelector<HTMLElement>('[data-autofocus]') ?? body.current?.querySelector<HTMLElement>('button:not([disabled])') ?? body.current)?.focus());
    return () => cancelAnimationFrame(id);
  }, [pinned]);
  if (!view) return null;
  const active = driver.runs.filter(isActive);
  const local = active.filter((r) => r.backend !== 'cloud' && r.backend !== 'check');
  const cloud = active.filter((r) => r.backend === 'cloud');
  const checks = active.filter((r) => r.backend === 'check');
  const state = stateOf(view, driver.stopping);
  const count = railText(view, active.length);
  const badge = badgeOf(view, active.length);
  /** Closes the flyout, pinned or not, until the pointer leaves and comes back. */
  const hide = () => { dismissed.current = true; setOpen(false); setHover(false); };
  const close = () => { hide(); btn.current?.focus(); };
  const toMonitoring = (tab?: string) => { hide(); onMonitoring(tab); };
  const note = state === 'off' ? null : notice(driver, view, state);
  // The state control already offers Sign in and Set up, so the banner leaves those causes to it. @req FR:reactor/sweep-driver/status.banner.cta
  const causes = (state === 'off' || state === 'stopping' ? [] : causesOf(view)).filter((c) => !(c.cta && (c.cta.action === 'signin' || c.cta.action === 'setup')));
  /** What the action of a banner does. */
  const runCause = (a: CauseAction) => runCauseAction(a, { resume: () => void driver.setPaused(false), signin: () => void driver.setPaused(false), setup: () => void driver.autoRun.setup(), check: () => void driver.checkAgain(), storage: () => { toMonitoring('system'); requestHighlight(DISK_TILE); }, folder: () => void driver.host.revealLog?.() }, { canReveal: !!driver.host.revealLog });
  // One source for each list and its meter, so the two never disagree. @req FR:reactor/sweep-driver/gauge.popover.kpi.source
  const fromRows: LiveServer[] = rows.filter((r) => r.group === 'live-active' && serverOf(r.detail).state === 'running').map((r) => ({ key: `${r.repo}#${r.number}`, repo: r.repo, name: repoName(r.repo), number: r.number, title: r.title, tests: r.detail?.steps?.length ?? 0, url: serverOf(r.detail).url, prUrl: r.url, state: 'running' }));
  const hostServers = view.flyout?.servers;
  const rich = view.flyout?.liveServers ?? fromRows;
  // The host's items are the list and its count is the meter; a live item has its PR facts, a session item only its name.
  const servers: LiveServer[] = hostServers
    ? hostServers.items.map((it) => rich.find((x) => x.key === it.key) ?? { key: it.key, repo: '', name: it.name, number: 0, tests: 0, url: it.url, prUrl: '', state: it.kind })
    : rich.filter((x) => x.url);
  const listed = hostServers !== undefined || view.flyout?.liveServers !== undefined || fromRows.length > 0;
  const withUsed = (m: Meter | undefined, used: number | undefined): Meter | undefined => (m && used !== undefined ? { ...m, used } : m);
  const sessionsKpi = withUsed(meterOf(view, 'sessions'), view.flyout?.sessions ? view.flyout.sessions.items.length : local.length + cloud.length);
  const serversKpi = withUsed(meterOf(view, 'servers'), hostServers ? hostServers.reactor : listed ? servers.length : undefined);
  // The PR number of a server opens the server in the pane, as the Server tab of its PR, and puts that PR in focus in the list. @req FR:reactor/sweep-driver/gauge.popover.servers.open
  const openServer = (r: LiveServer, o?: { external?: boolean }) => {
    hide();
    if (o?.external && r.url) driver.host.open(r.url, { external: true });
    else if (r.url) driver.host.open(r.url, { server: r.prUrl });
    onFocusPr?.(r.key);
  };
  // The repo column is as wide as the longest repo name of every row, so no name wraps. @req FR:reactor/sweep-driver/gauge.popover.sessions.columns
  const sesw = Math.max(0, ...active.map((r) => { const p = prOf(r); return p ? repoName(p.repo).length : 0; })) + 2;
  const openPr = (url: string, external: boolean) => { hide(); if (external) driver.host.open(url, { external: true }); else driver.host.open(url); };
  return (
    <>
      {place === 'top'
        ? (
          <Tooltip relationship="description" positioning="below" withArrow content={S.capNavTip}>
            <Button ref={btn} appearance="subtle" className="rx-hb rx-hi rx-capb" data-sweeping={driver.sweeping || undefined} aria-haspopup="dialog" aria-expanded={open} aria-label={labelOf(view)}
              icon={driver.sweeping ? <Spinner size="tiny" /> : <Ring view={view} />}
              onClick={(e) => { if (e.detail >= 2) { toMonitoring(); return; } if (monitoringOn && onCloseMonitoring) { hide(); onCloseMonitoring(); } else if (pinned) hide(); else setOpen(true); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); toMonitoring(); } }} />
          </Tooltip>
        )
        : (
        <Tooltip relationship="description" positioning="after" withArrow content={S.capNavTip}>
          <button ref={btn} type="button" className="rx-tile rx-capb" data-tile data-gear data-on={monitoringOn || undefined} data-sweeping={driver.sweeping || undefined} tabIndex={-1} aria-haspopup="dialog" aria-expanded={open} aria-label={labelOf(view)}
            onClick={(e) => { if (e.detail >= 2) { toMonitoring(); return; } if (monitoringOn && onCloseMonitoring) { hide(); onCloseMonitoring(); } else if (pinned) hide(); else setOpen(true); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); toMonitoring(); } }}>
            {/* The dot says the state in color; the ring glyph and the tip say it in shape and words. @req FR:reactor/sweep-driver/gauge.label */}
            <span className="rx-tg rx-capg">{driver.sweeping ? <Spinner size="tiny" /> : <Ring view={view} />}</span><span className="rx-tl">{S.capLabel}</span>{badge.text && <span className="rx-tc" data-warn={badge.warn || undefined} aria-hidden>{badge.text}</span>}{count && <span className="rx-tc rx-tcw" aria-hidden>{count}</span>}
          </button>
        </Tooltip>
        )}
      {open && (
        <Pop role="dialog" label={S.capSwitch} className={`rx-fly rx-cap${place === 'top' ? ' rx-captop' : ''}`} anchor={btn.current} onClose={hide}>
          <div ref={body} tabIndex={-1} className="rx-capbody" style={{ '--rx-sesw': `${sesw}ch` } as CSSProperties}>
            <div className="rx-caph"><span className="rx-capt">{S.capSwitch}</span><AutoSeg driver={driver} state={state} onCause={runCause} onSettings={onSweepSettings ?? onSettings ? () => { hide(); (onSweepSettings ?? onSettings)!(); } : undefined} /></div>
            {state === 'off'
              ? <>
                  <p className="rx-m rx-capi">{S.capSetupIntro}</p>
                  <AutoSetup host={driver.host} onStart={() => driver.setEnabled(true)} onCancel={close} />
                </>
              : <>
                  {/* The most severe cause, in one colored line. @req FR:reactor/sweep-driver/status.banner */}
                  {note && (
                    <Callout tone={calloutTone(note.tone)}>
                      <span>{note.text}</span>
                    </Callout>
                  )}
                  {!note && causes.length > 0 && (
                    <SweepBanner causes={causes} onAction={runCause} extra={<>
                      {causes[0]!.id === 'github-limit' && view.quota?.detail && <Button size="small" appearance="subtle" onClick={() => setQuotaOpen(true)}>{S.sAiDetails}</Button>}
                      {view.state === 'waiting' && view.hold === 'check' && <Button size="small" appearance="subtle" onClick={() => void driver.autoRun.setup()}>{S.capSetupLink}</Button>}
                      {view.state === 'waiting' && view.hold === 'load' && onSettings && <Button size="small" appearance="subtle" onClick={() => { hide(); onSettings(); }}>{S.whyLimits}</Button>}
                    </>} />
                  )}
                  {quotaOpen && <ErrorFlyout open onClose={() => setQuotaOpen(false)} title={S.sQuotaTitle} what={S.sQuotaTitle}><p>{view.quota?.detail}</p></ErrorFlyout>}
                  {checks.length === 0 && <SweepStatus run={view.flyout?.sweepRun} sweeping={driver.sweeping} now={driver.now()} />}
                  {/* One quiet line: the time to clear the queue. @req FR:reactor/sweep-driver/queue.drain */}
                  {(view.flyout?.sweepRun?.drainMin ?? 0) > 0 && <p className="rx-m rx-drain" role="status">{t('capDrain', { n: view.flyout!.sweepRun!.drainMin! })}</p>}
                  {checks.length > 0 && <Group title={S.capChecks} figure={t('capNOfMax', { n: view.flyout?.quick?.running ?? checks.length, max: Math.max(checks.length, view.flyout?.quick?.queued ?? view.checksQueued ?? 0) })} runs={checks} onOpen={openPr} />}
                  <ToriList list={rows.filter((x) => x.detail?.tori?.state === 'fixing')} onOpen={(url) => { hide(); driver.host.open(url); }} />
                  {local.length > 0 && <Group title={S.capLocal} figure={String(local.length)} runs={local} onOpen={openPr} />}
                  {cloud.length > 0 && <Group title={S.capCloud} figure={String(cloud.length)} runs={cloud} onOpen={openPr} />}
                  {/* Servers sit below the sessions, above the queue. @req FR:reactor/sweep-driver/gauge.popover.order */}
                  <Servers list={servers} ctx={new Map((view.servers ?? []).filter((x) => x.key).map((x) => [x.key!.toLowerCase(), x] as const))} driver={driver} onOpen={openServer} onMonitoring={() => toMonitoring('activity')} />
                  <FlySection title={S.capQueue} figure={queueTotals(view, active.length).queued} className="rx-sesq">{blockedCount(view) > 0 && <p className="rx-note">{t('capBlocked', { n: blockedCount(view) })}</p>}{nextThree(view).length > 0 && <ol className="rx-nextq">{nextThree(view).map((i) => <li key={i.key}><span className="rx-m">{i.rank}</span> {prRef(i.repo, i.pr)}</li>)}</ol>}</FlySection>
                  <div className="rx-kpib" onClick={() => toMonitoring()}>
                    <div className="rx-kpig">
                      <Kpi kind="sessions" meter={sessionsKpi} />
                      <Kpi kind="servers" meter={serversKpi} />
                      <Kpi kind="cpu" meter={meterOf(view, 'cpu')} />
                      <Kpi kind="mem" meter={meterOf(view, 'mem')} />
                    </div>
                    <Button className="rx-kpic" appearance="subtle" icon={<ChevronRight20Regular />} aria-label={S.capOpenMon} onClick={(e) => { e.stopPropagation(); toMonitoring(); }} />
                  </div>
                </>}
          </div>
        </Pop>
      )}
      {driver.autoRun.sheet}
    </>
  );
}

/**
 * The next three waiting items by their place in the processing order, for the Queue line of the flyout.
 * @req FR:reactor/sweep-driver/gauge.popover.queue
 */
/** @req FR:reactor/sweep-driver/queue.totals.blocked */
const blockedCount = (view: DriverView): number => (view.queue?.items ?? []).filter((i) => i.blocked).length;

function nextThree(view: DriverView): { key: string; rank: number; repo: string; pr: string }[] {
  const out: { key: string; rank: number; repo: string; pr: string }[] = [];
  for (const i of view.queue?.items ?? []) {
    if (i.state !== 'waiting' || i.blocked || i.rank === undefined) continue;
    const [repo = '', pr = ''] = i.key.split('#');
    out.push({ key: i.key, rank: i.rank, repo: repoName(repo), pr });
  }
  return out.sort((a, b) => a.rank - b.rank).slice(0, 3);
}
