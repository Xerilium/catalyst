/**
 * The Sweep card of Settings, in one block: the sweep manager (identity, status, Start, folder), then Auto-run (the switch and its limits as sliders).
 * The limits fold away behind one summary line, because the defaults suit most owners. The limits sit nested in the same tinted, indented block as the repos of a collection.
 */
import { useState, type ReactNode } from 'react';
import { ChevronRight16Regular, InfoLabel, Link, Slider, Switch, Button, Input, Warning16Regular } from './genesis';
import { ManagerRows } from './AgentSettings';
import type { Driver } from './driver';
import { StopCard } from './StopCard';
import { useAutoRun } from './autoRun';
import { autoOn, limitsOf, withHigh } from './capacity';
import type { QueueHost } from './host';
import type { Values } from './policy';
import { S, t } from './strings';

type Save = (patch: Values, text: string) => Promise<void>;

/** The text of a helper: an info icon with a tooltip, beside the label of a single-line control. */
export const Labeled = ({ info, children }: { info?: string; children: ReactNode }) => (info ? <InfoLabel info={info}>{children}</InfoLabel> : <>{children}</>);

/**
 * One number as a slider with a value readout. A `customMax` above the slider range adds a Custom field for the higher values that are legitimate.
 * The slider saves when the owner lets go, so a drag makes one save.
 * @req FR:reactor/sweep-driver/settings.card.range
 * @req FR:reactor/sweep-driver/settings.card.slider
 */
export function LimitRow({ label, info, min, max, step = 1, value, unit = '', customMax, warnAbove, warn, onSave }: {
  label: string; info?: string; min: number; max: number; step?: number; value: number; unit?: string;
  customMax?: number; warnAbove?: number; warn?: string; onSave: (n: number) => void;
}) {
  const [n, setN] = useState<number | null>(null);
  const [custom, setCustom] = useState(false);
  const now = n ?? value;
  const top = customMax ?? max;
  const commit = (next: number) => { const v = Math.min(top, Math.max(min, Number.isFinite(next) ? Math.round(next) : value)); setN(null); if (v !== value) onSave(v); };
  const showCustom = custom || now > max;
  return (
    <>
      <div className="rx-srow rx-wk">
        <span className="rx-grow"><Labeled info={info}>{label}</Labeled></span>
        <div className="rx-slw" onPointerUp={() => n !== null && commit(n)} onKeyUp={() => n !== null && commit(n)}>
          <Slider min={min} max={max} step={step} value={Math.min(now, max)} input={{ 'aria-label': label }} onChange={(_, d) => setN(d.value)} />
        </div>
        <output className="rx-val" aria-label={t('sValueOf', { label })}>{now}{unit}</output>
        {customMax !== undefined && (showCustom
          ? <Input size="small" className="rx-num" type="number" min={min} max={customMax} aria-label={t('sCustomOf', { label })} key={value} defaultValue={String(now)}
              onBlur={(e) => commit(Number(e.currentTarget.value))} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          : <Button size="small" appearance="subtle" onClick={() => setCustom(true)}>{S.sCustom}</Button>)}
      </div>
      {warnAbove !== undefined && now > warnAbove && warn && <p className="rx-warn rx-m" role="status"><Warning16Regular aria-hidden />{warn}</p>}
    </>
  );
}

/**
 * The sweep manager and Auto-run in one card: manager rows when the host has a manager, the switch, then the limits behind a summary line.
 * A change saves to the user file and tells the owner.
 * @req FR:reactor/sweep-driver/settings.card
 * @req FR:reactor/sweep-driver/settings.card.save
 * @req FR:reactor/sweep-driver/settings.card.merge
 * @req FR:reactor/sweep-driver/settings.card.fold
 * @req FR:reactor/sweep-driver/preflight.page
 */
