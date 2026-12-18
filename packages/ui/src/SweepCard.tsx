/**
 * The Sweep card of Settings: the runner as simple as the Account (icon tile, name, one status line, and its actions), its health line with Test, then folded blocks:
 * Details (the sweep manager and its folder), Limits, and the blocks Settings passes in (Catalyst repo health and Non-Catalyst repos).
 * Each fold shows a one-line summary and nests its block at the shared indent.
 */
import { useId, useState, type ReactNode } from 'react';
import { Bot24Regular, Button, CheckmarkCircle16Regular, Circle16Regular, DismissCircle16Regular, Edit16Regular, InfoLabel, Input, Play16Regular, Slider, Warning16Regular } from './genesis';
import { Fold, ManagerDetails, managerSummary, useManager } from './AgentSettings';
import type { Driver } from './driver';
import { firstFix } from './autoRun';
import { autoOn, limitsOf, whyText, wholeIn, withHigh } from './capacity';
import type { QueueHost } from './host';
import type { Values } from './policy';
import { S, t } from './strings';

type Save = (patch: Values, text: string) => Promise<void>;
const fail = (e: unknown) => (e instanceof Error ? e.message : String(e));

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

/** When a test ended: the time today, else the date and the time. */
const when = (iso: string, now = new Date()): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = d.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(undefined, today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
};

/**
 * The runner: an icon tile, `Auto-run` with what it does in an info tip, one status line, and its actions: `Turn on` while off, `Pause` while it runs or is held, `Resume` while paused.
 * Then the health line: `Verified` with the time of the last passing test, `Not verified`, or `Failing` with the reason, and `Test`; a failed check of `Turn on` takes the line with its fix.
 * The runner never reads as set up without a passing test: its dot stays neutral until a test passes.
 * @req FR:reactor/sweep-driver/settings.card.status
 * @req FR:reactor/sweep-driver/settings.card.on
 * @req FR:reactor/sweep-driver/settings.card.verify
 * @req FR:reactor/sweep-driver/settings.card.live
 * @req FR:reactor/sweep-driver/why.card.paused
 * @req FR:reactor/sweep-driver/breaker.page.blocked
 * @req FR:reactor/sweep-driver/verify.page
 */
function Runner({ host, driver, values, save }: { host: QueueHost; driver?: Driver; values: Values; save: Save }) {
  const [checking, setChecking] = useState(false);
  const [why, setWhy] = useState('');
  const [testing, setTesting] = useState(false);
  const v = driver?.view;
  // The driver knows best; the saved setting stands in until it answers.
  const on = v ? v.enabled && v.state !== 'off' : autoOn(values);
  const status = !on ? 'off' : v?.state === 'paused' ? 'paused' : v?.state === 'waiting' ? 'held' : 'running';
  const trip = status === 'paused' ? v?.trip : undefined;
  const word = { off: S.sAutoNotSet, running: S.sAutoRunning, held: S.capHeldWord, paused: S.sAutoPaused }[status];
  const line = status === 'paused' && v ? whyText(v) : { off: S.sAutoOffLine, running: S.sAutoRunningLine, held: S.sAutoHeldLine, paused: '' }[status];
  const ver = v?.verify;
  const canTest = !!driver?.host.verifyAi;
  const running = testing || !!ver?.running;
  const passed = !why && !running && ver?.ok === true && !!ver.at;
  const health = why ? 'fail' : running ? 'busy' : passed ? 'ok' : ver?.ok === false ? 'fail' : 'none';
  const text = why ? t('sAutoCantTurnOn', { reason: why }) : running ? S.sVerifyRunning : passed ? t('sVerified', { time: when(ver!.at!) }) : ver?.ok === false ? t('sVerifyFailing', { reason: ver.error ?? '' }) : S.sNotVerified;
  /** Turn on: the check first, and Auto-run turns on only when it passes. @req FR:reactor/sweep-driver/settings.card.on */
  const turnOn = async () => {
    setChecking(true);
    setWhy('');
    try {
      const p = host.preflight ? await host.preflight() : null;
      if (p && !p.ok) { setWhy(firstFix(p)); return; }
      await save({ 'queue.agent.auto': 'true' }, S.sToastAuto);
      driver?.refresh();
    } catch (e) { setWhy(fail(e)); } finally { setChecking(false); }
  };
  const test = async () => { if (!driver) return; setTesting(true); try { await driver.verify(); } finally { setTesting(false); } };
  return (
    <>
      <div className="rx-acrow rx-runner">
        <span className="rx-av rx-mav" aria-hidden><Bot24Regular /></span>
        <div className="rx-aid">
          <div className="rx-wn rx-autol"><InfoLabel info={S.sAutoTip}>{S.sAutoRun}</InfoLabel></div>
          <div className="rx-m">{line}</div>
        </div>
        <div className="rx-aact">
          <span className="rx-mst" data-status={status} data-proven={passed || undefined} role="status"><i aria-hidden />{word}</span>
          {status === 'off' && <Button size="small" appearance="primary" icon={<Play16Regular />} disabled={checking} onClick={() => void turnOn()}>{checking ? S.sAutoChecking : why ? S.sAutoTurnOnAgain : S.sAutoTurnOn}</Button>}
          {(status === 'running' || status === 'held') && driver && <Button size="small" onClick={() => void driver.setPaused(true)}>{S.sAutoPause}</Button>}
          {status === 'paused' && driver && <Button size="small" appearance="primary" disabled={!!driver.resumeBlock} onClick={() => void driver.setPaused(false)}>{S.sAutoResume}</Button>}
        </div>
      </div>
      {status === 'paused' && (trip || driver?.resumeBlock) && (
        <div className="rx-autow">
          {trip && <p className="rx-srow rx-m">{[trip.failures === 1 ? S.tripOne : t('tripMany', { n: trip.failures }), trip.error ? t('tripError', { error: trip.error }) : ''].filter(Boolean).join(' · ')}</p>}
          {driver?.resumeBlock && <div className="rx-srow"><span className="rx-grow rx-err" role="status">{t('tripBlocked', { reason: driver.resumeBlock })}</span><Button size="small" appearance="subtle" onClick={() => void driver.recheck()}>{S.tripRecheck}</Button></div>}
        </div>
      )}
      <div className="rx-srow rx-vline" data-health={health}>
        <span className="rx-vic" aria-hidden>{health === 'ok' ? <CheckmarkCircle16Regular /> : health === 'fail' ? <DismissCircle16Regular /> : health === 'busy' ? <Circle16Regular className="rx-spin" /> : <Warning16Regular />}</span>
        <span className="rx-grow rx-vtext" role="status">{text}{health === 'none' && !why && <span className="rx-m"> {S.sVerifyNotOn}</span>}</span>
        <Button size="small" disabledFocusable={!canTest || running} title={canTest ? S.sVerifyTip : S.sVerifyNone} onClick={() => void test()}>{S.sVerifyTest}</Button>
      </div>
      {!canTest && <p className="rx-srow rx-m rx-vnone">{S.sVerifyNone}</p>}
    </>
  );
}

