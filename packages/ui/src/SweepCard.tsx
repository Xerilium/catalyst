/**
 * The Sweep card of Settings: the AI platform row, like the Account row, with one state badge and a `⋯` menu of the actions, then folded blocks:
 * Details (how often it looks, the worktrees folder, and Run a test), Limits, and the blocks Settings passes in (Catalyst repos and Other repos).
 * Each fold shows a one-line summary and nests its block at the shared indent.
 */
import { useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import { ArrowSync16Regular, Badge, ChevronRight16Regular, Beaker16Regular, Button, CheckmarkCircle16Regular, Circle16Regular, DismissCircle16Regular, Edit16Regular, InfoLabel, Input, Select, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, PauseCircle16Regular, Play16Regular, Slider, Stop16Regular, Tooltip, Warning16Regular } from './genesis';
import { Flyout } from './flyout';
import { AiToolIcon, aiToolOf } from './aiTool';
import { RunInMenu, runInOf, useCloudReady } from './RunInRow';
import { Fold } from './AgentSettings';
import type { Driver } from './driver';
import { AUTO_MIN_DEFAULT } from '@xerilium/catalyst-queue/settings';
import { firstFix } from './autoRun';
import { autoOn, limitsOf, wholeIn, withHigh } from './capacity';
import type { QueueHost } from './host';
import type { Values } from './policy';
import { S, ageText, t } from './strings';

type Save = (patch: Values, text: string) => Promise<void>;
/** The minutes between looks when the owner set none: the default of the host. @req FR:reactor/sweep-driver/auto.tick */
const AUTO_MIN = AUTO_MIN_DEFAULT;
const fail = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The text of a helper: an info icon with a tooltip, beside the label of a single-line control. */
export const Labeled = ({ info, children }: { info?: string; children: ReactNode }) => (info ? <InfoLabel info={info}>{children}</InfoLabel> : <>{children}</>);

/**
 * A value as plain text with a pencil that turns into a number field: `Enter` or blur saves, `Esc` cancels, and a value out of range saves nothing and says the range.
 * @req FR:reactor/sweep-driver/settings.card.edit.field
 */
function InPlace({ label, min, max, value, shown = value, unit = '', onSave }: { label: string; min: number; max: number; value: number; /** The value to show, such as a slider value not saved yet. */ shown?: number; unit?: string; onSave: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const errId = useId();
  const commit = () => {
    const v = wholeIn(text ?? '', min, max);
    if (v === undefined) { setBad(true); return; }
    setText(null); setBad(false);
    if (v !== value) onSave(v);
  };
  const cancel = () => { setText(null); setBad(false); };
  return (
    <>
      {text !== null
        ? <Input autoFocus size="small" type="number" className="rx-num" min={min} max={max} aria-label={label} aria-invalid={bad || undefined} aria-describedby={bad ? errId : undefined} value={text}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(_, d) => { setText(d.value); setBad(false); }}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } }} />
        : <button type="button" className="rx-valb" aria-label={t('sLimitEdit', { label })} title={t('sLimitEdit', { label })} onClick={() => setText(String(shown))}>
            <output className="rx-val" aria-label={t('sValueOf', { label })}>{shown}{unit}</output><Edit16Regular aria-hidden />
          </button>}
      {bad && <p id={errId} className="rx-err rx-rng" role="alert">{t('sLimitRange', { min, max })}</p>}
    </>
  );
}