export function SweepCard({ host, driver, values, save, children }: { host: QueueHost; /** The sweep driver: the card says why Auto-run does not run, with Resume. @req FR:reactor/sweep-driver/why.card */ driver?: Driver; values: Values; save: Save; /** More folded blocks of the sweep config, after Limits. */ children?: ReactNode }) {
  const lim = limitsOf(values);
  const put = (patch: Values) => void save(patch, S.sToastAuto);
  const auto = useAutoRun(host, (on) => save({ 'queue.agent.auto': on ? 'true' : 'false' }, S.sToastAuto));
  const [open, setOpen] = useState(false);
  const summary = t('sLimitsSummary', { sessions: lim.sessions, servers: lim.servers, cpu: lim.cpu[0], mem: lim.mem[0], retries: lim.retries });
  return (
    <section className="rx-card rx-acct rx-mgr" aria-label={S.sSweep}>
      {host.manager && <ManagerRows host={host} values={values} save={save} />}
      <div className="rx-srow">
        <span className="rx-grow"><Labeled info={S.sAutoSwitchHint}>{S.sAutoSwitch}</Labeled>{auto.blocked && <span className="rx-err" role="status">{auto.blocked} <Link as="button" onClick={() => auto.view()}>{S.pfView}</Link></span>}</span>
        <Switch aria-label={S.sAutoSwitch} checked={autoOn(values)} disabled={!!auto.blocked} onChange={(_, d) => void auto.request(d.checked)} />
      </div>
      {driver?.view?.enabled && driver.view.state !== 'running' && <div className="rx-srow rx-stopped"><StopCard driver={driver} /></div>}
      <div className="rx-srow rx-fold">
        <button type="button" className="rx-chev2" aria-expanded={open} aria-controls="rx-limits" aria-label={open ? S.sLimitsHide : S.sLimitsShow} onClick={() => setOpen(!open)}><ChevronRight16Regular aria-hidden /></button>
        <span className="rx-grow" onClick={() => setOpen(!open)}>{S.sLimits}</span>
        {!open && <span className="rx-m" data-testid="limits-summary">{summary}</span>}
      </div>
      {open && (
        <div id="rx-limits" className="rx-kids" role="group" aria-label={S.sLimits}>
          <LimitRow label={S.sMaxSessions} info={S.sMaxSessionsInfo} min={1} max={10} customMax={16} value={lim.sessions} warnAbove={5} warn={t('sManagerWarn', { n: lim.sessions })} onSave={(n) => put({ 'queue.agent.maxSessions': String(n) })} />
          <LimitRow label={S.sMaxServers} info={S.sMaxServersInfo} min={0} max={8} customMax={16} value={lim.servers} onSave={(n) => put({ 'queue.agent.maxServers': String(n) })} />
          <LimitRow label={S.sCpuLimit} info={S.sCpuInfo} min={10} max={100} step={5} unit="%" value={lim.cpu[0]} onSave={(n) => put({ 'queue.agent.cpu': withHigh(lim.cpu, n) })} />
          <LimitRow label={S.sMemLimit} info={S.sMemInfo} min={10} max={100} step={5} unit="%" value={lim.mem[0]} onSave={(n) => put({ 'queue.agent.mem': withHigh(lim.mem, n) })} />
          {/* The host answers its default, so the page holds no near mark of its own. @req FR:reactor/sweep-driver/governor.near */}
          {(lim.near ?? driver?.view?.capacity.near) !== undefined && <LimitRow label={S.sNear} info={S.sNearInfo} min={50} max={99} unit="%" value={(lim.near ?? driver?.view?.capacity.near)!} onSave={(n) => put({ 'queue.driver.nearPercent': String(n) })} />}
          <LimitRow label={S.sMaxRetries} info={S.sMaxRetriesHint} min={0} max={5} value={lim.retries} onSave={(n) => put({ 'queue.agent.maxRetries': String(n) })} />
          <LimitRow label={S.sStopAfter} info={S.sStopAfterInfo} min={1} max={10} value={lim.stopAfter} onSave={(n) => put({ 'queue.agent.stopAfter': String(n) })} />
        </div>
      )}
      {children}
      {auto.sheet}
    </section>
  );
}
