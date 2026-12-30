/**
 * The activity of a PR as compact rows of its chat: what Reactor and Tori did for the PR, by time, with a state chip that updates in place.
 * @req FR:reactor/chat/read.activity
 */
import { CommandView } from './commandView';
import { useEffect, useState } from 'react';
import { Button, Clock16Regular, Spinner } from './genesis';
import { StatusIcon } from './statusIcon';
import type { ActivityEvent } from './chat';
import type { NoteFix } from './noteFix';
import { S, t } from './strings';
import { secondsText } from './format';

/** What the thread does not show: the rows of pin, and a saved note that the thread shows as a message. */
const QUIET = new Set(['pin', 'unpin']);
export const visibleActivity = (events: readonly ActivityEvent[], thread: ReadonlySet<string>): ActivityEvent[] => events.filter((e) => !QUIET.has(e.kind) && !thread.has(e.id));

/** The rows by time; a row with the same id replaces the earlier one in place. */
export function mergeActivity(base: readonly ActivityEvent[], events: readonly ActivityEvent[]): ActivityEvent[] {
  const byId = new Map<string, ActivityEvent>();
  for (const e of [...base, ...events]) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

/** The words of the state chip. */
export const CHIP: Record<ActivityEvent['state'], string> = {
  requested: S.actChipRequested, queued: S.actChipQueued, started: S.actChipStarted, done: S.actChipDone, failed: S.actChipFailed, cancelled: S.actChipCancelled,
  held: S.actChipHeld, saved: S.actChipSaved, delivered: S.actChipDelivered, acked: S.actChipAcked, info: '',
};

/** The icon of a state: a spinner while it works, the pause of a clock while it is held, a check when done, a warning when it failed. */
function StateIcon({ state }: { state: ActivityEvent['state'] }) {
  const working = state === 'requested' || state === 'queued' || state === 'started';
  return (
    <span className="rx-acticon" data-state={state} aria-hidden>
      {working ? <Spinner size="extra-tiny" /> : state === 'held' ? <Clock16Regular /> : <StatusIcon tone={state === 'failed' || state === 'cancelled' ? 'warning' : state === 'info' ? 'info' : 'success'} />}
    </span>
  );
}

/** How long a run took, as 1m 0s. */
const span = (ms: number): string => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };

/** The fields of a row detail, only what the host recorded. */
function fields(ev: ActivityEvent, time: (iso: string) => string): [string, string][] {
  const d = ev.detail ?? {};
  const out: [string, string | undefined][] = [
    [S.actDtTrigger, d.trigger], [S.actDtAsked, d.asked], [S.actDtReason, d.reason ?? ev.reason], [S.actDtBy, d.by ?? ev.by],
    [S.actDtQueued, d.queuedAt ? time(d.queuedAt) : undefined], [S.actDtStarted, d.startedAt ? time(d.startedAt) : undefined], [S.actDtEnded, d.endedAt ? time(d.endedAt) : undefined],
    [S.actDtDuration, d.durationMs !== undefined ? span(d.durationMs) : undefined], [S.actDtResult, d.outcome], [S.actDtRun, d.runId], [S.actDtSession, d.sessionId], [S.actDtRanWith, d.ranWith],
  ];
  return out.filter((x): x is [string, string] => !!x[1]);
}

/**
 * One compact row: icon, the one-line summary of the host, and a chip. Every row opens its detail: what the host recorded, with the times of its states, Retry, and Open log.
 * A held row says why and starts anyway. The page never guesses a cause: it says so only when the host flags that it recorded none.
 */
export function ActivityBody({ ev, retry, startAnyway, log, expand, fix, fixState, fixOff, onFix }: { fix?: NoteFix | undefined; /** `busy` while it is sent, `done` once it was. */ fixState?: 'busy' | 'done' | undefined; /** Nothing can run it yet. */ fixOff?: boolean | undefined; onFix?: ((f: NoteFix) => void) | undefined; ev: ActivityEvent; retry?: ((e: ActivityEvent) => void) | undefined; startAnyway?: (() => void) | undefined; log?: (() => void) | undefined; expand?: boolean | undefined }) {
  const [open, setOpen] = useState(!!expand);
  useEffect(() => { if (expand) setOpen(true); }, [expand]);
  const ended = ev.state === 'failed' || ev.state === 'cancelled';
  const time = secondsText;
  const label = (s: string) => CHIP[s as ActivityEvent['state']] || s;
  const dl = fields(ev, time);
  const trail = ev.trail?.length ? ev.trail : [{ at: ev.updated, state: ev.state }];
  const has = dl.length > 0 || trail.length > 0 || ended;
  const line = (
    <div className={ev.separator ? 'rx-actrow rx-actsep' : 'rx-actrow'} data-state={ev.state} data-kind={ev.kind}>
      {!ev.separator && <StateIcon state={ev.state} />}
      <span className="rx-acttext">{ev.summary || ev.text}</span>
      {/* The session of a cloud run is one click from its line. @req FR:reactor/chat/activity.place */}
      {ev.separator && ev.detail?.url && <Button size="small" appearance="transparent" onClick={() => window.open(ev.detail!.url, '_blank', 'noopener')}>{S.actDtLink}</Button>}
      {!ev.separator && CHIP[ev.state] && <span className="rx-actchip" data-state={ev.state}>{CHIP[ev.state]}</span>}
      {has && <Button size="small" appearance="transparent" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{S.notifyDetails}</Button>}
      {/* One click on the fix of the newest such note. @req FR:reactor/chat/read.activity.fix */}
      {fix && onFix && <Button size="small" appearance="transparent" title={fix.prompt} disabled={!!fixState || fixOff} onClick={() => onFix(fix)}>{fixState === 'done' ? (fix.post ? S.fixAdded : S.fixSent) : fix.label}</Button>}
      {ended && retry && <Button size="small" appearance="transparent" onClick={() => retry(ev)}>{S.actRetry}</Button>}
      {ev.state === 'held' && startAnyway && <Button size="small" appearance="transparent" onClick={startAnyway}>{S.actStartAnyway}</Button>}
      {ev.state === 'held' && ev.reason && !ev.summary?.includes(ev.reason) && <span className="rx-actreason">{ev.reason}</span>}
      {has && open && (
        <div className="rx-actdet">
          {dl.length > 0 && <dl>{dl.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{k === S.actDtRanWith ? <CommandView text={v} args={ev.detail?.ranArgs} /> : v}</dd></div>)}</dl>}
          {trail.length > 0 && <ul>{trail.map((s, i) => <li key={i}>{t('actAt', { state: label(s.state), time: time(s.at) })}{s.reason ? ` · ${s.reason}` : ''}</li>)}</ul>}
          {ended && ev.noReason && !dl.some(([k]) => k === S.actDtReason) && <span className="rx-actreason">{S.actNoCause}</span>}
          {log && ended && <Button size="small" appearance="transparent" onClick={log}>{S.actOpenLog}</Button>}
          {!ev.separator && ev.detail?.url && <Button size="small" appearance="transparent" onClick={() => window.open(ev.detail!.url, '_blank', 'noopener')}>{S.actDtLink}</Button>}
        </div>
      )}
    </div>
  );
  return ev.before ? <><div className="rx-actrow rx-actsep">{ev.before}</div>{line}</> : line;
}
