/**
 * Monitoring, in the window in place of the board, in one column: the stop card, Capacity, Queued, Sessions, Servers, and History. Each detail opens in the full-height flyout.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Broom16Regular, Button, Checkmark16Regular, CheckmarkCircle16Regular, Circle16Regular, ClockAlarm16Regular, Copy16Regular, DataUsage16Regular, Dismiss16Regular, DismissCircle16Regular, ErrorCircle16Regular, Open16Regular, PauseCircle16Regular, ToggleButton } from './genesis';
import { cpuText, durText, isActive, isFailed, memText, meterOf, meterTone, newestFirst, prUrl, runMs, shortId, shortKey, sparkPoints, statusText, type Meter, type MeterKind, type Proc, type Run, type Usage } from './capacity';
import { POLL_MS, type Driver, type LogLine, type Queued } from './driver';
import { Flyout } from './flyout';
import { queuedCommand, queuedKind, queuedNumber, stillNeeded } from './queued';
import { StopCard } from './StopCard';
import { CauseList, UsageBlock } from './UsageBlock';
import { S, actionName, ageText, flatTitle, t } from './strings';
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

/** The words of a kind: `Review`, or the kind itself for a kind with no action name. */
const kindWord = (kind: string): string => (['review', 'sweep', 'assist', 'autopilot'].includes(kind) ? actionName(kind as 'review') : kind.charAt(0).toUpperCase() + kind.slice(1));

/**
 * Capacity: the four meters with no card around them, the cause of each pressing metric, and the link to the machine flyout.
 * @req FR:reactor/sweep-driver/monitor.meters
 * @req FR:reactor/sweep-driver/monitor.order
 * @req FR:reactor/sweep-driver/monitor.usage
 * @req FR:reactor/sweep-driver/monitor.usage.open
 */
function CapacitySection({ driver, onMachine }: { driver: Driver; onMachine: () => void }) {
  const { view, history } = driver;
  return (
    <section aria-labelledby="rx-mon-cap" className="rx-capw">
      <Lab id="rx-mon-cap" title={S.monMeters} />
      <div className="rx-mgrid">
        {view ? KINDS.map(([k, w]) => { const m = view.capacity.meters.find((x) => x.kind === k); return m ? <MeterCard key={k} name={S[w]} meter={m} history={history[k]} /> : null; }) : <p className="rx-note" role="status">{S.monLoading}</p>}
      </div>
      <CauseList view={view} />
      <Button appearance="transparent" size="small" className="rx-capmore" icon={<DataUsage16Regular />} aria-haspopup="dialog" onClick={onMachine}>{S.monMachineLink}</Button>
    </section>
  );
}