/**
 * One number as a slider, and its value as text that edits in place. The field takes values up to `fieldMax`, above the slider range where higher values are legitimate.
 * The slider saves when the owner lets go, so a drag makes one save.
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
  const now = n ?? value;
  const slid = (next: number) => { setN(null); if (next !== value) onSave(next); };
  return (
    <>
      <div className="rx-srow rx-wk">
        <span className="rx-grow"><Labeled info={info}>{label}</Labeled></span>
        <div className="rx-slw" onPointerUp={() => n !== null && slid(n)} onKeyUp={() => n !== null && slid(n)}>
          <Slider min={min} max={max} step={step} value={Math.min(now, max)} input={{ 'aria-label': label }} onChange={(_, d) => setN(d.value)} />
        </div>
        <InPlace label={label} min={min} max={fieldMax ?? max} value={value} shown={now} unit={unit} onSave={onSave} />
      </div>
      {warnAbove !== undefined && now > warnAbove && warn && <p className="rx-warn rx-m" role="status"><Warning16Regular aria-hidden />{warn}</p>}
    </>
  );
}

type Health = 'running' | 'waiting' | 'paused' | 'off' | 'busy' | 'fail';
const BADGE: Record<Health, { word: 'sAiStRunning' | 'sAiStWaiting' | 'sAiStPaused' | 'sAiStOff' | 'sAiStChecking' | 'sAiStFailing'; color: 'success' | 'warning' | 'informative' | 'subtle' | 'danger'; icon: ReactElement }> = {
  running: { word: 'sAiStRunning', color: 'success', icon: <CheckmarkCircle16Regular /> },
  waiting: { word: 'sAiStWaiting', color: 'warning', icon: <PauseCircle16Regular /> },
  paused: { word: 'sAiStPaused', color: 'warning', icon: <PauseCircle16Regular /> },
  off: { word: 'sAiStOff', color: 'subtle', icon: <Circle16Regular /> },
  busy: { word: 'sAiStChecking', color: 'informative', icon: <Circle16Regular className="rx-spin" /> },
  fail: { word: 'sAiStFailing', color: 'danger', icon: <DismissCircle16Regular /> },
};

/**
 * The AI platform row, like the Account row: the icon of the AI tool in a round avatar, grey until a tool is connected, its name over one line of who it is signed in as, one state badge, and a `⋯` menu.
 * The menu holds Turn on or Turn off Auto-sweep, Pause or Resume, and the Run in default. A failed check takes the place of the sign-in line, with Details for the flyout.
 * Reactor checks the connection by itself; Details keeps Run a test. Turning Auto-sweep on runs the check first; a failed check keeps it off and says the first fix in one line.
 * @req FR:reactor/sweep-driver/settings.card.platform
 * @req FR:reactor/sweep-driver/settings.card.platform.icon
 * @req FR:reactor/sweep-driver/settings.card.status
 * @req FR:reactor/sweep-driver/settings.card.menu
 * @req FR:reactor/sweep-driver/settings.card.error
 * @req FR:reactor/sweep-driver/settings.card.pause
 * @req FR:reactor/sweep-driver/settings.card.on
 * @req FR:reactor/sweep-driver/settings.card.live
 * @req FR:reactor/sweep-driver/cloud.settings
 * @req FR:reactor/sweep-driver/why.card.paused
 * @req FR:reactor/sweep-driver/breaker.page.blocked
 */
