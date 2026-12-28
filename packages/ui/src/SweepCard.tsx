/**
 * The Sweep card of Settings: the AI platform row, like the Account row, with the model and effort menu; the Run in row; the Auto-sweep row; then folded blocks:
 * Details (how often it looks, the worktrees folder, and Run a test), Limits, and the blocks Settings passes in (Catalyst repos and Other repos).
 * Each fold shows a one-line summary and nests its block at the shared indent.
 */
import { Fail } from './notify';
import { PrimaryToggle } from './toggles';
import { RxSlider } from './RxSlider';
import { StatusIcon } from './statusIcon';
import { useContext, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import { Switch, Textarea, ArrowSync16Regular, ChevronRight16Regular, Beaker16Regular, Button, Edit16Regular, InfoLabel, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Warning16Regular, Bot16Regular, ChevronDown16Regular, Cloud16Regular, Desktop16Regular, DataUsage16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MenuItemRadio, MenuDivider, ToggleButton, MenuButton } from './genesis';
import { ErrorFlyout } from './errorReport';
import { AiToolIcon, aiToolOf } from './aiTool';
import { runInOf, useCloudReady } from './RunInRow';
import { AutoSweepRow, GlyphIcon } from './CapacityGauge';
import { runCauseAction } from './sweepCause';
import { Fold, FoldRequest } from './AgentSettings';
import { ToriFix } from './toriLive';
import type { Driver } from './driver';
import { AUTO_MIN_DEFAULT } from '@xerilium/catalyst-queue/settings';
import { firstFix } from './autoRun';
import { type DriverView, autoOn, limitsOf, quotaCritical, statusOf, wholeIn, withHigh } from './capacity';
import type { QueueHost } from './host';
import type { Values } from './policy';
import { S, ageText, t } from './strings';
import { MODELS, EFFORTS, plain } from './models';
import { errorText } from './errorText';
import { timeText } from './format';

type Save = (patch: Values, text: string) => Promise<void>;
/** The minutes between looks when the owner set none: the default of the host. @req FR:reactor/sweep-driver/auto.tick */
const AUTO_MIN = AUTO_MIN_DEFAULT;
const fail = (e: unknown) => errorText(e);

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
export function LimitRow({ label, info, min, max, step = 1, value, unit = '', fieldMax, warnAbove, warn, onSave, disabled, note, auto }: {
  label: string; info?: string; min: number; max: number; step?: number; value: number; unit?: string;
  fieldMax?: number; warnAbove?: number; warn?: string; onSave: (n: number) => void; /** The slider is locked. */ disabled?: boolean; /** Replaces the value field, such as Now 5. */ note?: string; /** The Auto switch of the row: it sits after the label, so the slider and the value keep the columns of every row. While on, the slider is locked and the value reads `Auto (n)`. */ auto?: { on: boolean; label: string; onChange: (on: boolean) => void; now: number };
}) {
  const [n, setN] = useState<number | null>(null);
  const now = n ?? value;
  const slid = (next: number) => { setN(null); if (next !== value) onSave(next); };
  return (
    <>
      <div className="rx-srow rx-wk">
        <span className="rx-grow rx-wkl"><Labeled info={info}>{label}</Labeled>{auto && <Switch className="rx-autosw" checked={auto.on} label={auto.label} aria-label={t('sAutoFor', { label })} onChange={(_, d) => auto.onChange(!!d.checked)} />}</span>
        <RxSlider min={min} max={max} step={step} disabled={disabled || auto?.on} value={auto?.on ? auto.now : now} label={label} onChange={setN} onCommit={() => n !== null && slid(n)} />
        {auto?.on ? <span className="rx-valb" data-static><output className="rx-val" aria-label={t('sValueOf', { label })}>{t('sAutoOf', { n: auto.now })}</output><Edit16Regular aria-hidden /></span> : note ? <span className="rx-m">{note}</span> : <InPlace label={label} min={min} max={fieldMax ?? max} value={value} shown={now} unit={unit} onSave={onSave} />}
      </div>
      {warnAbove !== undefined && now > warnAbove && warn && <p className="rx-warn rx-m" role="status"><StatusIcon tone="warning" />{warn}</p>}
    </>
  );
}

type Health = 'running' | 'waiting' | 'paused' | 'off' | 'busy' | 'fail';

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
 * @req FR:reactor/sweep-driver/breaker.resume
 */
/** Turns Auto-sweep on after the check passes, or off; keeps the first fix when the check fails. */
function useTurn(host: QueueHost, driver: Driver | undefined, save: Save) {
  const [why, setWhy] = useState('');
  const turn = async (next: boolean) => {
    setWhy('');
    if (!next) { await save({ 'queue.agent.auto': 'false' }, S.sToastAuto); driver?.refresh(); return; }
    try {
      const p = host.preflight ? await host.preflight() : null;
      if (p && !p.ok) { setWhy(firstFix(p)); return; }
      await save({ 'queue.agent.auto': 'true' }, S.sToastAuto);
      driver?.refresh();
    } catch (e) { setWhy(fail(e)); }
  };
  return { turn, why };
}

function Platform({ host, driver, values, save, testing, onTest, onLimits, auto }: { auto: ReturnType<typeof useTurn>; /** Opens the Limits group. */ onLimits?: () => void; host: QueueHost; driver?: Driver; values: Values; save: Save; testing: boolean; onTest: () => void }) {
  const { turn, why } = auto;
  const [open, setOpen] = useState(false);
  const cloud = useCloudReady(host, values);
  const v = driver?.view;
  // The driver knows best; the saved setting stands in until it answers.
  const on = v ? v.enabled && v.state !== 'off' : autoOn(values);
  const paused = on && v?.state === 'paused';
  const ver = v?.verify;
  const aiFail = !(testing || ver?.running) && ver?.ok === false;
  const cloudFail = cloud.on && cloud.ready.state === 'fail';
  const st = v ? statusOf(v) : undefined;
  const health: Health = testing || ver?.running ? 'busy' : aiFail || cloudFail ? 'fail' : !on ? 'off' : paused ? 'paused' : v?.state === 'waiting' ? 'waiting' : 'running';
  const reason = aiFail ? ver?.error ?? '' : cloud.ready.state === 'fail' ? t('sCloudNotReady', { reason: cloud.ready.reason }) : '';
  // The summary names what the status needs in plain words; a sign-in swaps the model picker for the Sign in button. @req FR:reactor/sweep-driver/status.settings
  const needSignIn = !!st?.signIn;
  const simple = needSignIn ? (st!.signIn === 'expired' ? S.capSignInExpired : S.sSignInFirst) : st?.setup && v?.block ? (v.block.label ?? S.capTipSetup) : v?.quota ? (v.quota.resetAt ? t('capQuotaTip', { time: timeText(v.quota.resetAt) }) : S.capQuotaTipNone) : '';
  const blocked = st?.setup === 'full' && !needSignIn;
  // The quota line takes the tone and the glyph of the ring. @req FR:reactor/sweep-driver/status.quota.severity
  const quotaTone = v?.quota && !needSignIn && !st?.setup ? (quotaCritical(v.quota) ? 'error' as const : 'warn' as const) : undefined;
  // The button opens the fix of the failed check: the limits, the connection test, or the fix text. @req FR:reactor/sweep-driver/status.settings.fix
  const fixOf = (b: NonNullable<DriverView['block']>) => b.check ?? (/limits/i.test(b.label ?? '') ? 'limits' : /AI test/i.test(b.label ?? '') ? 'ai' : /cloud/i.test(b.label ?? '') ? 'cloud' : /claude/i.test(b.label ?? '') ? 'claude' : undefined);
  const [fixing, setFixing] = useState(false);
  const fix = () => { const k = v?.block ? fixOf(v.block) : undefined; if (k === 'limits') onLimits?.(); else if (k === 'ai') onTest(); else if (v?.block?.fix || k) setFixing(true); else void turn(true); };
  const via = v?.agent?.via ?? S.sAiVia;
  const line = health === 'busy' ? S.sAiChecking : v?.agent?.email ? t('sAiSignedAs', { email: v.agent.email, via }) : ver?.ok === true ? t('sAiSigned', { via }) : S.sAiNotChecked;
  // A tool counts as connected once the host names its account or a check passed.
  const linked = health !== 'fail' && (!!v?.agent || ver?.ok === true);
  return (
    <div className="rx-basic">
      <div className="rx-acrow rx-airow" data-health={health}>
        <span className="rx-acav rx-aiav" aria-hidden data-tool={aiToolOf(via)} data-linked={linked || undefined}><AiToolIcon tool={aiToolOf(via)} linked={linked} /></span>
        <div className="rx-aid">
          <div className="rx-wn">{S.sAiName}</div>
          {simple
            ? <div className="rx-m rx-aierr" role="alert" data-testid="ai-simple" data-tone={quotaTone}>{quotaTone && <GlyphIcon icon={quotaTone} />}<span className="rx-aierrt">{simple}</span>{(v?.block?.fix || v?.quota?.detail) && <>{' '}<button type="button" className="rx-infom" aria-haspopup="dialog" onClick={() => (v?.quota?.detail && !st?.setup ? setOpen(true) : setFixing(true))}>{S.sAiDetails}</button></>}</div>
            : health === 'fail'
            ? <div className="rx-m rx-aierr" role="alert"><span className="rx-aierrt">{reason}</span> <button type="button" className="rx-infom" aria-haspopup="dialog" onClick={() => setOpen(true)}>{S.sAiDetails}</button></div>
            : <div className="rx-m" data-testid="ai-line">{line}</div>}
        </div>
        {needSignIn
          ? <Button size="small" appearance="primary" data-appearance="primary" disabled={!!v?.signingIn} onClick={() => void driver?.setPaused(false)}>{S.sSignInAction}</Button>
          : blocked
            ? <Button size="small" appearance="primary" data-appearance="primary" onClick={fix}>{v?.block?.label ?? S.capSetupLink}</Button>
            : <ModelMenu host={host} values={values} save={save} />}
      </div>
      {driver
        ? null
        : <div className="rx-capr"><span className="rx-capt">{S.capAutoRow}</span><span className="rx-capoff"><span className="rx-m" role="status">{on ? S.capRunning : S.capDisabled}</span>{!on && <Button size="small" appearance="subtle" onClick={() => void turn(true)}>{S.capStart}</Button>}</span></div>}
      <Fail id="auto-on" text={why ? t('sAutoCantTurnOn', { reason: why }) : undefined} />
      {paused && driver?.resumeBlock && <div className="rx-srow"><span className="rx-grow rx-err" role="status">{t('tripBlocked', { reason: driver.resumeBlock })}</span><Button size="small" appearance="subtle" icon={<ArrowSync16Regular />} onClick={() => void driver.recheck()}>{S.tripRecheck}</Button></div>}
      <ErrorFlyout open={fixing} onClose={() => setFixing(false)} title={v?.block?.label ?? S.sAiErrTitle} error={v?.block?.fix ?? S.sFixClaudeText} what={v?.block?.label ?? S.sAiErrTitle}><p className="rx-err" role="alert">{v?.block?.fix ?? S.sFixClaudeText}</p></ErrorFlyout>
      <ErrorFlyout open={open && v?.quota?.detail !== undefined} onClose={() => setOpen(false)} title={S.sQuotaTitle} what={S.sQuotaTitle}><p>{v?.quota?.detail}</p></ErrorFlyout>
      <ErrorFlyout open={open && health === 'fail'} onClose={() => setOpen(false)} title={S.sAiErrTitle} error={reason} what={S.sAiErrTitle}>
        <div className="rx-aifly">
          <p className="rx-err" role="alert">{reason}</p>
          {aiFail && ver?.at && driver && <p className="rx-m">{t('sAiErrAt', { age: ageText(Math.max(0, driver.now() - Date.parse(ver.at))) })}</p>}
          <div className="rx-aiflya">
            {aiFail && <Button icon={<Beaker16Regular />} disabled={!driver?.host.verifyAi} onClick={() => { setOpen(false); onTest(); }}>{S.sVerifyTest}</Button>}
            {cloudFail && <Button icon={<ArrowSync16Regular />} onClick={() => void cloud.check()}>{S.sCloudRecheck}</Button>}
          </div>
        </div>
      </ErrorFlyout>
    </div>
  );
}


/** A dialog for any other model id. */
function CustomModel({ open, value, onSave, onClose }: { open: boolean; value: string; onSave: (v: string) => void; onClose: () => void }) {
  const [text, setText] = useState(value);
  useEffect(() => { if (open) setText(value); }, [open, value]);
  return (
    <Dialog open={open} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface aria-label={S.sModelCustom}>
        <DialogBody>
          <DialogTitle>{S.sModelCustom}</DialogTitle>
          <DialogContent><Input aria-label={S.sModelCustom} placeholder={S.sModelCustomPlace} value={text} onChange={(_, d) => setText(d.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSave(text.trim()); } }} /></DialogContent>
          <DialogActions><Button appearance="primary" onClick={() => onSave(text.trim())}>{S.sModelCustomSave}</Button><Button onClick={onClose}>{S.sSetupCancel}</Button></DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/**
 * The model and effort menu at the end of the platform row: a button that shows the choice, such as `Sonnet · Medium`, a menu of the models, and an Effort submenu.
 * A key that the host does not know yet reads as Default. When the host says cloud runs cannot set them and runs go to the cloud, the button is off with the reason.
 * @req FR:reactor/sweep-driver/settings.card.model
 * @req FR:reactor/sweep-driver/settings.card.model.cloud
 */
function ModelMenu({ host, values, save }: { host: QueueHost; values: Values; save: Save }) {
  const [cloudOk, setCloudOk] = useState(true);
  const [custom, setCustom] = useState(false);
  useEffect(() => { let live = true; host.aiSettings?.().then((s) => { if (live) setCloudOk(s.cloud); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  const off = runInOf(values) === 'cloud' && !cloudOk;
  const model = (values['queue.agent.model'] ?? '').trim();
  const effort = (values['queue.agent.effort'] ?? '').trim();
  const known = MODELS.find(([id]) => id === model);
  const modelWord = !model ? S.sModelDefault : known ? plain(S[known[1]]) : model;
  const effortWord = EFFORTS.find(([id]) => id === effort);
  const label = [modelWord, effortWord ? plain(S[effortWord[1]]) : ''].filter(Boolean).join(' · ');
  const radio = (name: string, value: string, word: string, icon: ReactElement) => <MenuItemRadio key={value} icon={icon} name={name} value={value}>{word}</MenuItemRadio>;
  return (
    <span className="rx-modelm">
      <Menu checkedValues={{ model: [known ? model : model ? 'custom' : ''] }}
        onCheckedValueChange={(_, d) => { const v = d.checkedItems[0] ?? ''; if (v === 'custom') setCustom(true); else void save({ 'queue.agent.model': v }, S.sToastModel); }}>
        <MenuTrigger disableButtonEnhancement>
          <MenuButton size="small" appearance="subtle" icon={<Bot16Regular />} menuIcon={<ChevronDown16Regular />} disabled={off} aria-label={t('sModelMenu', { choice: label })} title={off ? S.sModelCloudOff : S.sModelInfo}>{label}</MenuButton>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {radio('model', '', S.sModelDefault, <Bot16Regular />)}
            {MODELS.map(([id, key]) => radio('model', id, S[key], <Bot16Regular />))}
            {radio('model', 'custom', S.sModelCustom, <Edit16Regular />)}
            <MenuDivider />
            <Menu checkedValues={{ effort: [effortWord ? effort : ''] }} onCheckedValueChange={(_, d) => void save({ 'queue.agent.effort': d.checkedItems[0] ?? '' }, S.sToastEffort)}>
              <MenuTrigger disableButtonEnhancement><MenuItem icon={<DataUsage16Regular />}>{S.sEffortLabel}</MenuItem></MenuTrigger>
              <MenuPopover><MenuList>{radio('effort', '', S.sModelDefault, <DataUsage16Regular />)}{EFFORTS.map(([id, key]) => radio('effort', id, S[key], <DataUsage16Regular />))}</MenuList></MenuPopover>
            </Menu>
          </MenuList>
        </MenuPopover>
      </Menu>
      {off && <span className="rx-m" role="status">{S.sModelCloudOff}</span>}
      <CustomModel open={custom} value={known ? '' : model} onSave={(v) => { setCustom(false); void save({ 'queue.agent.model': v }, S.sToastModel); }} onClose={() => setCustom(false)} />
    </span>
  );
}

/**
 * The Options group: where runs go, the worktrees folder, and the connection test. Its summary shows the run location.
 * @req FR:reactor/sweep-driver/settings.options
 * @req FR:reactor/sweep-driver/settings.options.group
 */
function Options({ host, driver, values, save, testing, onTest }: { host: QueueHost; driver?: Driver; values: Values; save: Save; testing: boolean; onTest: () => void }) {
  const where = runInOf(values);
  const root = driver?.view?.workspace?.root;
  const canTest = !!driver?.host.verifyAi;
  const [cleaned, setCleaned] = useState('');
  const [cleaning, setCleaning] = useState(false);
  const clean = async () => {
    setCleaning(true);
    try { const r = await host.cleanWorktrees!(); setCleaned(r.worktrees === 0 ? S.sCleanNone : r.worktrees === 1 ? S.sCleanOne : t('sCleanDone', { n: r.worktrees })); void driver?.refresh(); } catch { setCleaned(S.sCleanFail); } finally { setCleaning(false); }
  };
  return (
    <Fold id="options" label={S.sOptions} show={S.sOptionsShow} hide={S.sOptionsHide} testid="options-summary"
      summary={<span className="rx-osum">{where === 'cloud' ? <Cloud16Regular aria-hidden /> : <Desktop16Regular aria-hidden />}{where === 'cloud' ? S.sRunInCloud : S.sRunInLocal}</span>}>
            {host.preflight && <div className="rx-srow rx-runinrow">
        <span className="rx-grow"><InfoLabel info={S.sRunInInfo}>{S.sRunIn}</InfoLabel></span>
        <PrimaryToggle label={S.sRunIn} value={runInOf(values)} onPick={(w) => { if (runInOf(values) !== w) void save({ 'queue.agent.runIn': w }, S.sToastRunIn).then(() => driver?.refresh()); }} items={[['local', S.sRunInLocal, <Desktop16Regular key="l" />], ['cloud', S.sRunInCloud, <Cloud16Regular key="c" />]] as const} />
      </div>}
      {where === 'cloud' && driver?.view?.cloudDir && <div className="rx-srow"><span className="rx-grow"><Labeled info={S.sCloudDirInfo}>{S.sCloudDir}</Labeled></span><CloudDir path={driver.view.cloudDir.path} onSave={(v) => void save({ 'queue.agent.cloudDir': v }, S.sToastAuto)} /></div>}
      {root && <div className="rx-srow"><span className="rx-grow"><Labeled info={S.sWorktreesInfo}>{S.sWorktrees}</Labeled></span><code className="rx-path" data-testid="worktrees-root"><bdi>{root}</bdi></code></div>}
      {/* Bot PRs count as the owner's, so they do not wait forever. @req FR:reactor/board-page/settings.adoptbots */}
      <div className="rx-srow">
        <span className="rx-grow"><Labeled info={S.sAdoptBotsInfo}>{S.sAdoptBots}</Labeled></span>
        <Switch checked={values['queue.adoptBots'] !== 'false'} aria-label={S.sAdoptBots} onChange={(_, d) => void save({ 'queue.adoptBots': String(d.checked) }, S.sToastAuto)} />
      </div>
      {/* Resolve answered threads by itself, unless turned off. @req FR:reactor/sweep-driver/settings.card.autoresolve */}
      <div className="rx-srow">
        <span className="rx-grow"><Labeled info={S.sAutoResolveInfo}>{S.sAutoResolve}</Labeled></span>
        <Switch checked={!/^(false|off|no|0)$/i.test((values['queue.autoResolve'] ?? '').trim())} aria-label={S.sAutoResolve} onChange={(_, d) => void save({ 'queue.autoResolve': String(d.checked) }, S.sToastAuto)} />
      </div>
      {/* Short agent output, on unless turned off. @req FR:reactor/sweep-driver/run.terse */}
      <div className="rx-srow">
        <span className="rx-grow"><Labeled info={S.sTerseInfo}>{S.sTerse}</Labeled></span>
        <Switch checked={!/^(false|off|no|0)$/i.test((values['queue.agent.terse'] ?? '').trim())} aria-label={S.sTerse} onChange={(_, d) => void save({ 'queue.agent.terse': String(d.checked) }, S.sToastAuto)} />
      </div>
      {/* Page reading for agents, off unless turned on; the sites field shows only while it is on. @req FR:reactor/sweep-driver/settings.card.web */}
      <div className="rx-srow">
        <span className="rx-grow"><Labeled info={S.sWebInfo}>{S.sWeb}</Labeled></span>
        <Switch checked={/^(true|on|yes|1)$/i.test((values['queue.agent.web'] ?? '').trim())} aria-label={S.sWeb} onChange={(_, d) => void save({ 'queue.agent.web': String(d.checked) }, S.sToastAuto)} />
      </div>
      {/^(true|on|yes|1)$/i.test((values['queue.agent.web'] ?? '').trim()) && <div className="rx-srow">
        <span className="rx-grow"><Labeled info={S.sWebSitesInfo}>{S.sWebSites}</Labeled></span>
        <WebSites value={values['queue.agent.webSites'] ?? ''} onSave={(v) => void save({ 'queue.agent.webSites': v }, S.sToastAuto)} />
      </div>}
      {/* One pass of cleanup on a click. @req FR:reactor/sweep-driver/settings.card.cleanup */}
      {host.cleanWorktrees && <div className="rx-srow">
        <span className="rx-grow"><Labeled info={S.sCleanInfo}>{S.sCleanLabel}</Labeled>{cleaned && <span className="rx-m" role="status"> {cleaned}</span>}</span>
        <Button size="small" appearance="subtle" disabled={cleaning} onClick={() => void clean()}>{S.sCleanNow}</Button>
      </div>}
      <div className="rx-srow">
        <span className="rx-grow rx-m">{canTest ? S.sVerifyTip : S.sVerifyNone}</span>
        <Button size="small" appearance="subtle" icon={<Beaker16Regular />} disabledFocusable={!canTest || testing || !!driver?.view?.verify?.running} title={canTest ? S.sVerifyTip : S.sVerifyNone} onClick={onTest}>{S.sVerifyTest}</Button>
      </div>
    </Fold>
  );
}

/** The days of no run after which the working folder of a PR goes: the saved value, else 7; 0 keeps all. */
const worktreeDays = (values: Values) => wholeIn(values['queue.agent.worktreeDays'] ?? '', 0, 3650) ?? 7;

/** The minutes between looks: the saved value, else the default of the host. */
const autoMin = (values: Values) => wholeIn(values['queue.agent.autoMin'] ?? '', 1, 120) ?? AUTO_MIN;

/** A full path: absolute, or from the home folder. The host ignores any other. */
export const fullPath = (p: string): boolean => /^(\/|~(\/|$)|[A-Za-z]:[\\/])/.test(p);

/** The sites agents may read: one host per line or comma; it saves on leaving the field. */
function WebSites({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  return <Textarea size="small" className="rx-path" rows={3} aria-label={S.sWebSites} placeholder="github.com" value={text} onChange={(_, d) => setText(d.value)} onBlur={() => { const v = text.trim(); if (v !== value.trim()) onSave(v); }} />;
}

/**
 * The cloud folder field: it saves on leaving, accepts a full path or none, and flags any other.
 * @req FR:reactor/sweep-driver/status.settings.cloud
 */
function CloudDir({ path, onSave }: { path: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(path);
  const [bad, setBad] = useState(false);
  const id = useId();
  useEffect(() => { setText(path); setBad(false); }, [path]);
  const commit = () => { const v = text.trim(); if (v !== '' && !fullPath(v)) { setBad(true); return; } setBad(false); if (v !== path) onSave(v); };
  return (
    <span className="rx-grow rx-clouddir">
      <Input size="small" className="rx-path" aria-label={S.sCloudDir} aria-invalid={bad || undefined} aria-describedby={bad ? id : undefined} value={text} onChange={(_, d) => { setText(d.value); setBad(false); }} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      {bad && <span id={id} role="alert" className="rx-err">{S.sCloudDirBad}</span>}
    </span>
  );
}

/**
 * The Details fold: how often Auto-sweep looks, the fixed worktrees folder, read only, and Run a test, kept here in case the owner wants to check now.
 * @req FR:reactor/sweep-driver/settings.card.interval
 * @req FR:reactor/sweep-driver/settings.card.details
 * @req FR:reactor/sweep-driver/verify.page
 */
function Details({ values, save }: { values: Values; save: Save }) {
  const min = autoMin(values);
  return <div className="rx-srow"><span className="rx-grow" data-testid="auto-min">{S.sAutoMinLine} <InPlace label={S.sAutoMinLabel} min={1} max={120} value={min} unit={S.sAutoMinUnit} onSave={(n) => void save({ 'queue.agent.autoMin': String(n) }, S.sToastAuto)} /></span></div>;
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
 * @req FR:reactor/sweep-driver/status.defaults.sections
 */
export function SweepCard({ host, driver, values, save, children }: { host: QueueHost; /** The sweep driver: the card reads its state, pauses or resumes it, and runs its test. */ driver?: Driver; values: Values; save: Save; /** The folded blocks after Limits. */ children?: ReactNode }) {
  const lim = limitsOf(values);
  const auto = useTurn(host, driver, save);
  // Without a sign-in nothing runs, so Options, Auto-sweep, and Limits are hidden. @req FR:reactor/sweep-driver/status.settings
  const hidden = !!(driver?.view && statusOf(driver.view).signIn);
  const put = (patch: Values) => void save(patch, S.sToastAuto);
  const [testing, setTesting] = useState(false);
  const outer = useContext(FoldRequest);
  const [openLimits, setOpenLimits] = useState(false);
  const test = async () => { if (!driver) return; setTesting(true); try { await driver.verify(); } finally { setTesting(false); } };
  const count = (n: number, one: 'sCountSession' | 'sCountServer' | 'sCountRetry', many: 'sCountSessions' | 'sCountServers' | 'sCountRetries') => (n === 1 ? t(one) : t(many, { n }));
  const summary = t('sLimitsSummary', { sessions: count(lim.sessions, 'sCountSession', 'sCountSessions'), servers: count(lim.servers, 'sCountServer', 'sCountServers'), cpu: lim.cpu[0], mem: lim.mem[0], retries: count(lim.retries, 'sCountRetry', 'sCountRetries') });
  return (
    <FoldRequest.Provider value={openLimits ? [...outer, 'limits'] : outer}><section className="rx-card rx-acct rx-mgr" aria-label={S.sSweep} data-section="sweep">
      <Platform host={host} driver={driver} values={values} save={save} testing={testing} onTest={() => void test()} onLimits={() => setOpenLimits(true)} auto={auto} />
      {!hidden && <Options host={host} driver={driver} values={values} save={save} testing={testing} onTest={() => void test()} />}
      {/* @req FR:reactor/chat/tori.setting.nest */}
      {driver && !hidden && <Fold id="details" label={S.sAutoSweepGroup} show={S.sSweepDetailsShow} hide={S.sSweepDetailsHide} summary={t('sAutoEvery', { n: autoMin(values) })} testid="details-summary" action={<AutoSweepRow driver={driver} inline onSetup={() => void auto.turn(true)} onCause={(a) => runCauseAction(a, { resume: () => void driver.setPaused(false), signin: () => void driver.setPaused(false), setup: () => void driver.autoRun.setup(), check: () => void driver.checkAgain(), storage: () => undefined, folder: () => void driver.host.revealLog?.() })} />}><Details values={values} save={save} />{host.chat?.tori && <ToriFix tori={host.chat.tori} />}</Fold>}
      {/* Without a driver there is no Auto-sweep row to nest it under. */}
      {/* @req FR:reactor/chat/tori.setting.place */}
      {!driver && !hidden && host.chat?.tori && <ToriFix tori={host.chat.tori} />}
      {!hidden && <Fold id="limits" label={S.sLimits} show={S.sLimitsShow} hide={S.sLimitsHide} summary={summary} testid="limits-summary">
        <LimitRow label={S.sMaxSessions} info={S.sMaxSessionsInfo} min={1} max={10} fieldMax={16} value={lim.sessions} warnAbove={5} warn={t('sSessionsWarn', { n: lim.sessions })} onSave={(n) => put({ 'queue.agent.maxSessions': String(n) })} />
        <LimitRow label={S.sMaxServers} info={S.sMaxServersInfo} min={0} max={8} fieldMax={16} value={lim.servers} onSave={(n) => put({ 'queue.agent.maxServers': String(n) })} />
        <LimitRow label={S.sCpuLimit} info={S.sCpuInfo} min={10} max={100} step={5} unit="%" value={lim.cpu[0]} onSave={(n) => put({ 'queue.agent.cpu': withHigh(lim.cpu, n) })} />
        <LimitRow label={S.sMemLimit} info={S.sMemInfo} min={10} max={100} step={5} unit="%" value={lim.mem[0]} onSave={(n) => put({ 'queue.agent.mem': withHigh(lim.mem, n) })} />
        <LimitRow label={S.sWorktreeGB} info={S.sWorktreeGBInfo} min={1} max={200} fieldMax={5000} unit=" GB" value={lim.worktreeGB} onSave={(n) => put({ 'queue.agent.worktreeGB': String(n) })} />
        {/* The host answers its default, so the page holds no near mark of its own. @req FR:reactor/sweep-driver/governor.near */}
        {(lim.near ?? driver?.view?.capacity.near) !== undefined && <LimitRow label={S.sNear} info={S.sNearInfo} min={50} max={95} step={5} unit="%" value={(lim.near ?? driver?.view?.capacity.near)!} onSave={(n) => put({ 'queue.driver.nearPercent': String(n) })} />}
        <LimitRow label={S.sQuickSlots} info={S.sQuickSlotsInfo} min={1} max={12} value={lim.quickAuto ? (driver?.view?.flyout?.quickSlots?.effective ?? lim.quickSlots ?? 3) : (lim.quickSlots ?? 3)} auto={{ on: lim.quickAuto, label: S.sQuickAuto, now: driver?.view?.flyout?.quickSlots?.effective ?? lim.quickSlots ?? 3, onChange: (on) => put({ 'queue.agent.quickSlotsAuto': String(on) }) }} onSave={(n) => put({ 'queue.agent.quickSlots': String(n) })} />
        <LimitRow label={S.sLocalTimeout} info={S.sLocalTimeoutInfo} min={5} max={240} fieldMax={1440} step={5} unit=" min" value={lim.localTimeoutMin} onSave={(n) => put({ 'queue.agent.localTimeoutMin': String(n) })} />
        {/* @req FR:reactor/actions/loop.timeout */}
        <LimitRow label={S.sLoopTimeout} info={S.sLoopTimeoutInfo} min={5} max={240} fieldMax={1440} step={5} unit=" min" value={lim.loopTimeoutMin} onSave={(n) => put({ 'queue.loop.timeoutMin': String(n) })} />
        {/* @req FR:reactor/sweep-driver/settings.card.worktreedays */}
        <LimitRow label={S.sWorktreeDays} info={S.sWorktreeDaysInfo} min={0} max={30} fieldMax={3650} unit=" days" value={worktreeDays(values)} note={worktreeDays(values) === 0 ? S.sWorktreeDaysKeep : undefined} onSave={(n) => put({ 'queue.agent.worktreeDays': String(n) })} />
        <LimitRow label={S.sMaxRetries} info={S.sMaxRetriesHint} min={0} max={5} value={lim.retries} onSave={(n) => put({ 'queue.agent.maxRetries': String(n) })} />
      </Fold>}
      {children}
    </section></FoldRequest.Provider>
  );
}
