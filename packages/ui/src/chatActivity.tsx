/**
 * The activity of a PR as compact rows of its chat: what Reactor and Tori did for the PR, by time, with a state chip that updates in place.
 * @req FR:reactor/chat/read.activity
 */
import { useEffect, useState } from 'react';
import { Button, Clock16Regular, Spinner } from './genesis';
import { StatusIcon } from './statusIcon';
import type { ActivityEvent } from './chat';
import { S, t } from './strings';

/** What the thread does not show: the rows of pin and refresh, and a saved note that the thread shows as a message. */
const QUIET = new Set(['pin', 'unpin', 'refresh']);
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

/** One compact row: icon, text, chip. Details opens what the host recorded: the states with their times, the reason, Retry, and Open log. A held row says why and starts anyway. */
export function ActivityBody({ ev, retry, startAnyway, log, expand }: { ev: ActivityEvent; retry?: ((e: ActivityEvent) => void) | undefined; startAnyway?: (() => void) | undefined; log?: (() => void) | undefined; expand?: boolean | undefined }) {
  const [open, setOpen] = useState(!!expand);
  useEffect(() => { if (expand) setOpen(true); }, [expand]);
  const ended = ev.state === 'failed' || ev.state === 'cancelled';
  const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  // Only what the host recorded: its trail, else its last state and time.
  const steps = ev.trail?.length ? ev.trail : [{ at: ev.updated, state: ev.state, ...(ev.reason ? { reason: ev.reason } : {}) }];
  const label = (s: string) => CHIP[s as ActivityEvent['state']] || s;
  return (
    <div className="rx-actrow" data-state={ev.state} data-kind={ev.kind}>
      <StateIcon state={ev.state} />
      <span className="rx-acttext">{ev.text}</span>
      {CHIP[ev.state] && <span className="rx-actchip" data-state={ev.state}>{CHIP[ev.state]}</span>}
      {ended && <>
        <Button size="small" appearance="transparent" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{S.notifyDetails}</Button>
        {retry && <Button size="small" appearance="transparent" onClick={() => retry(ev)}>{S.actRetry}</Button>}
      </>}
      {ev.state === 'held' && startAnyway && <Button size="small" appearance="transparent" onClick={startAnyway}>{S.actStartAnyway}</Button>}
      {ev.state === 'held' && ev.reason && <span className="rx-actreason">{ev.reason}</span>}
      {ended && open && (
        <div className="rx-actdet">
          <ul>{steps.map((s, i) => <li key={i}>{t('actAt', { state: label(s.state), time: time(s.at) })}{s.reason ? ` · ${s.reason}` : ''}</li>)}</ul>
          {!steps.some((s) => s.reason) && <span className="rx-actreason">{S.actNoCause}</span>}
          {log && <Button size="small" appearance="transparent" onClick={log}>{S.actOpenLog}</Button>}
        </div>
      )}
    </div>
  );
}