function Platform({ host, driver, values, save, testing, onTest }: { host: QueueHost; driver?: Driver; values: Values; save: Save; testing: boolean; onTest: () => void }) {
  const [checking, setChecking] = useState(false);
  const [why, setWhy] = useState('');
  const [open, setOpen] = useState(false);
  const cloud = useCloudReady(host, values);
  const v = driver?.view;
  // The driver knows best; the saved setting stands in until it answers.
  const on = v ? v.enabled && v.state !== 'off' : autoOn(values);
  const paused = on && v?.state === 'paused';
  const ver = v?.verify;
  const aiFail = !(testing || ver?.running) && ver?.ok === false;
  const cloudFail = cloud.on && cloud.ready.state === 'fail';
  const health: Health = testing || ver?.running ? 'busy' : aiFail || cloudFail ? 'fail' : !on ? 'off' : paused ? 'paused' : v?.state === 'waiting' ? 'waiting' : 'running';
  const reason = aiFail ? ver?.error ?? '' : cloud.ready.state === 'fail' ? t('sCloudNotReady', { reason: cloud.ready.reason }) : '';
  const via = v?.agent?.via ?? S.sAiVia;
  const line = health === 'busy' ? S.sAiChecking : v?.agent?.email ? t('sAiSignedAs', { email: v.agent.email, via }) : ver?.ok === true ? t('sAiSigned', { via }) : S.sAiNotChecked;
  const badge = BADGE[health];
  // A tool counts as connected once the host names its account or a check passed.
  const linked = health !== 'fail' && (!!v?.agent || ver?.ok === true);
  const turn = async (next: boolean) => {
    setWhy('');
    if (!next) { await save({ 'queue.agent.auto': 'false' }, S.sToastAuto); driver?.refresh(); return; }
    setChecking(true);
    try {
      const p = host.preflight ? await host.preflight() : null;
      if (p && !p.ok) { setWhy(firstFix(p)); return; }
      await save({ 'queue.agent.auto': 'true' }, S.sToastAuto);
      driver?.refresh();
    } catch (e) { setWhy(fail(e)); } finally { setChecking(false); }
  };
  return (
    <div className="rx-basic">
      <div className="rx-acrow rx-airow" data-health={health}>
        <span className="rx-av rx-aiav" aria-hidden data-tool={aiToolOf(via)} data-linked={linked || undefined}><AiToolIcon tool={aiToolOf(via)} /></span>
        <div className="rx-aid">
          <div className="rx-wn"><InfoLabel info={S.sAutoTip}>{runInOf(values) === 'cloud' ? S.sAiCloud : S.sAiLocal}</InfoLabel></div>
          {health === 'fail'
            ? <div className="rx-m rx-aierr" role="alert"><span className="rx-aierrt">{reason}</span> <button type="button" className="rx-infom" aria-haspopup="dialog" onClick={() => setOpen(true)}>{S.sAiDetails}</button></div>
            : <div className="rx-m" data-testid="ai-line">{line}</div>}
        </div>
        <Badge className="rx-aibadge" appearance="tint" color={badge.color} icon={badge.icon} role="status">{S[badge.word]}</Badge>
        <div className="rx-aact">
          <Menu>
            <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-mb" icon={<MoreHorizontal16Regular />} aria-label={S.sAiMore} /></MenuTrigger>
            <MenuPopover>
              <MenuList>
                {on
                  ? <MenuItem icon={<Stop16Regular />} onClick={() => void turn(false)}>{S.sAutoTurnOff}</MenuItem>
                  : <MenuItem icon={<Play16Regular />} disabled={checking} onClick={() => void turn(true)}>{S.sAutoTurnOn}</MenuItem>}
                {on && !paused && driver && <Tooltip content={{ children: S.sPauseTip, className: 'rx-infotip' }} relationship="description" withArrow positioning="before"><MenuItem icon={<PauseCircle16Regular />} onClick={() => void driver.setPaused(true)}>{S.sAutoPause}</MenuItem></Tooltip>}
                {paused && driver && <MenuItem icon={<Play16Regular />} disabled={!!driver.resumeBlock} title={driver.resumeBlock || undefined} onClick={() => void driver.setPaused(false)}>{S.sAutoResume}</MenuItem>}
                {host.preflight && <><MenuDivider /><RunInMenu values={values} save={save} onChange={() => driver?.refresh()} /></>}
              </MenuList>
            </MenuPopover>
          </Menu>
        </div>
      </div>
      <ModelRows host={host} values={values} save={save} />
      {why && <p className="rx-srow rx-err" role="alert">{t('sAutoCantTurnOn', { reason: why })}</p>}
      {paused && driver?.resumeBlock && <div className="rx-srow"><span className="rx-grow rx-err" role="status">{t('tripBlocked', { reason: driver.resumeBlock })}</span><Button size="small" appearance="subtle" icon={<ArrowSync16Regular />} onClick={() => void driver.recheck()}>{S.tripRecheck}</Button></div>}
      <Flyout open={open && health === 'fail'} onClose={() => setOpen(false)} title={S.sAiErrTitle}>
        <div className="rx-aifly">
          <p className="rx-err" role="alert">{reason}</p>
          {aiFail && ver?.at && driver && <p className="rx-m">{t('sAiErrAt', { age: ageText(Math.max(0, driver.now() - Date.parse(ver.at))) })}</p>}
          <div className="rx-aiflya">
            {aiFail && <Button icon={<Beaker16Regular />} disabled={!driver?.host.verifyAi} onClick={() => { setOpen(false); onTest(); }}>{S.sVerifyTest}</Button>}
            {cloudFail && <Button icon={<ArrowSync16Regular />} onClick={() => void cloud.check()}>{S.sCloudRecheck}</Button>}
          </div>
        </div>
      </Flyout>
    </div>
  );
}

