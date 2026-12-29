/**
 * Monitoring, in the window in place of the board, in one column: the stop card, Capacity, Queued for AI, Sessions, Servers, History, and GitHub checks. Each detail opens in the full-height flyout.
 */
import { CommandView, commandText } from './commandView';
import { ConfirmPopover } from './confirmPopover';
import { SecondaryToggle } from './toggles';

type Tab = 'overview' | 'activity' | 'github' | 'system' | 'history';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Tab, TabList, ArrowSync16Regular, Broom16Regular, Button, ArrowClockwise16Regular, Comment16Regular, Checkmark16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Save16Regular, CheckmarkCircle16Regular, Circle16Regular, ClockAlarm16Regular, Copy16Regular, Dismiss16Regular, Link, DismissCircle16Regular, ErrorCircle16Regular, InfoLabel, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, Open16Regular, PauseCircle16Regular, Settings16Regular, Stop16Filled, ToggleButton } from './genesis';
import { cpuText, durText, isActive, isFailed, queueTotals, memText, diskText, meterOf, meterTone, prUrl, runMs, shortId, shortKey, sparkPoints, statusText, type Meter, type MeterKind, type Run, type Usage } from './capacity';
import type { DriverView } from './capacity';
import { POLL_MS, type Driver, type LogLine, type Note, type Queued, type Server, type Session, type Workspace } from './driver';
import { Flyout } from './flyout';
import { ErrorFlyout } from './errorReport';
import { checksFacts, originOf, ownedBy, reactorFirst, sessionsOf, settingName, type Owner } from './monitor';
import type { PollView } from '@xerilium/catalyst-queue/schema';
import { queuedCommand, queuedKind, queuedNumber, stillNeeded } from './queued';
import { KindIcon } from './rows';
import type { ActionKind } from '@xerilium/catalyst-queue/schema';
import { linkOpen } from './links';
import { StopCard } from './StopCard';
import { SweepBanner } from './CapacityGauge';
import { ServerAddress, ServerPr, StopServer, serverKind } from './serverContext';
import { causesOf, diskTone, runCauseAction, DISK_TILE } from './sweepCause';
import { HIGHLIGHT_MS, takeHighlight } from './highlight';
import { TopList } from './UsageBlock';
import { prRef } from '@xerilium/catalyst-queue/prRef';
import { prName, repoName } from './board';
import { S, actionName, ageText, flatTitle, t } from './strings';
import './settings.css';
import './monitor.css';
import { errorText } from './errorText';
import { timeText, zonedTimeText, numText } from './format';

