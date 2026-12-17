/**
 * The Sweep card of Settings, in one block: the sweep manager (identity, status, Start, folder), then the Auto-run status row, then its limits as sliders.
 * The limits fold away behind one summary line, because the defaults suit most owners. The limits sit nested in the same tinted, indented block as the repos of a collection.
 */
import { useId, useState, type ReactNode } from 'react';
import { Button, ChevronRight16Regular, Edit16Regular, InfoLabel, Input, Slider, Warning16Regular } from './genesis';
import { ManagerRows } from './AgentSettings';
import type { Driver } from './driver';
import { AutoSetup } from './autoRun';
import { autoOn, limitsOf, whyText, wholeIn, withHigh } from './capacity';
import type { QueueHost } from './host';
import type { Values } from './policy';
import { S, t } from './strings';

type Save = (patch: Values, text: string) => Promise<void>;

/** The text of a helper: an info icon with a tooltip, beside the label of a single-line control. */
export const Labeled = ({ info, children }: { info?: string; children: ReactNode }) => (info ? <InfoLabel info={info}>{children}</InfoLabel> : <>{children}</>);

/**
 * One number as a slider, and its value as text that edits in place. The field takes values up to `fieldMax`, above the slider range where higher values are legitimate.
 * The slider saves when the owner lets go, so a drag makes one save. The field saves on `Enter` or blur, cancels on `Esc`, and says the range of a value out of it.
 * @req FR:reactor/sweep-driver/settings.card.range
 * @req FR:reactor/sweep-driver/settings.card.edit
 * @req FR:reactor/sweep-driver/settings.card.edit.field
 * @req FR:reactor/sweep-driver/settings.card.edit.nest
 */
export function LimitRow({ label, info, min, max, step = 1, value, unit = '', fieldMax, warnAbove, warn, onSave }: {
  label: string; info?: string; min: number; max: number; step?: number; value: number; unit?: string;
  fieldMax?: number; warnAbove?: number; warn?: string; onSave: (n: number) => void;
}) {
  const [n, setN] = useState<number | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const errId = useId();
  const now = n ?? value;
  const top = fieldMax ?? max;
  const slid = (next: number) => { setN(null); if (next !== value) onSave(next); };
  const commit = () => {
    const v = wholeIn(text ?? '', min, top);
    if (v === undefined) { setBad(true); return; }
    setText(null); setBad(false);
    if (v !== value) onSave(v);
  };
  const cancel = () => { setText(null); setBad(false); };
  return (
    <>
      <div className="rx-srow rx-wk">
        <span className="rx-grow"><Labeled info={info}>{label}</Labeled></span>
        <div className="rx-slw" onPointerUp={() => n !== null && slid(n)} onKeyUp={() => n !== null && slid(n)}>
          <Slider min={min} max={max} step={step} value={Math.min(now, max)} input={{ 'aria-label': label }} onChange={(_, d) => setN(d.value)} />
        </div>
        {text !== null
          ? <Input autoFocus size="small" type="number" className="rx-num" min={min} max={top} aria-label={label} aria-invalid={bad || undefined} aria-describedby={bad ? errId : undefined} value={text}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(_, d) => { setText(d.value); setBad(false); }}
              onBlur={commit}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } }} />
          : <button type="button" className="rx-valb" aria-label={t('sLimitEdit', { label })} title={t('sLimitEdit', { label })} onClick={() => setText(String(now))}>
              <output className="rx-val" aria-label={t('sValueOf', { label })}>{now}{unit}</output><Edit16Regular aria-hidden />
            </button>}
        {bad && <p id={errId} className="rx-err rx-rng" role="alert">{t('sLimitRange', { min, max: top })}</p>}
      </div>
      {warnAbove !== undefined && now > warnAbove && warn && <p className="rx-warn rx-m" role="status"><Warning16Regular aria-hidden />{warn}</p>}
    </>
  );
}

/**
 * The Auto-run status row: Not set up with Set up auto-run, Running or Held with Pause, or Paused with the reason and Resume. A hold reads as Held, in the words of Monitoring, with no resource reason, because only Monitoring and the popover show live use.
 * @req FR:reactor/sweep-driver/settings.card.status
 * @req FR:reactor/sweep-driver/settings.card.setup
 * @req FR:reactor/sweep-driver/settings.card.live
 * @req FR:reactor/sweep-driver/why.card.paused
 * @req FR:reactor/sweep-driver/breaker.page.blocked
 */