/** The model choices after Default, as the value saved and the words shown. */
const MODELS = [['sonnet', 'sModelSonnet'], ['opus', 'sModelOpus'], ['haiku', 'sModelHaiku'], ['fable', 'sModelFable']] as const;
/** The effort choices after Default. */
const EFFORTS = [['low', 'sEffortLow'], ['medium', 'sEffortMedium'], ['high', 'sEffortHigh'], ['xhigh', 'sEffortXhigh'], ['max', 'sEffortMax']] as const;
const ACTIONS = [['sweep', 'sCmdSweep'], ['review', 'sCmdReview'], ['update', 'sCmdUpdate']] as const;

/**
 * One model pick: a dropdown with Default (or Same as default) first, the aliases, and Custom model id, which shows a field for any other id.
 * An id that is no alias shows as custom. The key holds the alias or the id, and nothing for the default.
 */
function ModelSelect({ label, value, first, disabled, onSave }: { label: string; value: string; first: string; disabled: boolean; onSave: (v: string) => void }) {
  const known = MODELS.some(([id]) => id === value);
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const showCustom = custom || (value !== '' && !known);
  return (
    <span className="rx-msel">
      <Select size="small" aria-label={label} disabled={disabled} value={showCustom ? 'custom' : value}
        onChange={(_, d) => { if (d.value === 'custom') { setCustom(true); return; } setCustom(false); onSave(d.value); }}>
        <option value="">{first}</option>
        {MODELS.map(([id, key]) => <option key={id} value={id}>{S[key]}</option>)}
        <option value="custom">{S.sModelCustom}</option>
      </Select>
      {showCustom && <Input size="small" aria-label={S.sModelCustom} placeholder={S.sModelCustomPlace} disabled={disabled} value={text} onChange={(_, d) => setText(d.value)}
        onBlur={() => { const v = text.trim(); if (v !== value) onSave(v); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const v = text.trim(); if (v !== value) onSave(v); } }} />}
    </span>
  );
}

/** One effort pick: a dropdown with Default (or Same as default) first, then Low to Max. */
function EffortSelect({ label, value, first, disabled, onSave }: { label: string; value: string; first: string; disabled: boolean; onSave: (v: string) => void }) {
  return (
    <Select size="small" aria-label={label} disabled={disabled} value={EFFORTS.some(([id]) => id === value) ? value : ''} onChange={(_, d) => onSave(d.value)}>
      <option value="">{first}</option>
      {EFFORTS.map(([id, key]) => <option key={id} value={id}>{S[key]}</option>)}
    </Select>
  );
}

/**
 * The Model and Effort rows under the platform row: each shows the global default, and By action opens one more of each for Sweep, Review, and Update.
 * A key that the host does not know yet reads as Default. When the host says cloud runs cannot set them and runs go to the cloud, the controls are off with the reason.
 * @req FR:reactor/sweep-driver/settings.card.model
 * @req FR:reactor/sweep-driver/settings.card.model.action
 * @req FR:reactor/sweep-driver/settings.card.model.cloud
 */