/** One table of processes in the machine flyout, with the process id. @req FR:reactor/sweep-driver/monitor.procs.command */
function ProcTable({ id, title, list, usage, none }: { id: string; title: string; list: Proc[]; usage: Usage | null; none: string }) {
  const cols = [S.procColPid, S.procColApp, S.procColCommand, S.procColMem, S.procColCpu, S.procColBy];
  return (
    <section className="rx-mach" aria-labelledby={id}>
      <h3 id={id} className="rx-useh">{title}</h3>
      <div className="rx-tbl rx-mtbl">
        <table aria-labelledby={id}>
          <thead><tr>{cols.map((h, i) => <th key={h} scope="col" className={i === 0 || i === 3 || i === 4 ? 'rx-num' : undefined}>{h}</th>)}</tr></thead>
          <tbody>
            {!usage && <tr><td colSpan={6} className="rx-note">{S.useLoading}</td></tr>}
            {usage && !usage.ok && <tr><td colSpan={6} className="rx-note">{t('useUnreadable')}</td></tr>}
            {usage?.ok && list.length === 0 && <tr><td colSpan={6} className="rx-note">{none}</td></tr>}
            {list.map((p) => (
              <tr key={p.pid}>
                <td className="rx-num rx-m">{p.pid}</td>
                <th scope="row">{p.label}</th>
                <td className="rx-cmd"><code className="rx-mono" title={p.command}>{p.command}</code></td>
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

/**
 * The machine flyout: the top users, then every Claude Code session and every server on the machine, Reactor or not. Read-only.
 * @req FR:reactor/sweep-driver/monitor.usage
 * @req FR:reactor/sweep-driver/monitor.usage.kind
 * @req FR:reactor/sweep-driver/monitor.flyout
 * @req FR:reactor/sweep-driver/usage.block.count
 * @req FR:reactor/sweep-driver/usage.readonly
 */
function MachineFlyout({ open, view, usage, onClose }: { open: boolean; view: Driver['view']; usage: Usage | null; onClose: () => void }) {
  return (
    <Flyout open={open} onClose={onClose} title={S.monMachineTitle} width="lg" className="rx-monfly">
      <UsageBlock view={view} usage={usage} />
      <ProcTable id="rx-mach-ses" title={S.monMachineSessions} list={(usage?.ok ? usage.sessionList : undefined) ?? []} usage={usage} none={S.procNoSessionsFound} />
      <ProcTable id="rx-mach-srv" title={S.monMachineServers} list={(usage?.ok ? usage.serverList : undefined) ?? []} usage={usage} none={S.procNoServers} />
    </Flyout>
  );
}

/** One labelled fact of a flyout. */
const Fact = ({ name, children }: { name: string; children: ReactNode }) => <><dt>{name}</dt><dd>{children}</dd></>;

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
    <Flyout open onClose={onClose} title={t('queuedFlyTitle', { kind, key: q.key })} className="rx-monfly">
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
 */
function QueuedSection({ items, rows, runs, now, onCancel }: { items: Queued[]; rows: QueueRow[]; runs: Run[]; now: number; onCancel: (q: Queued) => void }) {
  const [open, setOpen] = useState<Queued | null>(null);
  const rowOf = (key: string) => rows.find((r) => `${r.repo}#${r.number}`.toLowerCase() === key.toLowerCase());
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
                <tr key={`${q.key}|${q.kind}`} className="rx-qrow" onClick={(e) => { (e.currentTarget as HTMLElement).querySelector('button')?.focus(); setOpen(q); }}>
                  <th scope="row"><span className="rx-m">{q.key.replace(/#.*$/, '')}</span><span className="rx-qnum">#{queuedNumber(q.key)}</span></th>
                  <td><button type="button" className="rx-qopen" aria-label={t('queuedOpen', { kind: kind.toLowerCase(), key: q.key })} aria-haspopup="dialog">{row ? row.title : S.queuedCardGone}</button></td>
                  <td>{kind}</td>
                  <td>{age(now, q.at)}</td>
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

/**
 * The active agent sessions: each active run of Reactor once, with its figures and Stop, then each other session, Reactor first.
 * @req FR:reactor/sweep-driver/monitor.procs
 * @req FR:reactor/sweep-driver/monitor.procs.active
 * @req FR:reactor/sweep-driver/monitor.procs.once
 * @req FR:reactor/sweep-driver/monitor.procs.empty
 * @req FR:reactor/sweep-driver/monitor.procs.folder
 * @req FR:reactor/sweep-driver/monitor.procs.command
 * @req FR:reactor/sweep-driver/governor.census.list
 * @req FR:reactor/sweep-driver/usage.block.count
 */
function SessionsSection({ driver, usage, meter }: { driver: Driver; usage: Usage | null; meter?: Meter }) {
  const now = driver.now();
  const live = newestFirst(driver.runs.filter(isActive));
  const keys = new Set(live.map((r) => r.key));
  const others = (usage?.ok ? usage.sessionList : undefined)?.filter((p) => !(p.reactor && p.run && keys.has(p.run))) ?? [];
  const cols = [S.sessColSession, S.sessColFolder, S.sessColKind, S.sessColBy, S.sessColAge, S.procColCpu, S.procColMem, S.sessColStatus, S.sessColStop];
  // The folder of a run comes from its process in the census. @req FR:reactor/sweep-driver/monitor.procs.folder
  const folderOf = (key: string) => (usage?.ok ? usage.sessionList : undefined)?.find((p) => p.reactor && p.run === key && p.folder)?.folder;
  const empty = !usage ? S.useLoading : !usage.ok ? t('useUnreadable') : S.procNoSessionsFound;
  return (
    <section aria-labelledby="rx-proc-sessions">
      <Lab id="rx-proc-sessions" title={S.procSessions}>{splitText('sessions', usage) && <span>{splitText('sessions', usage)}</span>}{meter && <span>{t('procLimit', { used: meter.used, limit: meter.limit })}</span>}</Lab>
      <div className="rx-card rx-tbl rx-mtbl">
        <table>
          <thead><tr>{cols.map((h, i) => <th key={h} scope="col" className={i === 5 || i === 6 ? 'rx-num' : undefined}>{h}</th>)}</tr></thead>
          <tbody>
            {live.length === 0 && others.length === 0 && <tr><td colSpan={9} className="rx-note">{empty}</td></tr>}
            {live.map((r) => (
              <tr key={r.id}>
                <th scope="row" title={r.key}>{shortKey(r.key)}</th>
                <td>{folderOf(r.key) ?? '–'}</td>
                <td className="rx-cmd">{r.kind}</td>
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
                <td>{p.folder ?? '–'}</td>
                <td className="rx-cmd"><code className="rx-mono" title={p.command}>{p.command}</code></td>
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
 * @req FR:reactor/sweep-driver/monitor.procs.command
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
                <td className="rx-cmd"><code className="rx-mono" title={p.command}>{p.command}</code></td>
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
function runText(r: Run): string {
  const lines: [string, string | undefined][] = [
    [S.runDetStatus, statusText(r)], [S.runDetError, r.error], [S.runDetCommand, runCommand(r) || undefined], [S.runDetExit, r.exitCode === undefined ? undefined : String(r.exitCode)],
    [S.runDetDuration, durText(runMs(r))], [S.runDetBackend, r.backend], [S.runDetId, r.id], [t('runDetStarted', { n: r.attempt }), r.startedAt], [statusText(r), r.endedAt],
  ];
  return [t('histRun', { kind: kindWord(r.kind), key: r.key }), ...lines.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)].join('\n');
}

/**
 * The details of one finished run, in the full-height flyout: the status, the error, the command, the exit code, the duration, the timeline, Copy, and the PR link.
 * @req FR:reactor/sweep-driver/monitor.flyout
 * @req FR:reactor/sweep-driver/monitor.table.detail
 */
function RunFlyout({ run, onOpen, onClose }: { run: Run | null; onOpen: (url: string) => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { setCopied(false); }, [run?.id]);
  useEffect(() => { if (!copied) return; const id = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(id); }, [copied]);
  if (!run) return null;
  const cmd = runCommand(run);
  const url = prUrl(run.key);
  const n = queuedNumber(run.key);
  const ended = run.endedAt ? Date.parse(run.endedAt) : NaN;
  const copy = () => { void navigator.clipboard?.writeText(runText(run)).then(() => setCopied(true), () => undefined); };
  return (
    <Flyout open onClose={onClose} title={t('histRun', { kind: kindWord(run.kind), key: run.key })} className="rx-monfly">
      <p className="rx-hstat" data-status={run.status}><span className="rx-hico"><RunIcon r={run} /></span>{statusText(run)}</p>
      {isFailed(run) && <div className="rx-fsec"><div className="rx-qfly-h">{S.runDetError}</div><pre className="rx-det">{run.error || S.runDetNoError}</pre></div>}
      <dl className="rx-facts">
        {cmd && <Fact name={S.runDetCommand}>{cmd}</Fact>}
        {run.exitCode !== undefined && <Fact name={S.runDetExit}><code className="rx-mono">{run.exitCode}</code></Fact>}
        <Fact name={S.runDetDuration}>{durText(runMs(run))}</Fact>
        <Fact name={S.runDetBackend}>{run.backend}</Fact>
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
        <span className="rx-m" role="status">{copied ? S.runCopied : ''}</span>
        <Button size="small" appearance="secondary" icon={<Copy16Regular />} onClick={copy}>{S.runCopy}</Button>
        {url && <Button size="small" appearance="secondary" icon={<Open16Regular />} onClick={() => onOpen(url)}>{t('runOpenPr', { n })}</Button>}
      </div>
    </Flyout>
  );
}

type Chip = 'runs' | 'pauses' | 'failures';
type Entry = { at: number; kind: 'run'; run: Run } | { at: number; kind: 'pause'; line: LogLine } | { at: number; kind: 'clean'; line: LogLine };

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
 */
function HistorySection({ driver }: { driver: Driver }) {
  const [chips, setChips] = useState<Set<Chip>>(new Set());
  const [cleared, setCleared] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const failed = driver.runs.filter(isFailed).length;
  const clear = async () => { const n = await driver.clearFailed(); setCleared(n === 0 ? S.monClearNone : n === 1 ? S.monClearedOne : t('monCleared', { n })); };
  const all: Entry[] = [
    ...driver.runs.filter((r) => !isActive(r)).map((run) => ({ at: Date.parse(run.endedAt ?? run.startedAt) || 0, kind: 'run' as const, run })),
    ...driver.log.map((line) => ({ at: line.at, kind: 'pause' as const, line })),
    // Each request the host removed because it no longer applies. @req FR:reactor/sweep-driver/clean.log
    ...(driver.view?.cleaned ?? []).map((c) => ({ at: Date.parse(c.at) || 0, kind: 'clean' as const, line: { at: Date.parse(c.at) || 0, text: t('histCleaned', { reason: c.reason, kind: kindWord(c.kind), key: shortKey(c.key) }) } })),
  ].sort((a, b) => b.at - a.at);
  const shown = chips.size === 0 ? all : all.filter((e) => (e.kind === 'run' ? chips.has('runs') || (chips.has('failures') && isFailed(e.run)) : e.kind === 'clean' ? chips.has('runs') : chips.has('pauses')));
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
                ? <li key={e.run.id} className="rx-hli" data-kind="run" data-status={e.run.status}>
                    <button type="button" className="rx-hrow" aria-haspopup="dialog" onClick={() => setOpen(e.run.id)}>
                      <span className="rx-hico"><RunIcon r={e.run} /></span>
                      <time className="rx-m rx-mono">{e.at ? clock(e.at) : '–'}</time>
                      <span className="rx-grow rx-hname">{t('histRun', { kind: kindWord(e.run.kind), key: shortKey(e.run.key) })}</span>
                      <span className="rx-hst">{statusText(e.run)}</span>
                      <span className="rx-hdur rx-m">{durText(runMs(e.run))}</span>
                      <code className="rx-m rx-mono rx-hid">{shortId(e.run.id)}</code>
                    </button>
                  </li>
                : <li key={`${e.at}-${i}`} className="rx-srow" data-kind={e.kind}><span className="rx-hico" /><time className="rx-m rx-mono">{clock(e.at)}</time><span className="rx-grow">{e.line.text}</span></li>)}
            </ul>}
      </div>
      <RunFlyout run={driver.runs.find((r) => r.id === open) ?? null} onOpen={(url) => driver.host.open(url, { external: true })} onClose={() => setOpen(null)} />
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
  const [machine, setMachine] = useState(false);
  return (
    <main className="rx-set rx-mon" aria-label={S.monTitle}>
      <div className="rx-sc rx-monc">
        <h2 className="rx-st">{S.monTitle}</h2>
        {driver.error && <p className="rx-err" role="alert">{driver.error}</p>}
        {view && (view.state !== 'running' || !view.enabled) && <div className="rx-stopped"><StopCard driver={driver} offToo onSettings={onSettings} /></div>}
        <CapacitySection driver={driver} onMachine={() => { setMachine(true); live.read(); }} />
        <QueuedSection items={live.queued} rows={rows} runs={driver.runs} now={driver.now()} onCancel={(q) => void cancel(q)} />
        <SessionsSection driver={driver} usage={live.usage} meter={view ? meterOf(view, 'sessions') : undefined} />
        <ServersSection usage={live.usage} meter={view ? meterOf(view, 'servers') : undefined} />
        <HistorySection driver={driver} />
        <MachineFlyout open={machine} view={view} usage={live.usage} onClose={() => setMachine(false)} />
      </div>
    </main>
  );
}