function AutoRunRow({ host, driver, values, save }: { host: QueueHost; driver?: Driver; values: Values; save: Save }) {
  const [setup, setSetup] = useState(false);
  const v = driver?.view;
  // The driver knows best; the saved setting stands in until it answers.
  const on = v ? v.enabled && v.state !== 'off' : autoOn(values);
  const status = !on ? 'off' : v?.state === 'paused' ? 'paused' : v?.state === 'held' ? 'held' : 'running';
  const trip = status === 'paused' ? v?.trip : undefined;
  const word = { off: S.sAutoNotSet, running: S.sAutoRunning, held: S.capHeldWord, paused: S.sAutoPaused }[status];
  const start = async () => { await save({ 'queue.agent.auto': 'true' }, S.sToastAuto); setSetup(false); driver?.refresh(); };
  return (
    <>
      <div className="rx-srow rx-auto">
        <span className="rx-grow rx-autol"><InfoLabel info={S.sAutoTip}>{S.sAutoRun}</InfoLabel></span>
        <span className="rx-mst" data-status={status} role="status"><i aria-hidden />{word}</span>
        {status === 'off' && !setup && <Button size="small" appearance="primary" onClick={() => setSetup(true)}>{S.sAutoSetUp}</Button>}
        {(status === 'running' || status === 'held') && driver && <Button size="small" onClick={() => void driver.setPaused(true)}>{S.sAutoPause}</Button>}
        {status === 'paused' && driver && <Button size="small" appearance="primary" disabled={!!driver.resumeBlock} onClick={() => void driver.setPaused(false)}>{S.sAutoResume}</Button>}
      </div>
      {status === 'paused' && v && (
        <div className="rx-kids rx-autow">
          <p className="rx-srow rx-m">{whyText(v)}</p>
          {trip && <p className="rx-srow rx-m">{[trip.failures === 1 ? S.tripOne : t('tripMany', { n: trip.failures }), trip.error ? t('tripError', { error: trip.error }) : ''].filter(Boolean).join(' · ')}</p>}
          {driver?.resumeBlock && <div className="rx-srow"><span className="rx-grow rx-err" role="status">{t('tripBlocked', { reason: driver.resumeBlock })}</span><Button size="small" appearance="subtle" onClick={() => void driver.recheck()}>{S.tripRecheck}</Button></div>}
        </div>
      )}
      {setup && status === 'off' && <AutoSetup host={host} onStart={start} onCancel={() => setSetup(false)} />}
    </>
  );
}

/**
 * The sweep manager and Auto-run in one card: manager rows when the host has a manager, the status row, then the limits behind a summary line.
 * A change saves to the user file and tells the owner.
 * @req FR:reactor/sweep-driver/settings.card
 * @req FR:reactor/sweep-driver/settings.card.save
 * @req FR:reactor/sweep-driver/settings.card.merge
 * @req FR:reactor/sweep-driver/settings.card.fold
 */
export function SweepCard({ host, driver, values, save }: { host: QueueHost; /** The sweep driver: the status row reads its state and pauses or resumes it. */ driver?: Driver; values: Values; save: Save }) {
  const lim = limitsOf(values);
  const put = (patch: Values) => void save(patch, S.sToastAuto);
  const [open, setOpen] = useState(false);
  const summary = t('sLimitsSummary', { sessions: lim.sessions, servers: lim.servers, cpu: lim.cpu[0], mem: lim.mem[0], retries: lim.retries });
  return (
    <section className="rx-card rx-acct rx-mgr" aria-label={S.sSweep}>
      {host.manager && <ManagerRows host={host} values={values} save={save} />}
      <AutoRunRow host={host} driver={driver} values={values} save={save} />
      <div className="rx-srow rx-fold">
        <button type="button" className="rx-chev2" aria-expanded={open} aria-controls="rx-limits" aria-label={open ? S.sLimitsHide : S.sLimitsShow} onClick={() => setOpen(!open)}><ChevronRight16Regular aria-hidden /></button>
        <span className="rx-grow" onClick={() => setOpen(!open)}>{S.sLimits}</span>
        {!open && <span className="rx-m" data-testid="limits-summary">{summary}</span>}
      </div>
      {open && (
        <div id="rx-limits" className="rx-kids" role="group" aria-label={S.sLimits}>
          <LimitRow label={S.sMaxSessions} info={S.sMaxSessionsInfo} min={1} max={10} fieldMax={16} value={lim.sessions} warnAbove={5} warn={t('sManagerWarn', { n: lim.sessions })} onSave={(n) => put({ 'queue.agent.maxSessions': String(n) })} />
          <LimitRow label={S.sMaxServers} info={S.sMaxServersInfo} min={0} max={8} fieldMax={16} value={lim.servers} onSave={(n) => put({ 'queue.agent.maxServers': String(n) })} />
          <LimitRow label={S.sCpuLimit} info={S.sCpuInfo} min={10} max={100} step={5} unit="%" value={lim.cpu[0]} onSave={(n) => put({ 'queue.agent.cpu': withHigh(lim.cpu, n) })} />
          <LimitRow label={S.sMemLimit} info={S.sMemInfo} min={10} max={100} step={5} unit="%" value={lim.mem[0]} onSave={(n) => put({ 'queue.agent.mem': withHigh(lim.mem, n) })} />
          {/* The host answers its default, so the page holds no near mark of its own. @req FR:reactor/sweep-driver/governor.near */}
          {(lim.near ?? driver?.view?.capacity.near) !== undefined && <LimitRow label={S.sNear} info={S.sNearInfo} min={50} max={99} unit="%" value={(lim.near ?? driver?.view?.capacity.near)!} onSave={(n) => put({ 'queue.driver.nearPercent': String(n) })} />}
          <LimitRow label={S.sMaxRetries} info={S.sMaxRetriesHint} min={0} max={5} value={lim.retries} onSave={(n) => put({ 'queue.agent.maxRetries': String(n) })} />
          <LimitRow label={S.sStopAfter} info={S.sStopAfterInfo} min={1} max={10} value={lim.stopAfter} onSave={(n) => put({ 'queue.agent.stopAfter': String(n) })} />
        </div>
      )}
    </section>
  );
}