/**
 * The Sweep card: the runner and its health line, then the folds: Details, Limits, and the blocks Settings passes in.
 * A change saves to the user file and tells the owner.
 * @req FR:reactor/sweep-driver/settings.card
 * @req FR:reactor/sweep-driver/settings.card.save
 * @req FR:reactor/sweep-driver/settings.card.merge
 * @req FR:reactor/sweep-driver/settings.card.fold
 * @req FR:reactor/sweep-driver/settings.card.details
 * @req FR:reactor/board-page/settings.manager
 */
export function SweepCard({ host, driver, values, save, children }: { host: QueueHost; /** The sweep driver: the runner reads its state, pauses or resumes it, and runs its test. */ driver?: Driver; values: Values; save: Save; /** The folded blocks after Limits. */ children?: ReactNode }) {
  const lim = limitsOf(values);
  const put = (patch: Values) => void save(patch, S.sToastAuto);
  const m = useManager(host, values, save);
  const summary = t('sLimitsSummary', { sessions: lim.sessions, servers: lim.servers, cpu: lim.cpu[0], mem: lim.mem[0], retries: lim.retries });
  return (
    <section className="rx-card rx-acct rx-mgr" aria-label={S.sSweep}>
      <Runner host={host} driver={driver} values={values} save={save} />
      {m && <Fold id="details" label={S.sSweepDetails} show={S.sSweepDetailsShow} hide={S.sSweepDetailsHide} summary={managerSummary(m)} testid="details-summary"><ManagerDetails m={m} host={host} /></Fold>}
      <Fold id="limits" label={S.sLimits} show={S.sLimitsShow} hide={S.sLimitsHide} summary={summary} testid="limits-summary">
        <LimitRow label={S.sMaxSessions} info={S.sMaxSessionsInfo} min={1} max={10} fieldMax={16} value={lim.sessions} warnAbove={5} warn={t('sManagerWarn', { n: lim.sessions })} onSave={(n) => put({ 'queue.agent.maxSessions': String(n) })} />
        <LimitRow label={S.sMaxServers} info={S.sMaxServersInfo} min={0} max={8} fieldMax={16} value={lim.servers} onSave={(n) => put({ 'queue.agent.maxServers': String(n) })} />
        <LimitRow label={S.sCpuLimit} info={S.sCpuInfo} min={10} max={100} step={5} unit="%" value={lim.cpu[0]} onSave={(n) => put({ 'queue.agent.cpu': withHigh(lim.cpu, n) })} />
        <LimitRow label={S.sMemLimit} info={S.sMemInfo} min={10} max={100} step={5} unit="%" value={lim.mem[0]} onSave={(n) => put({ 'queue.agent.mem': withHigh(lim.mem, n) })} />
        {/* The host answers its default, so the page holds no near mark of its own. @req FR:reactor/sweep-driver/governor.near */}
        {(lim.near ?? driver?.view?.capacity.near) !== undefined && <LimitRow label={S.sNear} info={S.sNearInfo} min={50} max={99} unit="%" value={(lim.near ?? driver?.view?.capacity.near)!} onSave={(n) => put({ 'queue.driver.nearPercent': String(n) })} />}
        <LimitRow label={S.sMaxRetries} info={S.sMaxRetriesHint} min={0} max={5} value={lim.retries} onSave={(n) => put({ 'queue.agent.maxRetries': String(n) })} />
        <LimitRow label={S.sStopAfter} info={S.sStopAfterInfo} min={1} max={10} value={lim.stopAfter} onSave={(n) => put({ 'queue.agent.stopAfter': String(n) })} />
      </Fold>
      {children}
    </section>
  );
}