const W = 100;
const H = 24;
/** `owner/repo#n` as the friendly repo name and the number. */
const friendlyKey = (key: string): string => key.replace(/^([^#]*)/, (r) => repoName(r));
const clock = timeText;
const age = (now: number, iso: string) => { const ms = now - Date.parse(iso); return Number.isNaN(ms) ? '–' : ageText(Math.max(0, ms)); };

/**
 * One meter: its value and limit, and a line of its history with the limit as a dashed line.
 * @req FR:reactor/sweep-driver/monitor.meters
 * @req FR:reactor/sweep-driver/monitor.meters.tone
 */
function MeterCard({ name, meter, history, aria, value, limit, extra, tone, hint, tile }: { /** The id a callout action points at, lit while the id is `lit`. @req FR:reactor/board-page/look.callout.cta.target */ tile?: { id: string; lit: boolean }; /** One line under the value, such as why the tone is not green. */ hint?: string; /** The tone, when the card is not one of the four meters. */ tone?: 'ok' | 'warn' | 'over'; name: string; meter: Meter; history: number[]; /** The accessible name, when it says more than the name. */ aria?: string; /** The value, in place of the used figure. */ value?: string; /** The limit, in place of the threshold. */ limit?: string | null; /** A small figure on the row of the numbers, with its tooltip. */ extra?: { text: string; tip: string } }) {
  const pct = meter.kind === 'cpu' || meter.kind === 'mem';
  const text = t(pct ? 'monValuePct' : 'monValue', { used: Math.round(meter.used), limit: Math.round(meter.limit) });
  return (
    <div className="rx-meter" role="meter" {...(tile ? { 'data-tile': tile.id, 'data-hl': tile.lit ? 'on' : 'off' } : {})} data-tone={tone ?? (value ? 'ok' : meterTone(meter))} aria-label={aria ?? name} aria-valuemin={0} aria-valuemax={meter.limit} aria-valuenow={meter.used} aria-valuetext={extra ? `${text}, ${extra.tip}` : text}>
      <div className="rx-meter-n">{name}</div>
      <div className="rx-meter-v">{value ?? (pct ? `${Math.round(meter.used)}%` : meter.used)}{limit !== null && <span className="rx-m"> / {limit ?? (pct ? `${Math.round(meter.limit)}%` : meter.limit)}</span>}{extra && <span className="rx-m rx-meter-x" title={extra.tip}>{extra.text}</span>}</div>
      {hint && <div className="rx-m rx-meter-h" data-tone={tone}>{hint}</div>}
      <svg className="rx-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden focusable="false">
        <line className="rx-spark-l" x1="0" x2={W} y1="1" y2="1" />
        {history.length > 0 && <polyline className="rx-spark-p" points={sparkPoints(history, W, H)} fill="none" />}
      </svg>
    </div>
  );
}

/** The heading of a section, with its summary or its actions at the end. */
function Lab({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return <div className="rx-lab"><h3 id={id}>{title}</h3>{children && <span className="rx-labact rx-m">{children}</span>}</div>;
}

/** The words of a kind: `Review`, or the kind itself for a kind with no action name. */
const kindWord = (kind: string): string => (['review', 'sweep', 'assist', 'autopilot'].includes(kind) ? actionName(kind as 'review') : kind.charAt(0).toUpperCase() + kind.slice(1));

const NAMES: Record<MeterKind, 'monMeterSessions' | 'monMeterServers' | 'monMeterCpu' | 'monMeterMem'> = { sessions: 'monMeterSessions', servers: 'monMeterServers', cpu: 'monMeterCpu', mem: 'monMeterMem' };

type Scope = 'hybrid' | 'system' | 'reactor';


/** The seconds or minutes until a reset, as "12 min" or "40 sec". @req FR:reactor/sweep-driver/monitor.github.card */
const resetIn = (iso: string | undefined, now: number): string | undefined => {
  if (!iso) return undefined;
  const s = Math.max(0, Math.round((Date.parse(iso) - now) / 1000));
  if (Number.isNaN(s)) return undefined;
  return s < 60 ? `${s} sec` : `${Math.ceil(s / 60)} min`;
};
const num = numText;

/** The meter cards of a scope: Hybrid counts Reactor and outside work, System counts everything, Reactor shows the app. @req FR:reactor/sweep-driver/monitor.scope */
function useMeterCards(driver: Driver, scope: Scope, usage: Usage | null) {
  const { view, history } = driver;
  const outside = (k: 'sessions' | 'servers') => (view?.[k] ?? []).filter((x) => x.owner === 'outside').length;
  const reactor = usage?.reactor;
  const reactorCpu = reactor?.parts.some((p) => p.cpu !== undefined) ? Math.round(reactor.parts.reduce((n, p) => n + (p.cpu ?? 0), 0) * 10) / 10 : undefined;
  const machineMB = view?.scoped?.totals?.memMB;
  return (k: MeterKind) => {
    const m = view?.capacity.meters.find((x) => x.kind === k);
    if (!m) return null;
    if ((k === 'cpu' || k === 'mem') && scope === 'reactor') {
      const value = k === 'cpu' ? (reactorCpu !== undefined ? `${reactorCpu}%` : '–') : reactor ? (machineMB ? `${Math.round((reactor.totalMB / machineMB) * 1000) / 10}%` : memText(reactor.totalMB)) : '–';
      return <MeterCard key={k} name={S[NAMES[k]]} aria={t('monReactorOf', { name: S[NAMES[k]] })} meter={m} history={history[k]} value={value} limit={`${Math.round(m.used)}%`} />;
    }
    const out = k === 'sessions' || k === 'servers' ? outside(k) : 0;
    const extra = scope === 'hybrid' && out > 0 ? { text: `+${out}`, tip: t('monOutsideTip', { n: out }) } : scope === 'system' && (k === 'sessions' || k === 'servers') ? { text: t('monReactorCount', { n: m.used }), tip: t('monReactorCount', { n: m.used }) } : undefined;
    const noMax = scope === 'system' && (k === 'sessions' || k === 'servers');
    return <MeterCard key={k} name={S[NAMES[k]]} meter={scope === 'system' && out > 0 ? { ...m, used: m.used + out } : m} history={history[k]} limit={noMax ? null : undefined} extra={extra} />;
  };
}

/** The storage cards: ours against its limit, and the system volume. @req FR:reactor/sweep-driver/monitor.storage */
const storageOurs = (ws: Workspace | undefined) => {
  if (ws?.worktreeMB === undefined || !ws.limitGB) return <MeterCard key="ours" name={S.monStorageReactor} meter={{ kind: 'mem', used: 0, limit: 1 }} history={[]} value="–" limit={null} tone="ok" />;
  const m: Meter = { kind: 'mem', used: ws.worktreeMB, limit: ws.limitGB * 1000 };
  return <MeterCard key="ours" name={S.monStorageReactor} meter={m} history={[]} value={diskText(m.used)} limit={diskText(m.limit)} tone={meterTone(m)} />;
};
const storageSystem = (ws: Workspace | undefined, lit = false) => {
  const v = ws?.volume;
  const tile = { id: DISK_TILE, lit };
  if (!v) return <MeterCard key="sys" tile={tile} name={S.monStorageSystem} meter={{ kind: 'mem', used: 0, limit: 1 }} history={[]} value="–" limit={null} tone="ok" />;
  const m: Meter = { kind: 'mem', used: v.usedMB, limit: v.totalMB };
  // The disk is yellow from 90% and red from 97%, and says why. @req FR:reactor/sweep-driver/status.banner.disk
  const dt = diskTone((v.usedMB / (v.totalMB || 1)) * 100);
  return <MeterCard key="sys" tile={tile} name={S.monStorageSystem} meter={m} history={[]} value={diskText(v.usedMB)} limit={diskText(v.totalMB)} tone={dt === 'ok' ? meterTone(m) : dt === 'error' ? 'over' : 'warn'} {...(dt !== 'ok' ? { hint: S.causeDiskHint } : {})} />;
};

/** The GitHub cards: the requests of the last hour with a 24 hour line, then the quota of each resource with its reset. */
function githubCards(view: Driver['view'], now: number) {
  const gh = view?.github;
  if (!gh) return [];
  const peak = Math.max(1, ...gh.hours);
  const cards = [
    <div key="req" className="rx-meter" role="meter" data-tone="ok" aria-label={S.monGhRequests} aria-valuemin={0} aria-valuenow={gh.lastHour.requests} aria-valuetext={`${gh.lastHour.requests} ${S.monGhHour}`}>
      <div className="rx-meter-n">{S.monGhRequests}</div>
      <div className="rx-meter-v">{num(gh.lastHour.requests)}<span className="rx-m"> {S.monGhHour}</span><span className="rx-m rx-meter-x">{t('monGhCounts', { cached: num(gh.lastHour.notModified), graphql: num(gh.lastHour.graphql) })}</span></div>
      <svg className="rx-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden focusable="false">
        <line className="rx-spark-l" x1="0" x2={W} y1="1" y2="1" />
        {gh.hours.length > 0 && <polyline className="rx-spark-p" points={sparkPoints(gh.hours.map((x) => x / peak), W, H)} fill="none" />}
      </svg>
    </div>,
  ];
  for (const q of gh.quota ?? []) {
    const meter: Meter = { kind: 'mem', used: q.used, limit: q.limit };
    const name = q.label ?? q.resource;
    const rin = resetIn(q.resetAt, now);
    const text = rin ? t('monResetsIn', { time: rin }) : '';
    cards.push(<MeterCard key={q.resource} name={name} meter={meter} history={[]} value={num(q.used)} limit={num(q.limit)} tone={meterTone(meter)} extra={text ? { text, tip: text } : undefined} />);
  }
  return cards;
}

/** One group of KPI cards under its heading. */
function Kpis({ id, title, cards, toggle }: { id: string; title: string; cards: ReactNode[]; toggle?: ReactNode }) {
  const list = cards.filter(Boolean);
  if (list.length === 0) return null;
  return (
    <section aria-labelledby={id} className="rx-capw">
      <Lab id={id} title={title}>{toggle}</Lab>
      <div className="rx-mgrp rx-mres">{list}</div>
    </section>
  );
}

/** The two top lists side by side: CPU and Memory, with Reactor and the others. @req FR:reactor/sweep-driver/monitor.system */
function SystemLists({ view, usage }: { view: Driver['view']; usage: Usage | null }) {
  return (
    <div className="rx-mgrid2 rx-sysl">
      <TopList system kind="cpu" view={view} usage={usage} />
      <TopList system kind="mem" view={view} usage={usage} />
    </div>
  );
}

/**
 * GitHub checks, last on the page: the next check of GitHub and the quota left, read from the host on the poll of the view. No section when the host has none.
 * @req FR:reactor/sweep-driver/monitor.checks
 * @req FR:reactor/sweep-driver/monitor.order
 */
function ChecksSection({ driver }: { driver: Driver }) {
  const [v, setV] = useState<PollView | null>(null);
  const read = driver.host.polling;
  useEffect(() => {
    if (!read) return;
    let live = true;
    const pull = () => { read.call(driver.host).then((x) => { if (live) setV(x); }).catch(() => undefined); };
    pull();
    const id = setInterval(pull, POLL_MS);
    return () => { live = false; clearInterval(id); };
  }, [driver.host, read]);
  const f = checksFacts(v, driver.now());
  if (!f.next && !f.left) return null;
  return (
    <section aria-labelledby="rx-mon-chk">
      <Lab id="rx-mon-chk" title={S.chkTitle} />
      <dl className="rx-facts rx-chk">
        {f.next && <Fact name={S.chkNextName}>{f.next}</Fact>}
        {f.left && <Fact name={S.chkLeftName}>{f.left}</Fact>}
      </dl>
    </section>
  );
}

/** The PR of a run or a session: the repo, the number, the title, and the links. */
interface PrFacts { repo: string; number: number; title?: string }
/** The PR of a run key such as `owner/repo#5`. */
const prOfKey = (key: string): Pick<PrFacts, 'repo' | 'number'> | undefined => { const m = /^([^#]+)#(\d+)$/.exec(key); return m ? { repo: m[1]!, number: Number(m[2]) } : undefined; };

/**
 * The Repo, PR, and Title facts: the repo by its friendly name, linked to GitHub; the PR, which opens in Reactor; and the PR title.
 * @req FR:reactor/sweep-driver/monitor.table.detail
 * @req FR:reactor/sweep-driver/monitor.procs.detail
 */
function PrRows({ pr, onOpen }: { pr: PrFacts; onOpen: (url: string, external?: boolean) => void }) {
  const repoUrl = `https://github.com/${pr.repo}`;
  const url = `${repoUrl}/pull/${pr.number}`;
  const go = (u: string, external?: boolean) => linkOpen(u, (x, o) => onOpen(x, external || !!o?.external)).onClick;
  return (
    <>
      <Fact name={S.runDetRepo}><Link href={repoUrl} title={pr.repo} onClick={go(repoUrl, true)}>{repoName(pr.repo)}</Link></Fact>
      <Fact name={S.runDetPr}><Link href={url} onClick={go(url)}>{prName(pr.repo, pr.number)}</Link></Fact>
      {pr.title && <Fact name={S.runDetTitle}>{pr.title}</Fact>}
    </>
  );
}

/** The PR of a run: the host fields, else its key and the title of its board row. */
function prOfRun(r: { key: string; repo?: string; number?: number; title?: string }, rows: QueueRow[]): PrFacts | undefined {
  const k = prOfKey(r.key);
  const repo = r.repo ?? k?.repo;
  const number = r.number ?? k?.number;
  if (!repo || !number) return undefined;
  const title = r.title ?? rows.find((x) => x.repo.toLowerCase() === repo.toLowerCase() && x.number === number)?.title;
  return { repo, number, ...(title ? { title } : {}) };
}

/** The All, Reactor, and Other toggle of Sessions and Servers. @req FR:reactor/sweep-driver/monitor.procs */
function OwnerToggle({ label, value, reactor, limit, other, onChange }: { label: string; value: Owner; reactor: number; limit?: number; other: number; onChange: (o: Owner) => void }) {
  const opts: [Owner, string][] = [['all', S.procAll], ['reactor', limit === undefined ? S.procReactor : t('procReactorN', { n: reactor, limit })], ['outside', t('procOtherN', { n: other })]];
  return (
    <SecondaryToggle label={label} value={value} onPick={onChange} items={opts} />
  );
}

/** The filter of one section, Reactor by default, kept across reloads. */
function useOwner(key: string): [Owner, (o: Owner) => void] {
  const [o, setO] = useState<Owner>(() => { try { const v = localStorage.getItem(key); return v === 'all' || v === 'outside' ? v : 'reactor'; } catch { return 'reactor'; } });
  return [o, (next) => { setO(next); try { localStorage.setItem(key, next); } catch { /* no storage */ } }];
}

/** A row that opens its details from a click anywhere on it; the button in its first cell takes the keys. */
const rowProps = (open: () => void) => ({ className: 'rx-qrow', onClick: (e: { currentTarget: HTMLElement }) => { e.currentTarget.querySelector<HTMLElement>('.rx-qopen')?.focus(); open(); } });
/** The button of a row, with no look of its own. */
const Opener = ({ label, children }: { label: string; children: ReactNode }) => <button type="button" className="rx-qopen rx-cut" aria-label={label} aria-haspopup="dialog">{children}</button>;

/** The words of the workspace: `2 worktrees · 3 branches · 640 MB on disk`. */
function workspaceText(w: Workspace): string {
  return [t(w.worktrees === 1 ? 'wsTreeOne' : 'wsTrees', { n: w.worktrees }), t(w.branches === 1 ? 'wsBranchOne' : 'wsBranches', { n: w.branches }), t('wsDisk', { size: diskText(w.diskMB) })].join(' · ');
}

/**
 * The adaptive limit of status checks: how many now, the most, whether Auto, and the reason now.
 * @req FR:reactor/sweep-driver/monitor.quick
 */
function QuickRow({ q }: { q?: NonNullable<NonNullable<Driver['view']>['flyout']>['quickSlots'] }) {
  if (!q) return null;
  const r = q.reason;
  const n = q.effective;
  const why = r.code === 'backlog' ? t('monQuickBacklog', { min: r.drainMin ?? 0, n }) : r.code === 'quota-low' ? t('monQuickQuota', { n }) : r.code === 'cpu-high' ? t('monQuickCpu', { n }) : r.code === 'mem-high' ? t('monQuickMem', { n }) : r.code === 'fixed' ? t('monQuickFixedWhy', { n }) : t('monQuickBase', { n });
  const head = q.auto ? t('monQuick', { n, max: q.ceiling, auto: ' · ' + S.sQuickAuto }) : t('monQuickFixed', { n });
  return (
    <p className="rx-m rx-quickrow"><InfoLabel info={`${q.auto ? t('monQuickInfo', { base: q.base }) + ' ' : ''}${t('monQuickNow', { why })}`}>{head}</InfoLabel></p>
  );
}

/** One labelled fact of a flyout. */
const Fact = ({ name, children }: { name: string; children: ReactNode }) => <><dt>{name}</dt><dd>{children}</dd></>;

/** How the owner stops a session: Stop, or Save and stop. */
type StopMode = 'stop' | 'save';

/**
 * The check before Stop: Stop loses the tokens the session spent, so the dialog says so, and offers Save and stop when the host can save.
 * @req FR:reactor/sweep-driver/monitor.procs.stop
 */
function StopConfirm({ s: now, onStop, onCancel }: { s: Session | null; onStop: (s: Session, mode: StopMode) => void; onCancel: () => void }) {
  // The dialog stays mounted and only its open state changes. A remount right after a close let the focus trap of the old dialog hide the new one from assistive technology.
  const last = useRef<Session | null>(null);
  if (now) last.current = now;
  const s = last.current;
  if (!s) return null;
  const title = t('sesStopTitle', { name: s.name });
  return (
    !now ? null : <ConfirmPopover title={title} onCancel={() => onCancel()} actions={<>{s.canSaveStop && <Button appearance="primary" icon={<Save16Regular />} onClick={() => onStop(s, 'save')}>{S.sesSaveStop}</Button>}
            <Button appearance={s.canSaveStop ? 'secondary' : 'primary'} icon={<Stop16Filled />} onClick={() => onStop(s, 'stop')}>{S.monStop}</Button>
            <Button icon={<Dismiss16Regular />} data-autofocus onClick={onCancel}>{S.sesStopCancel}</Button></>}><p className="rx-m">{S.sesStopLoss}</p></ConfirmPopover>
  );
}

/** The confirm of Force stop: sessions end now. Cancel has the focus. @req FR:reactor/sweep-driver/monitor.force */
function ForceConfirm({ open, onForce, onCancel }: { open: boolean; onForce: () => void; onCancel: () => void }) {
  return (
    !open ? null : <ConfirmPopover title={S.monForceTitle} onCancel={() => onCancel()} actions={<><Button className="rx-danger" icon={<Stop16Filled />} onClick={onForce}>{S.monForce}</Button>
            <Button appearance="primary" icon={<Dismiss16Regular />} autoFocus data-autofocus onClick={onCancel}>{S.monForceCancel}</Button></>}><p className="rx-m">{S.monForceBody}</p></ConfirmPopover>
  );
}

/**
 * The details of one session, built so a live view of the session can grow into it: the facts, Stop and Save and stop for a Reactor session, and its servers.
 * A cloud session has no CPU, memory, or process id on this machine, and offers `Open session` when the host gives its link.
 * @req FR:reactor/sweep-driver/monitor.procs.detail
 * @req FR:reactor/sweep-driver/monitor.procs.stop
 * @req FR:reactor/sweep-driver/monitor.procs.cloud
 * @req FR:reactor/sweep-driver/monitor.flyout
 */
function SessionFlyout({ s, sessions, servers, runs, rows, now, onStop, onSaveStop, onLink, onOpen, onClose }: { s: Session | null; sessions: Session[]; servers: Server[]; runs: Run[]; rows: QueueRow[]; now: number; onStop: (s: Session) => void; onSaveStop: (s: Session) => void; onLink: (url: string) => void; onOpen: (url: string, external?: boolean) => void; onClose: () => void }) {
  if (!s) return null;
  // The PR of the session: its own fields, else the run it is. @req FR:reactor/sweep-driver/monitor.procs.detail
  const run = runs.find((r) => r.id === s.id);
  const pr = s.repo && s.number ? prOfRun({ key: '', repo: s.repo, number: s.number, ...(s.title ? { title: s.title } : {}) }, rows) : run ? prOfRun(run, rows) : undefined;
  const cloud = s.kind === 'cloud';
  const parent = s.parentId ? sessions.find((x) => x.id === s.parentId) : undefined;
  const mine = servers.filter((x) => originOf(x, sessions)?.id === s.id);
  return (
    <Flyout open pin onClose={onClose} title={s.name} className="rx-monfly rx-sesfly">
      <p className="rx-sesst" data-status={s.status}><span className="rx-dot" aria-hidden />{s.status === 'active' ? S.sesActive : S.sesIdle} · {s.kindLabel}</p>
      <dl className="rx-facts">
        {pr && <PrRows pr={pr} onOpen={onOpen} />}
        <Fact name={S.sesFolder}>{s.folder || '–'}</Fact>
        {/* What started the session: the literal command, else the session that started it. @req FR:reactor/sweep-driver/monitor.procs.detail */}
        <Fact name={S.sesParent}>{s.command ? <code className="rx-mono">{s.command}</code> : parent?.name ?? (s.parentId || '–')}</Fact>
        {!cloud && <Fact name={S.procColCpu}>{cpuText(s.cpu)}</Fact>}
        {!cloud && <Fact name={S.procColMem}>{memText(s.memMB)}</Fact>}
        {!cloud && <Fact name={S.sesPid}><code className="rx-mono">{s.pid}</code></Fact>}
        <Fact name={S.sesStarted}>{Number.isNaN(Date.parse(s.startedAt)) ? '–' : `${clock(Date.parse(s.startedAt))} · ${age(now, s.startedAt)}`}</Fact>
        <Fact name={S.sesBy}>{s.owner === 'reactor' ? S.sesByReactor : S.sesByOutside}</Fact>
      </dl>
      {!cloud && (
        <div className="rx-fsec">
          <div className="rx-qfly-h">{S.sesServers}</div>
          {mine.length === 0 ? <p className="rx-m">{S.listNone}</p> : <ul className="rx-seslist">{mine.map((x) => <li key={x.pid}><code className="rx-mono rx-cutc" title={x.command}>{x.command}</code>{x.port !== undefined && <span className="rx-m">:{x.port}</span>}</li>)}</ul>}
        </div>
      )}
      {(s.stoppable || s.url) && (
        <div className="rx-qfly-a">
          {s.url && <Button size="small" appearance="secondary" icon={<Open16Regular />} onClick={() => onLink(s.url!)}>{S.sesOpenLink}</Button>}
          {s.stoppable && s.canSaveStop && <Button size="small" icon={<Save16Regular />} onClick={() => onSaveStop(s)}>{S.sesSaveStop}</Button>}
          {s.stoppable && <Button size="small" icon={<Stop16Filled />} onClick={() => onStop(s)}>{S.monStop}</Button>}
        </div>
      )}
    </Flyout>
  );
}

/** One table of sessions; a cloud table has no memory column. */
function SessionTable({ list, cloud, now, empty, onOpen, onStop }: { list: Session[]; cloud?: boolean; now: number; empty: string; onOpen: (s: Session) => void; onStop: (s: Session) => void }) {
  const stops = list.some((s) => s.stoppable);
  const cols = cloud ? [S.sesColName, S.sessColKind, S.sessColAge, S.sessColStatus] : [S.sesColName, S.sessColKind, S.sessColAge, S.procColMem, S.sessColStatus];
  return (
    <div className="rx-card rx-tbl rx-mtbl" data-cloud={cloud || undefined}>
      <table aria-label={cloud ? S.sesCloudTable : S.sesLocalTable}>
        <thead><tr>{cols.map((h, i) => <th key={h} scope="col" className={h === S.procColMem ? 'rx-num' : i === 0 ? 'rx-cmd' : undefined}>{h}</th>)}{stops && <th scope="col" className="rx-end"><span className="rx-vh">{S.sessColStop}</span></th>}</tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={cols.length + (stops ? 1 : 0)} className="rx-note">{empty}</td></tr>}
          {list.map((s) => (
            <tr key={s.id} {...rowProps(() => onOpen(s))}>
              <th scope="row" className="rx-cmd"><Opener label={t('sesOpen', { name: s.name })}><span title={s.name}>{s.name}</span></Opener></th>
              <td>{s.kindLabel}</td>
              <td>{age(now, s.startedAt)}</td>
              {!cloud && <td className="rx-num">{memText(s.memMB)}</td>}
              <td data-status={s.status}><span className="rx-dot" aria-hidden />{s.status === 'active' ? S.sesActive : S.sesIdle}</td>
              {stops && <td className="rx-end">{s.stoppable && <Button size="small" appearance="transparent" className="rx-stopb" icon={<Stop16Filled />} aria-label={t('sesStop', { name: s.name })} onClick={(e) => { e.stopPropagation(); onStop(s); }}>{S.monStop}</Button>}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The agent sessions: the count, the cloud count, and the workspace beside them, the All, Reactor, and Other toggle, and a row per local session with its name, kind, age, memory, and status,
 * then the cloud sessions apart, with no memory. Stop shows only on a session Reactor can stop, and asks first. A row opens its details.
 * @req FR:reactor/sweep-driver/monitor.procs
 * @req FR:reactor/sweep-driver/monitor.procs.active
 * @req FR:reactor/sweep-driver/monitor.procs.once
 * @req FR:reactor/sweep-driver/monitor.procs.empty
 * @req FR:reactor/sweep-driver/monitor.procs.workspace
 * @req FR:reactor/sweep-driver/monitor.procs.stop
 * @req FR:reactor/sweep-driver/monitor.procs.cloud
 * @req FR:reactor/sweep-driver/monitor.flyout
 * @req FR:reactor/sweep-driver/governor.census.list
 * @req FR:reactor/sweep-driver/usage.block.count
 */
function SessionsSection({ driver, meter, rows }: { driver: Driver; meter?: Meter; rows: QueueRow[] }) {
  const now = driver.now();
  const [owner, setOwner] = useOwner('rx.mon.sessions');
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<Session | null>(null);
  const every = reactorFirst(sessionsOf(driver.view?.sessions, driver.runs, (r) => t('histRun', { kind: kindWord(r.kind), key: shortKey(r.key) })));
  // A cloud session uses no capacity of this machine, so it counts apart.
  const local = every.filter((s) => s.kind !== 'cloud');
  const cloud = ownedBy(every.filter((s) => s.kind === 'cloud'), owner);
  const servers = driver.view?.servers ?? [];
  const ws = driver.view?.workspace;
  const reactor = local.filter((s) => s.owner === 'reactor').length;
  const clouds = every.length - local.length;
  const empty = !driver.view ? S.useLoading : S.listNone;
  const end = (s: Session, mode: StopMode) => { setAsk(null); setOpen(null); void driver.stop(s.id, mode === 'save' ? { save: true } : undefined); };
  const confirm = (s: Session) => { setOpen(null); setAsk(s); };
  return (
    <section aria-labelledby="rx-proc-sessions">
      <Lab id="rx-proc-sessions" title={S.procSessions}>
        <span className="rx-ssum">
          {clouds > 0 && t('sesCloudCount', { n: clouds })}
          {ws && <>{clouds > 0 && ' · '}<InfoLabel info={S.wsInfo}>{workspaceText(ws)}</InfoLabel></>}
        </span>
        <OwnerToggle label={S.procFilter} value={owner} reactor={reactor} limit={meter?.limit} other={local.length - reactor} onChange={setOwner} />
      </Lab>
      <SessionTable list={ownedBy(local, owner)} now={now} empty={empty} onOpen={(s) => setOpen(s.id)} onStop={confirm} />
      {cloud.length > 0 && <SessionTable list={cloud} cloud now={now} empty="" onOpen={(s) => setOpen(s.id)} onStop={confirm} />}
      <SessionFlyout s={every.find((x) => x.id === open) ?? null} sessions={every} servers={servers} runs={driver.runs} rows={rows} now={now} onOpen={(url, external) => (external ? driver.host.open(url, { external: true }) : driver.host.open(url))} onStop={confirm} onSaveStop={(s) => end(s, 'save')} onLink={(url) => driver.host.open(url, { external: true })} onClose={() => setOpen(null)} />
      <StopConfirm s={ask} onStop={end} onCancel={() => setAsk(null)} />
    </section>
  );
}

/**
 * The details of one server: its origin session, its folder, and its own facts; a server with no session shows only its own facts.
 * @req FR:reactor/sweep-driver/monitor.procs.server
 * @req FR:reactor/sweep-driver/monitor.flyout
 */
function ServerFlyout({ s, sessions, now, onClose }: { s: Server | null; sessions: Session[]; now: number; onClose: () => void }) {
  if (!s) return null;
  const origin = originOf(s, sessions);
  return (
    <Flyout open pin onClose={onClose} title={s.command} className="rx-monfly">
      <dl className="rx-facts">
        <Fact name={S.srvOrigin}>{origin ? `${origin.name} · ${origin.kindLabel}` : S.srvOutside}</Fact>
        {s.cwd && <Fact name={S.srvFolder}>{s.cwd}</Fact>}
        {s.port !== undefined && <Fact name={S.srvColPort}><code className="rx-mono">{s.port}</code></Fact>}
        <Fact name={S.procColCpu}>{cpuText(s.cpu)}</Fact>
        <Fact name={S.procColMem}>{memText(s.memMB)}</Fact>
        <Fact name={S.sesPid}><code className="rx-mono">{s.pid}</code></Fact>
        <Fact name={S.sesStarted}>{age(now, s.startedAt)}</Fact>
      </dl>
      {!origin && <p className="rx-m">{S.srvNoSession}</p>}
    </Flyout>
  );
}

/**
 * The dev servers: the All, Reactor, and Other toggle, and a row per server with its command, port, and origin, Reactor first. A row opens its details.
 * @req FR:reactor/sweep-driver/monitor.procs
 * @req FR:reactor/sweep-driver/monitor.procs.command
 * @req FR:reactor/sweep-driver/monitor.procs.empty
 * @req FR:reactor/sweep-driver/monitor.flyout
 * @req FR:reactor/sweep-driver/governor.census.list
 */
function ServersSection({ driver, meter }: { driver: Driver; meter?: Meter }) {
  const [owner, setOwner] = useOwner('rx.mon.servers');
  const [open, setOpen] = useState<number | null>(null);
  const all = reactorFirst(driver.view?.servers ?? []);
  const sessions = driver.view?.sessions ?? [];
  const list = ownedBy(all, owner);
  const reactor = all.filter((s) => s.owner === 'reactor').length;
  const empty = !driver.view ? S.useLoading : S.listNone;
  return (
    <section aria-labelledby="rx-proc-servers">
      <Lab id="rx-proc-servers" title={S.procServers}>
        <OwnerToggle label={S.procFilter} value={owner} reactor={reactor} limit={meter?.limit} other={all.length - reactor} onChange={setOwner} />
      </Lab>
      <div className="rx-card rx-tbl rx-mtbl">
        <table>
          <thead><tr>{[S.procColCommand, S.srvColPort, S.srvColOrigin, S.srvColOpen].map((h, i) => <th key={h} scope="col" className={i === 1 ? 'rx-num' : undefined}>{h}</th>)}</tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={4} className="rx-note">{empty}</td></tr>}
            {list.map((s) => {
              const origin = originOf(s, sessions);
              return (
                <tr key={s.pid} {...rowProps(() => setOpen(s.pid))}>
                  <td className="rx-cmd"><Opener label={t('srvOpen', { command: s.command })}><code className="rx-mono" title={s.command}>{s.command}</code></Opener></td>
                  <td className="rx-num">{s.port ?? '–'}</td>
                  <td>{origin ? <span className="rx-orig" title={origin.name}>{origin.name}</span> : <span className="rx-m" title={s.project ?? s.cwd}>{S.srvOutside}{s.project ?? s.cwd ? ` · ${s.project ?? s.cwd}` : ''}</span>}{s.repo && s.number ? <> <ServerPr s={s} driver={driver} /></> : null}{s.kind ? <span className="rx-qtag"> {serverKind(s)}</span> : null}</td>
                  <td><ServerAddress s={s} driver={driver} /> <StopServer s={s} driver={driver} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ServerFlyout s={all.find((x) => x.pid === open) ?? null} sessions={sessions} now={driver.now()} onClose={() => setOpen(null)} />
    </section>
  );
}

/**
 * The summary of a PR in the queued flyout, from the board row only.
 * @req FR:reactor/sweep-driver/monitor.queued.card
 */
function PrSummary({ row, now }: { row: QueueRow | undefined; now: number }) {
  if (!row) return <p className="rx-m">{S.queuedCardGone}</p>;
  const d = row.detail;
  return (
    <div className="rx-qcard">
      <strong>{row.title}</strong>
      <span className="rx-m">{d?.author ? t('queuedCardBy', { who: d.author }) : S.queuedCardYou} · {d?.draft ? S.queuedCardDraft : S.queuedCardOpen}{d?.updatedAt ? ` · ${t('queuedCardUpdated', { age: age(now, d.updatedAt) })}` : ''}</span>
      {row.reason && <span>{row.reason}</span>}
      {row.group && <span className="rx-m">{flatTitle(row.group)}</span>}
    </div>
  );
}

/**
 * The detail of one queued request, in the full-height flyout: the PR, what it runs, whether it is still needed, Cancel, and Keep.
 * @req FR:reactor/sweep-driver/monitor.flyout
 * @req FR:reactor/sweep-driver/monitor.queued.card
 * @req FR:reactor/sweep-driver/monitor.queued.detail
 * @req FR:reactor/sweep-driver/monitor.queued.needed
 * @req FR:reactor/sweep-driver/monitor.queued.act
 */
function QueuedFlyout({ q, row, runs, now, onCancel, onClose }: { q: Queued | null; row: QueueRow | undefined; runs: Run[]; now: number; onCancel: () => void; onClose: () => void }) {
  if (!q) return null;
  const kind = queuedKind(q);
  const needed = stillNeeded(q, row, runs, now);
  return (
    <Flyout open pin onClose={onClose} title={t('queuedFlyTitle', { kind, key: friendlyKey(q.key) })} className="rx-monfly">
      <div className="rx-fsec">
        <div className="rx-qfly-h">{S.queuedPr}</div>
        <PrSummary row={row} now={now} />
      </div>
      <dl className="rx-facts">
        <Fact name={S.queuedColAge}>{age(now, q.at)}</Fact>
        {q.kind !== 'comment' && <Fact name={S.queuedRuns}>{queuedCommand(q)}</Fact>}
        {q.kind !== 'comment' && row?.reason && <Fact name={S.queuedWhy}>{row.reason}</Fact>}
      </dl>
      {q.kind === 'comment' && <div className="rx-fsec"><div className="rx-qfly-h">{S.queuedText}</div><blockquote className="rx-qtext">{q.text}</blockquote><p className="rx-m">{queuedCommand(q)}</p></div>}
      <section className="rx-qneed" aria-label={S.queuedNeeded} data-verdict={needed.verdict}>
        <div className="rx-qfly-h">{S.queuedNeeded}</div>
        <p>{needed.text}</p>
      </section>
      <div className="rx-qfly-a">
        <Button size="small" appearance={needed.verdict === 'needed' ? 'secondary' : 'primary'} icon={<Dismiss16Regular />} onClick={onCancel}>{S.queuedCancelReq}</Button>
        <Button size="small" appearance={needed.verdict === 'needed' ? 'primary' : 'secondary'} icon={<Checkmark16Regular />} data-autofocus onClick={onClose}>{S.queuedKeep}</Button>
      </div>
    </Flyout>
  );
}

/**
 * The queued AI requests and saved comments: the PR, the kind, and the age. A click anywhere on a row, or Enter on it, opens the detail; no row carries Cancel or underlined text.
 * @req FR:reactor/sweep-driver/monitor.queued
 * @req FR:reactor/sweep-driver/monitor.queued.act
 * @req FR:reactor/sweep-driver/monitor.flyout
 * @req FR:reactor/sweep-driver/ai.queued
 * @req FR:reactor/sweep-driver/monitor.procs.empty
 */
function QueuedSection({ items, rows, runs, now, waiting = 0, queue, totals, parked = [], onCancel }: { parked?: { key: string; error?: string }[]; /** The totals of the nav and the flyout. */ totals: { running: number; queued: number; parked: number }; /** The queue of the host: the reason each item waits, and the counts. */ queue?: DriverView['queue']; items: Queued[]; rows: QueueRow[]; runs: Run[]; now: number; /** The Auto-sweep worklist items that wait to start. */ waiting?: number; onCancel: (q: Queued) => void }) {
  const [open, setOpen] = useState<Queued | null>(null);
  // Parked PRs show here with a badge and the reason; running work lives in Sessions. @req FR:reactor/sweep-driver/monitor.queued.canonical
  // Blocked work is no queued work: it shows apart, with what unblocks it. @req FR:reactor/sweep-driver/queue.totals.blocked
  const blocked = (queue?.items ?? []).filter((x) => x.blocked);
  const isBlocked = (key: string) => blocked.some((x) => x.key.toLowerCase() === key.toLowerCase());
  const queued = items.filter((q) => !isBlocked(q.key));
  const parkedRows = [...blocked.map((x) => ({ key: x.key, why: `${x.blocked!.cause.replace(/\.$/, '')}. ${x.blocked!.unblock}.` })), ...parked.filter((p) => !isBlocked(p.key) && !items.some((q) => q.key.toLowerCase() === p.key.toLowerCase())).map((p) => ({ key: p.key, why: p.error ?? S.parkedChip }))];
  const whyOf = (q: Queued) => queue?.items.find((x) => x.key.toLowerCase() === q.key.toLowerCase() && (x.kind === q.kind || x.source === 'comment'))?.why ?? queue?.items.find((x) => x.key.toLowerCase() === q.key.toLowerCase())?.why;
  const rowOf = (key: string) => rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === key.toLowerCase());
  return (
    <section aria-labelledby="rx-queued">
      {/* The worklist of Auto-sweep is a count, not rows: it starts by itself. @req FR:reactor/sweep-driver/monitor.queued.auto */}
      <Lab id="rx-queued" title={S.queuedTitle}><span className="rx-qauto">{[waiting > 0 ? t(waiting === 1 ? 'queuedAutoOne' : 'queuedAuto', { n: waiting }) : '', t('queueCounts', { queued: queued.length + waiting, blocked: parkedRows.length })].filter(Boolean).join(' · ')}</span></Lab>
      <div className="rx-card rx-tbl rx-mtbl">
        <table>
          <thead><tr>{[S.queuedColItem, S.queuedColTitle, S.queuedColKind, S.queuedColAge, ...(queue ? [S.queuedColWhy] : [])].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {queued.length + parkedRows.length === 0 && <tr><td colSpan={queue ? 5 : 4} className="rx-note">{S.listNone}</td></tr>}
            {queued.map((q) => {
              const row = rowOf(q.key);
              const kind = queuedKind(q);
              return (
                <tr key={`${q.key}|${q.kind}`} className="rx-qrow" onClick={(e) => { (e.currentTarget as HTMLElement).querySelector('button')?.focus(); setOpen(q); }}>
                  <th scope="row"><span className="rx-m">{prRef(q.key.replace(/#.*$/, ''), queuedNumber(q.key))}</span></th>
                  <td className="rx-cmd"><button type="button" className="rx-qopen rx-cut" title={row?.title} aria-label={t('queuedOpen', { kind: kind.toLowerCase(), key: q.key })} aria-haspopup="dialog">{row ? row.title : S.queuedCardGone}</button></td>
                  <td>{kind}</td>
                  <td>{age(now, q.at)}</td>
                  {queue && <td className="rx-why">{whyOf(q) ?? S.queuedWhyFree}</td>}
                </tr>
              );
            })}
            {parkedRows.map((p) => {
              const row = rowOf(p.key);
              return (
                <tr key={`parked|${p.key}`} className="rx-qrow" data-parked>
                  <th scope="row"><span className="rx-m">{prRef(p.key.replace(/#.*$/, ''), queuedNumber(p.key))}</span></th>
                  <td className="rx-cmd"><span className="rx-cut" title={row?.title}>{row ? row.title : S.queuedCardGone}</span></td>
                  <td><span className="rx-qtag">{S.queuedBlocked}</span></td>
                  <td>–</td>
                  {queue && <td className="rx-why">{p.why}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <QueuedFlyout q={open} row={open ? rowOf(open.key) : undefined} runs={runs} now={now} onClose={() => setOpen(null)} onCancel={() => { if (open) onCancel(open); setOpen(null); }} />
    </section>
  );
}

/** The small status icon of a run: a check, a cross, a clock, a pause, or a dismiss. */
function RunIcon({ r }: { r: Run }) {
  switch (r.status) {
    case 'done': return <CheckmarkCircle16Regular aria-hidden />;
    case 'failed': return <ErrorCircle16Regular aria-hidden />;
    case 'timeout': return <ClockAlarm16Regular aria-hidden />;
    case 'gaveup': return <PauseCircle16Regular aria-hidden />;
    case 'cancelled': return <DismissCircle16Regular aria-hidden />;
    default: return <Circle16Regular aria-hidden />;
  }
}

/** The command a run ran, or empty for a kind with no fixed command. */
const runCommand = (r: Run): string => (['review', 'sweep', 'assist', 'autopilot'].includes(r.kind) ? queuedCommand({ key: r.key, kind: r.kind as Queued['kind'], at: r.startedAt }) : '');

/** The details of a run as plain text, for Copy. */
function runText(r: Run, pr?: PrFacts): string {
  const lines: [string, string | undefined][] = [
    [S.runDetStatus, statusText(r)], [S.runDetError, r.error], [S.runDetRepo, pr?.repo], [S.runDetPr, pr ? `https://github.com/${pr.repo}/pull/${pr.number}` : undefined], [S.runDetTitle, pr?.title],
    [S.runDetCommand, (r.command ?? runCommand(r)) || undefined], [S.runDetExit, r.exitCode === undefined ? undefined : String(r.exitCode)],
    [S.runDetDuration, durText(runMs(r))], [r.ranWith ? S.actDtRanWith : S.runDetBackend, r.ranWith ? commandText(r.ranWith, r.ranArgs) : r.backend], [S.runDetId, r.id], [t('runDetStarted', { n: r.attempt }), r.startedAt], [statusText(r), r.endedAt],
  ];
  return [t('histRun', { kind: kindWord(r.kind), key: r.key }), ...lines.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)].join('\n');
}

/**
 * The details of one finished run, in the full-height flyout: the status, the error, the command, the exit code, the duration, the timeline, Copy, and the PR link.
 * @req FR:reactor/sweep-driver/monitor.flyout
 * @req FR:reactor/sweep-driver/monitor.table.detail
 * @req FR:reactor/sweep-driver/cloud.track.repoll
 */
function RunFlyout({ run, rows, onOpen, onOpenPr, onRecheck, onClose }: { run: Run | null; rows: QueueRow[]; onOpen: (url: string) => void; /** Opens a link: the PR in Reactor, or the repo outside. */ onOpenPr: (url: string, external?: boolean) => void; /** Reads the PR once for a cloud run with no result; undefined when the host cannot. */ onRecheck?: (id: string) => Promise<{ found: boolean; message?: string }>; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [check, setCheck] = useState<{ busy?: boolean; text?: string }>({});
  useEffect(() => { setCopied(false); setCheck({}); }, [run?.id]);
  useEffect(() => { if (!copied) return; const id = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(id); }, [copied]);
  if (!run) return null;
  // The literal command and what it ran with from the host, else what the kind runs and the backend. @req FR:reactor/sweep-driver/monitor.table.detail
  const cmd = run.command ?? runCommand(run);
  const pr = prOfRun(run, rows);
  const url = prUrl(run.key);
  const n = queuedNumber(run.key);
  const ended = run.endedAt ? Date.parse(run.endedAt) : NaN;
  const copy = () => { void navigator.clipboard?.writeText(runText(run, pr)).then(() => setCopied(true), () => undefined); };
  const noResult = !!onRecheck && run.backend === 'cloud' && isFailed(run) && /^No result\b/.test(run.error ?? '');
  const recheck = async () => {
    setCheck({ busy: true });
    try { const r = await onRecheck!(run.id); setCheck({ text: r.found ? S.runRecheckFound : r.message || S.runRecheckNone }); } catch (e) { setCheck({ text: errorText(e) }); }
  };
  return (
    <ErrorFlyout open pin onClose={onClose} title={t('histRun', { kind: kindWord(run.kind), key: friendlyKey(run.key) })} className="rx-monfly" error={isFailed(run) ? run.error || S.runDetNoError : undefined} what={t('errRunWhat', { kind: kindWord(run.kind) })}>
      <p className="rx-hstat" data-status={run.status}><span className="rx-hico"><RunIcon r={run} /></span>{statusText(run)}</p>
      {isFailed(run) && <div className="rx-fsec"><div className="rx-qfly-h">{S.runDetError}</div><pre className="rx-det">{run.error || S.runDetNoError}</pre></div>}
      <dl className="rx-facts">
        {pr && <PrRows pr={pr} onOpen={onOpenPr} />}
        {cmd && <Fact name={S.runDetCommand}>{run.command ? <code className="rx-mono">{cmd}</code> : cmd}</Fact>}
        {run.exitCode !== undefined && <Fact name={S.runDetExit}><code className="rx-mono">{run.exitCode}</code></Fact>}
        <Fact name={S.runDetDuration}>{durText(runMs(run))}</Fact>
        {run.ranWith ? <Fact name={S.actDtRanWith}><CommandView text={run.ranWith} args={run.ranArgs} /></Fact> : <Fact name={S.runDetBackend}>{run.backend}</Fact>}
        <Fact name={S.runDetId}><code className="rx-mono">{run.id}</code></Fact>
      </dl>
      <div className="rx-fsec">
        <div className="rx-qfly-h" id="rx-run-tl">{S.runDetTimeline}</div>
        <ol className="rx-tline" aria-labelledby="rx-run-tl">
          <li><time className="rx-m rx-mono">{clock(Date.parse(run.startedAt))}</time>{t('runDetStarted', { n: run.attempt })}</li>
          {!Number.isNaN(ended) && <li data-status={run.status}><time className="rx-m rx-mono">{clock(ended)}</time>{statusText(run)}</li>}
        </ol>
      </div>
      <div className="rx-qfly-a">
        <span className="rx-m" role="status">{check.text ?? (copied ? S.runCopied : '')}</span>
        {noResult && <Button size="small" appearance="primary" icon={<ArrowSync16Regular />} disabled={check.busy} onClick={() => void recheck()}>{check.busy ? S.runRechecking : S.runRecheck}</Button>}
        <Button size="small" appearance="secondary" icon={<Copy16Regular />} onClick={copy}>{S.runCopy}</Button>
        {url && <Button size="small" appearance="secondary" icon={<Open16Regular />} onClick={() => onOpen(url)}>{t('runOpenPr', { pr: prName(run.key.replace(/#.*$/, ''), n) })}</Button>}
      </div>
    </ErrorFlyout>
  );
}

type Chip = 'runs' | 'pauses' | 'failures';
type Entry = { at: number; kind: 'run'; run: Run } | { at: number; kind: 'pause'; line: LogLine } | { at: number; kind: 'clean'; line: LogLine } | { at: number; kind: 'config'; note: Note } | { at: number; kind: 'step'; note: Note };

/** The flat icon of a click or a check. */
const StepIcon = ({ action }: { action?: string }) => (action === 'update-status' ? <ArrowClockwise16Regular aria-hidden /> : action === 'clear' || action === 'wip' ? <Dismiss16Regular aria-hidden /> : action === 'comment' ? <Comment16Regular aria-hidden /> : <KindIcon kind={(action ?? '') as ActionKind} />);
/** The words of a step: the host text, or a plain label for a known action with no text. @req FR:reactor/sweep-driver/monitor.table.step.wip */
const stepText = (n: Note): string => n.text || (n.action === 'wip' ? S.stepWip : n.text);
const stepMs = (n: Note) => Date.parse(n.at) || 0;
const absTime = (n: Note) => n.when ?? zonedTimeText(stepMs(n));
const stepPr = (n: Note, rows: QueueRow[]) => prOfRun({ key: n.key, repo: n.repo, number: n.number, title: n.title }, rows);

/**
 * One click or check: a flat icon, the time, what it was, the friendly repo, the PR and its title, and the outcome. It opens the details.
 * @req FR:reactor/sweep-driver/monitor.table.step
 */
function StepRow({ note, rows, onOpen }: { note: Note; rows: QueueRow[]; onOpen: () => void }) {
  const pr = stepPr(note, rows);
  return (
    <li className="rx-hli" data-kind="step" data-status={note.outcome === 'failed' ? 'failed' : 'done'}>
      <button type="button" className="rx-hlrow" aria-haspopup="dialog" onClick={onOpen}>
        <span className="rx-hico"><StepIcon action={note.action} /></span>
        <time className="rx-m rx-mono">{clock(stepMs(note))}</time>
        <span className="rx-grow rx-hname">{stepText(note)}{pr && <span className="rx-m"> · {prName(pr.repo, pr.number)}{pr.title ? ` ${pr.title}` : ''}</span>}</span>
        <span className="rx-hst">{note.outcome === 'failed' ? S.stepFailed : S.stepDone}</span>
      </button>
    </li>
  );
}

/** The details of a click or check: the cause in wrapped text, the repo and PR as links, and the time with its zone. @req FR:reactor/sweep-driver/monitor.table.step */
function StepFlyout({ note, rows, onOpenPr, onClose }: { note: Note | null; rows: QueueRow[]; onOpenPr: (url: string, external?: boolean) => void; onClose: () => void }) {
  if (!note) return null;
  const pr = stepPr(note, rows);
  const failed = note.outcome === 'failed';
  return (
    <ErrorFlyout open pin onClose={onClose} title={stepText(note)} className="rx-monfly" error={failed ? note.cause || S.runDetNoError : undefined} what={t('errStepWhat', { what: stepText(note) })}>
      <p className="rx-hstat" data-status={failed ? 'failed' : 'done'}><span className="rx-hico"><StepIcon action={note.action} /></span>{failed ? S.stepFailed : S.stepDone}</p>
      {failed && <div className="rx-fsec"><div className="rx-qfly-h">{S.runDetError}</div><pre className="rx-det">{note.cause || S.runDetNoError}</pre></div>}
      {note.items && note.items.length > 0 && <ul className="rx-fsec">{note.items.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      <dl className="rx-facts">
        {pr && <PrRows pr={pr} onOpen={onOpenPr} />}
        <Fact name={S.stepWhen}><time>{absTime(note)}</time></Fact>
      </dl>
    </ErrorFlyout>
  );
}

/**
 * One setting the owner changed: a settings icon, the setting in plain words, its key, and the old and the new value. It is no run, so it opens nothing.
 * @req FR:reactor/sweep-driver/monitor.table.config
 * @req FR:reactor/sweep-driver/config.history
 */
function ConfigLine({ note, at }: { note: Note; at: number }) {
  const value = (v?: string) => (v ? v : S.cfgNotSet);
  return (
    <li className="rx-srow rx-cfgl" data-kind="config">
      <span className="rx-hico"><Settings16Regular aria-hidden /></span>
      <time className="rx-m rx-mono">{clock(at)}</time>
      <span className="rx-grow">{t('histConfig', { name: settingName(note.key), from: value(note.from), to: value(note.to) })}</span>
      <code className="rx-m rx-mono rx-hid" title={note.key}>{note.key}</code>
    </li>
  );
}

/**
 * History: the finished runs and the pause, resume, and hold events in one list, newest first, with filter chips and Clear failed runs.
 * A run row is one button: a small status icon, the PR and kind, the status in plain words, the duration, and the run id, muted. It opens the run's details.
 * @req FR:reactor/sweep-driver/monitor.table
 * @req FR:reactor/sweep-driver/monitor.table.order
 * @req FR:reactor/sweep-driver/monitor.table.chips
 * @req FR:reactor/sweep-driver/monitor.table.gaveup
 * @req FR:reactor/sweep-driver/monitor.table.row
 * @req FR:reactor/sweep-driver/monitor.procs.once
 * @req FR:reactor/sweep-driver/monitor.clear
 * @req FR:reactor/sweep-driver/monitor.log
 * @req FR:reactor/sweep-driver/monitor.procs.empty
 */
function HistorySection({ driver, rows }: { driver: Driver; rows: QueueRow[] }) {
  const [chips, setChips] = useState<Set<Chip>>(new Set());
  const [cleared, setCleared] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [step, setStep] = useState<Note | null>(null);
  const failed = driver.runs.filter(isFailed).length;
  const clear = async () => { const n = await driver.clearFailed(); setCleared(n === 0 ? S.monClearNone : n === 1 ? S.monClearedOne : t('monCleared', { n })); };
  const all: Entry[] = [
    ...driver.runs.filter((r) => !isActive(r)).map((run) => ({ at: Date.parse(run.endedAt ?? run.startedAt) || 0, kind: 'run' as const, run })),
    ...driver.log.map((line) => ({ at: line.at, kind: 'pause' as const, line })),
    // Each request the host removed because it no longer applies. @req FR:reactor/sweep-driver/clean.log
    ...(driver.view?.cleaned ?? []).map((c) => ({ at: Date.parse(c.at) || 0, kind: 'clean' as const, line: { at: Date.parse(c.at) || 0, text: t('histCleaned', { reason: c.reason, kind: kindWord(c.kind), key: shortKey(c.key) }) } })),
    ...(driver.view?.notes ?? []).filter((n) => n.kind === 'config').map((note) => ({ at: Date.parse(note.at) || 0, kind: 'config' as const, note })),
    ...(driver.view?.notes ?? []).filter((n) => n.kind === 'action' || n.kind === 'check').map((note) => ({ at: Date.parse(note.at) || 0, kind: 'step' as const, note })),
  ].sort((a, b) => b.at - a.at);
  const shown = chips.size === 0 ? all : all.filter((e) => (e.kind === 'run' ? chips.has('runs') || (chips.has('failures') && isFailed(e.run)) : e.kind === 'clean' ? chips.has('runs') : e.kind === 'step' ? chips.has('runs') || (chips.has('failures') && e.note.outcome === 'failed') : e.kind === 'config' ? false : chips.has('pauses')));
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
          ? <p className="rx-note rx-srow">{S.listEmpty}</p>
          : <ul className="rx-monlog" aria-label={S.histTitle}>
              {shown.map((e, i) => e.kind === 'run'
                ? <li key={e.run.id} className="rx-hli" data-kind="run" data-status={e.run.status}>
                    <button type="button" className="rx-hlrow" aria-haspopup="dialog" onClick={() => setOpen(e.run.id)}>
                      <span className="rx-hico"><RunIcon r={e.run} /></span>
                      <time className="rx-m rx-mono">{e.at ? clock(e.at) : '–'}</time>
                      <span className="rx-grow rx-hname">{t('histRun', { kind: kindWord(e.run.kind), key: shortKey(e.run.key) })}</span>
                      <span className="rx-hst">{statusText(e.run)}</span>
                      <span className="rx-hdur rx-m">{durText(runMs(e.run))}</span>
                      <code className="rx-m rx-mono rx-hid">{shortId(e.run.id)}</code>
                    </button>
                  </li>
                : e.kind === 'step'
                  ? <StepRow key={`${e.at}-${i}`} note={e.note} rows={rows} onOpen={() => setStep(e.note)} />
                : e.kind === 'config'
                  ? <ConfigLine key={`${e.at}-${i}`} note={e.note} at={e.at} />
                  : <li key={`${e.at}-${i}`} className="rx-srow" data-kind={e.kind}><span className="rx-hico" /><time className="rx-m rx-mono">{clock(e.at)}</time><span className="rx-grow">{e.line.text}</span></li>)}
            </ul>}
      </div>
      <StepFlyout note={step} rows={rows} onOpenPr={(url, external) => (external ? driver.host.open(url, { external: true }) : driver.host.open(url))} onClose={() => setStep(null)} />
      <RunFlyout run={driver.runs.find((r) => r.id === open) ?? null} rows={rows} onOpen={(url) => driver.host.open(url, { external: true })} onOpenPr={(url, external) => (external ? driver.host.open(url, { external: true }) : driver.host.open(url))} onRecheck={driver.host.recheckCloudRun ? async (id) => { const r = await driver.host.recheckCloudRun!(id); driver.refresh(); return r; } : undefined} onClose={() => setOpen(null)} />
    </section>
  );
}

/** Reads the queue while Monitoring shows, and the usage while the System tab or the Reactor scope needs it, at the rate of the driver poll. */
function useLive(driver: Driver, usageOn: boolean) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [queued, setQueued] = useState<Queued[]>([]);
  const ref = useRef(driver);
  ref.current = driver;
  const read = useCallback(() => { void ref.current.readQueued().then(setQueued); }, []);
  useEffect(() => { read(); const id = setInterval(read, POLL_MS); return () => clearInterval(id); }, [read]);
  useEffect(() => {
    if (!usageOn) return;
    const get = () => { void ref.current.readUsage(7).then((u) => { if (u) setUsage(u); }); };
    get();
    const id = setInterval(get, POLL_MS);
    return () => clearInterval(id);
  }, [usageOn]);
  return { usage, queued, read };
}

/**
 * The Monitoring view. Esc closes it when nothing else took the key.
 * @req FR:reactor/sweep-driver/monitor.page
 * @req FR:reactor/sweep-driver/monitor.order
 * @req FR:reactor/sweep-driver/breaker.fatal
 * @req FR:reactor/sweep-driver/breaker.notice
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
  const causes = view ? causesOf(view) : [];
  // A callout action lights its tile for 2 seconds. @req FR:reactor/board-page/look.callout.cta.target
  const [hl, setHl] = useState<string | undefined>(() => takeHighlight());
  useEffect(() => { const on = (e: Event) => { takeHighlight(); setHl((e as CustomEvent<string>).detail); }; window.addEventListener('rx-hl', on); return () => window.removeEventListener('rx-hl', on); }, []);
  useEffect(() => { if (!hl) return; const id = setTimeout(() => setHl(undefined), HIGHLIGHT_MS); return () => clearTimeout(id); }, [hl]);
  const [tab, setTab] = useState<Tab>(() => { const k = location.hash.replace(/^#\/?/, '').split('/')[1] as Tab; return (['overview', 'activity', 'github', 'system', 'history'] as string[]).includes(k) ? k : 'overview'; });
  // Monitoring counts Reactor and outside work together: Hybrid. @req FR:reactor/sweep-driver/monitor.scope
  const live = useLive(driver, tab === 'system' || tab === 'overview');
  const card = useMeterCards(driver, 'hybrid', live.usage);
  const now = driver.now();
  const activity = <><Kpis id="rx-mon-act" title={S.monActivity} cards={[card('sessions'), card('servers'), storageOurs(view?.workspace)]} /><QuickRow q={view?.flyout?.quickSlots} /></>;
  const github = <Kpis id="rx-mon-gh" title={S.monGithub} cards={githubCards(view, now)} />;
  const system = <Kpis id="rx-mon-sys" title={S.monSystem} cards={[card('cpu'), card('mem'), storageSystem(view?.workspace, hl === DISK_TILE)]} />;
  const cancel = async (q: Queued) => { await driver.cancelQueued(q); live.read(); };
  const [force, setForce] = useState(false);
  // Another view can send Monitoring to a tab, such as the Servers of the Sweep flyout. @req FR:reactor/sweep-driver/gauge.popover.servers.open
  useEffect(() => { const go = (e: Event) => { const k = (e as CustomEvent<string>).detail as Tab; if (['overview', 'activity', 'github', 'system', 'history'].includes(k)) setTab(k); }; window.addEventListener('rx-mon-tab', go); return () => window.removeEventListener('rx-mon-tab', go); }, []);
  return (
    <main className="rx-set rx-mon" aria-label={S.monTitle}>
      <div className="rx-sc rx-monc">
        <div className="rx-monh">
          <h2 className="rx-sr">{S.monTitle}</h2>
          {view && view.enabled && (
            <Menu>
              <MenuTrigger disableButtonEnhancement><Button appearance="subtle" className="rx-tbb" icon={<MoreHorizontal16Regular />} aria-label={S.monGlobal} title={S.monGlobal} /></MenuTrigger>
              <MenuPopover><MenuList><MenuItem icon={<Stop16Filled />} onClick={() => setForce(true)}>{S.monForce}</MenuItem></MenuList></MenuPopover>
            </Menu>
          )}
        </div>
        <ForceConfirm open={force} onForce={() => { setForce(false); void driver.forceStop(); }} onCancel={() => setForce(false)} />
        {driver.error && <p className="rx-err" role="alert">{driver.error}</p>}
        {/* The same colored banner as the flyout, so a held or limited Auto-sweep draws the eye. @req FR:reactor/sweep-driver/status.banner.monitoring */}
        {causes.length > 0 && view?.state === 'running' && <SweepBanner causes={causes} here={{ monitoring: true, tab, canReveal: !!driver.host.revealLog }} onAction={(a) => { runCauseAction(a, { resume: () => void driver.setPaused(false), signin: () => void driver.setPaused(false), setup: () => void driver.autoRun.setup(), check: () => void driver.checkAgain(), storage: () => { setTab('system'); setHl(DISK_TILE); }, folder: () => void driver.host.revealLog?.() }, { monitoring: true, tab, canReveal: !!driver.host.revealLog }); }} />}
        {view && view.enabled && view.state !== 'running' && view.state !== 'off' && <div className="rx-stopped"><StopCard driver={driver} onSettings={onSettings} /></div>}
        <TabList className="rx-montabs" aria-label={S.monTabs} selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as Tab)}>
          {([['overview', S.monTabOverview], ['activity', S.monTabActivity], ['github', S.monTabGithub], ['system', S.monTabSystem], ['history', S.monTabHistory]] as const).map(([k, label]) => <Tab key={k} value={k}>{label}</Tab>)}
        </TabList>
        {view ? null : <p className="rx-note" role="status">{S.monLoading}</p>}
        {tab === 'overview' && <>{activity}{github}{system}</>}
        {tab === 'activity' && <>
          {activity}
          <QueuedSection items={live.queued} rows={rows} runs={driver.runs} now={now} waiting={view?.autoWaiting ?? 0} parked={view?.parked ?? []} queue={view?.queue} totals={view ? queueTotals(view, driver.runs.filter(isActive).length) : { running: 0, queued: 0, parked: 0 }} onCancel={(q) => void cancel(q)} />
          <SessionsSection driver={driver} rows={rows} meter={view ? meterOf(view, 'sessions') : undefined} />
          <ServersSection driver={driver} meter={view ? meterOf(view, 'servers') : undefined} />
        </>}
        {tab === 'github' && <>{github}<ChecksSection driver={driver} /></>}
        {tab === 'system' && <>{system}<SystemLists view={view} usage={live.usage} /></>}
        {tab === 'history' && <HistorySection driver={driver} rows={rows} />}
      </div>
    </main>
  );
}