function ModelRows({ host, values, save }: { host: QueueHost; values: Values; save: Save }) {
  const [open, setOpen] = useState(false);
  const [cloudOk, setCloudOk] = useState(true);
  useEffect(() => { let live = true; host.aiSettings?.().then((s) => { if (live) setCloudOk(s.cloud); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  const off = runInOf(values) === 'cloud' && !cloudOk;
  const read = (k: string) => (values[k] ?? '').trim();
  const putModel = (key: string) => (v: string) => void save({ [key]: v }, S.sToastModel);
  const putEffort = (key: string) => (v: string) => void save({ [key]: v }, S.sToastEffort);
  return (
    <>
      <div className="rx-srow rx-mrow"><span className="rx-grow"><Labeled info={S.sModelInfo}>{S.sModelLabel}</Labeled></span><ModelSelect label={S.sModelLabel} value={read('queue.agent.model')} first={S.sModelDefault} disabled={off} onSave={putModel('queue.agent.model')} /></div>
      <div className="rx-srow rx-mrow"><span className="rx-grow"><Labeled info={S.sEffortInfo}>{S.sEffortLabel}</Labeled></span><EffortSelect label={S.sEffortLabel} value={read('queue.agent.effort')} first={S.sModelDefault} disabled={off} onSave={putEffort('queue.agent.effort')} /></div>
      {off && <p className="rx-m rx-srow" role="status">{S.sModelCloudOff}</p>}
      <div className="rx-acmore">
        <button type="button" className="rx-adisc" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight16Regular aria-hidden />{S.sByAction}</button>
        {open && ACTIONS.map(([id, name]) => (
          <div key={id} className="rx-mact">
            <span className="rx-m rx-mactn">{S[name]}</span>
            <ModelSelect label={t('sModelFor', { action: S[name] })} value={read(`queue.agent.model.${id}`)} first={S.sSameAsDefault} disabled={off} onSave={putModel(`queue.agent.model.${id}`)} />
            <EffortSelect label={t('sEffortFor', { action: S[name] })} value={read(`queue.agent.effort.${id}`)} first={S.sSameAsDefault} disabled={off} onSave={putEffort(`queue.agent.effort.${id}`)} />
          </div>
        ))}
      </div>
    </>
  );
}

/** The minutes between looks: the saved value, else the default of the host. */
const autoMin = (values: Values) => wholeIn(values['queue.agent.autoMin'] ?? '', 1, 120) ?? AUTO_MIN;

/**
 * The Details fold: how often Auto-sweep looks, the fixed worktrees folder, read only, and Run a test, kept here in case the owner wants to check now.
 * @req FR:reactor/sweep-driver/settings.card.interval
 * @req FR:reactor/sweep-driver/settings.card.details
 * @req FR:reactor/sweep-driver/verify.page
 */
function Details({ driver, values, save, testing, onTest }: { driver?: Driver; values: Values; save: Save; testing: boolean; onTest: () => void }) {
  const min = autoMin(values);
  const root = driver?.view?.workspace?.root;
  const canTest = !!driver?.host.verifyAi;
  return (
    <>
      <div className="rx-srow"><span className="rx-grow" data-testid="auto-min">{S.sAutoMinLine} <InPlace label={S.sAutoMinLabel} min={1} max={120} value={min} unit={S.sAutoMinUnit} onSave={(n) => void save({ 'queue.agent.autoMin': String(n) }, S.sToastAuto)} /></span></div>
      {root && <div className="rx-srow"><span className="rx-grow"><Labeled info={S.sWorktreesInfo}>{S.sWorktrees}</Labeled></span><code className="rx-path" data-testid="worktrees-root"><bdi>{root}</bdi></code></div>}
      <div className="rx-srow">
        <span className="rx-grow rx-m">{canTest ? S.sVerifyTip : S.sVerifyNone}</span>
        <Button size="small" appearance="subtle" icon={<Beaker16Regular />} disabledFocusable={!canTest || testing || !!driver?.view?.verify?.running} title={canTest ? S.sVerifyTip : S.sVerifyNone} onClick={onTest}>{S.sVerifyTest}</Button>
      </div>
    </>
  );
}

/**
 * The Sweep card: the AI platform row, then the folds: Details, with how often Auto-sweep looks in its summary, Limits, and the blocks Settings passes in.
 * A change saves to the user file and tells the owner.
 * @req FR:reactor/sweep-driver/settings.card
 * @req FR:reactor/sweep-driver/settings.card.save
 * @req FR:reactor/sweep-driver/settings.card.merge
 * @req FR:reactor/sweep-driver/settings.card.fold
 * @req FR:reactor/sweep-driver/settings.card.details
 * @req FR:reactor/sweep-driver/settings.card.interval
 */
export function SweepCard({ host, driver, values, save, children }: { host: QueueHost; /** The sweep driver: the card reads its state, pauses or resumes it, and runs its test. */ driver?: Driver; values: Values; save: Save; /** The folded blocks after Limits. */ children?: ReactNode }) {
  const lim = limitsOf(values);
  const put = (patch: Values) => void save(patch, S.sToastAuto);
  const [testing, setTesting] = useState(false);
  const test = async () => { if (!driver) return; setTesting(true); try { await driver.verify(); } finally { setTesting(false); } };
  const summary = t('sLimitsSummary', { sessions: lim.sessions, servers: lim.servers, cpu: lim.cpu[0], mem: lim.mem[0], retries: lim.retries });
  return (
    <section className="rx-card rx-acct rx-mgr" aria-label={S.sSweep}>
      <Platform host={host} driver={driver} values={values} save={save} testing={testing} onTest={() => void test()} />
      {driver && <Fold id="details" label={S.sSweepDetails} show={S.sSweepDetailsShow} hide={S.sSweepDetailsHide} summary={t('sAutoEvery', { n: autoMin(values) })} testid="details-summary"><Details driver={driver} values={values} save={save} testing={testing} onTest={() => void test()} /></Fold>}
      <Fold id="limits" label={S.sLimits} show={S.sLimitsShow} hide={S.sLimitsHide} summary={summary} testid="limits-summary">
        <LimitRow label={S.sMaxSessions} info={S.sMaxSessionsInfo} min={1} max={10} fieldMax={16} value={lim.sessions} warnAbove={5} warn={t('sSessionsWarn', { n: lim.sessions })} onSave={(n) => put({ 'queue.agent.maxSessions': String(n) })} />
        <LimitRow label={S.sMaxServers} info={S.sMaxServersInfo} min={0} max={8} fieldMax={16} value={lim.servers} onSave={(n) => put({ 'queue.agent.maxServers': String(n) })} />
        <LimitRow label={S.sCpuLimit} info={S.sCpuInfo} min={10} max={100} step={5} unit="%" value={lim.cpu[0]} onSave={(n) => put({ 'queue.agent.cpu': withHigh(lim.cpu, n) })} />
        <LimitRow label={S.sMemLimit} info={S.sMemInfo} min={10} max={100} step={5} unit="%" value={lim.mem[0]} onSave={(n) => put({ 'queue.agent.mem': withHigh(lim.mem, n) })} />
        {/* The host answers its default, so the page holds no near mark of its own. @req FR:reactor/sweep-driver/governor.near */}
        {(lim.near ?? driver?.view?.capacity.near) !== undefined && <LimitRow label={S.sNear} info={S.sNearInfo} min={50} max={99} unit="%" value={(lim.near ?? driver?.view?.capacity.near)!} onSave={(n) => put({ 'queue.driver.nearPercent': String(n) })} />}
        <LimitRow label={S.sMaxRetries} info={S.sMaxRetriesHint} min={0} max={5} value={lim.retries} onSave={(n) => put({ 'queue.agent.maxRetries': String(n) })} />
      </Fold>
      {children}
    </section>
  );
}
