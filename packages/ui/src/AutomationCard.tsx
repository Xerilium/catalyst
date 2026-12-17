/**
 * The Auto-run card of Settings: the switch for the sweep driver and its limits.
 */
import { useState } from 'react';
import { Input, Link, Switch } from './genesis';
import { useAutoRun } from './autoRun';
import type { QueueHost } from './host';
import { autoOn, limitsOf, wholeIn, withHigh } from './capacity';
import type { Values } from './policy';
import { S, t } from './strings';

type Save = (patch: Values, text: string) => Promise<void>;

/** One limit as a small number field; a value out of its range is refused and shown. */
function Limit({ label, min, max, value, onSave, hint, range }: { label: string; min: number; max: number; value: number; onSave: (n: number) => void; hint?: string; range?: string }) {
  const [bad, setBad] = useState(false);
  const commit = (el: HTMLInputElement) => {
    const n = wholeIn(el.value, min, max);
    if (n === undefined) { setBad(true); return; }
    setBad(false);
    if (n !== value) onSave(n);
  };
  return (
    <div className="rx-srow">
      <span className="rx-grow">{label}{hint && <span className="rx-hint">{hint}</span>}{bad && <span className="rx-err" role="alert">{range ?? t('sAutoRange', { min, max })}</span>}</span>
      <Input size="small" className="rx-num" type="number" min={min} max={max} aria-label={label} aria-invalid={bad || undefined} key={value} defaultValue={String(value)}
        onChange={() => setBad(false)} onBlur={(e) => commit(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
    </div>
  );
}

/**
 * The switch, max sessions, max servers, CPU limit, and memory limit. A change saves to the user file and tells the owner.
 * @req FR:reactor/sweep-driver/settings.card
 * @req FR:reactor/sweep-driver/settings.card.save
 * @req FR:reactor/sweep-driver/settings.card.range
 * @req FR:reactor/sweep-driver/preflight.page
 */
export function AutomationCard({ host, values, save }: { host: QueueHost; values: Values; save: Save }) {
  const lim = limitsOf(values);
  const put = (patch: Values) => void save(patch, S.sToastAuto);
  const auto = useAutoRun(host, (on) => save({ 'queue.agent.auto': on ? 'true' : 'false' }, S.sToastAuto));
  return (
    <div className="rx-card">
      <div className="rx-srow">
        <span className="rx-grow">{S.sAutoSwitch}<span className="rx-hint">{S.sAutoSwitchHint}</span>{auto.blocked && <span className="rx-err" role="status">{auto.blocked} <Link as="button" onClick={() => auto.view()}>{S.pfView}</Link></span>}</span>
        <Switch aria-label={S.sAutoSwitch} checked={autoOn(values)} disabled={!!auto.blocked} onChange={(_, d) => void auto.request(d.checked)} />
      </div>
      <Limit label={S.sMaxSessions} min={1} max={16} value={lim.sessions} onSave={(n) => put({ 'queue.agent.maxSessions': String(n) })} />
      <Limit label={S.sMaxServers} min={0} max={16} value={lim.servers} onSave={(n) => put({ 'queue.agent.maxServers': String(n) })} />
      <Limit label={S.sCpuLimit} min={10} max={100} value={lim.cpu[0]} onSave={(n) => put({ 'queue.agent.cpu': withHigh(lim.cpu, n) })} />
      <Limit label={S.sMemLimit} min={10} max={100} value={lim.mem[0]} onSave={(n) => put({ 'queue.agent.mem': withHigh(lim.mem, n) })} />
      <Limit label={S.sMaxRetries} hint={S.sMaxRetriesHint} range={S.sMaxRetriesRange} min={0} max={5} value={lim.retries} onSave={(n) => put({ 'queue.agent.maxRetries': String(n) })} />
      {auto.sheet}
    </div>
  );
}
