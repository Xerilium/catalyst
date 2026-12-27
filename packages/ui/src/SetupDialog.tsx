/**
 * The setup dialog: one row per item, one next action, and a terminal for each install and sign-in.
 * Reactor shows the command before a click and never sees a password, token, or code.
 * @req FR:reactor/setup/walk
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowSync16Regular, Button, Copy16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, Dismiss16Regular, Open16Regular, Skeleton, SkeletonItem } from './genesis';
import { Callout, CalloutAction } from './callout';
import { ChecklistRow } from './checklistRow';
import { Disclosure } from './disclosure';
import { ReactorMark } from './mark';
import { StepProgress } from './stepProgress';
import { StepIcon, TermView, type TermIo } from './CloudSetup';
import type { QueueHost, SetupId, SetupItem, SetupOptionId, SetupView } from './host';
import { S, t } from './strings';
import { errorText } from './errorText';

/** The dialog opens from the page on first open and from the Setup check card. */
const open = (() => {
  let on = false;
  const subs = new Set<() => void>();
  return { set(v: boolean) { if (on !== v) { on = v; for (const fn of subs) fn(); } }, get: () => on, subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; } };
})();
export const openSetup = (): void => open.set(true);
/** Closes the dialog with no stop of a terminal. */
export const closeSetup = (): void => open.set(false);

const key = (id: SetupId) => id.replace('-', '_');
const nameOf = (id: SetupId): string => t(`setupName_${key(id)}` as 'setupName_git');
const stateText = (s: SetupItem['state']): string => t(`setupState_${s.replace('-', '_')}` as 'setupState_ready');

/** The first line of a row, in plain words. @req FR:reactor/setup/walk.copy */
export function firstLine(i: SetupItem): string {
  const name = nameOf(i.id);
  if (i.state === 'ready') return i.via ? t('setupViaToken', { source: i.via }) : i.version ?? '';
  // @req FR:reactor/setup/offline.cannot
  if (i.state === 'blocked') return i.hold === 'offline' ? S.setupOffline : t('setupFinishFirst', { name: nameOf(i.hold as SetupId) });
  if (i.session?.failed) return i.session.failed.startsWith('Finish the installer') ? S.setupFailXcode : i.session.kind === 'signin' ? S.setupFailSignin : S.setupFailInstall;
  if (i.id === 'catalyst') return i.repos?.length ? t('setupCatalystRepos', { repos: i.repos.join(', ') }) : '';
  if (i.state === 'needs-signin' || i.actual === 'needs-signin') return i.expired ? S.setupExpired : t('setupNeedsSignin', { name });
  if (i.install?.channel === 'vendor' || i.install?.channelMissing) return t('setupMissingPage', { name });
  return t('setupMissing', { name, source: i.install?.source ?? '' });
}

/** The rows that are not ready or skipped. */
export const needAction = (v: SetupView | undefined): SetupItem[] => (v ? v.items.filter((i) => i.state !== 'ready' && i.state !== 'skipped') : []);

function CopyIcon({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const label = done ? S.setupCopied : S.setupCopyCmd;
  return <Button size="small" appearance="subtle" className="rx-tbb" aria-label={label} title={label} icon={<Copy16Regular />} onClick={() => { void navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); }} />;
}

const STEP1: SetupId[] = ['git', 'node', 'gh', 'claude'];
const STEP2: SetupId[] = ['github-auth', 'claude-auth'];
/** The tools the app cannot run without. @req FR:reactor/setup/wizard.gate */
// @req FR:reactor/setup/wizard.gate.optional
const REQUIRED: SetupId[] = ['git', 'node', 'gh'];
/** True while a required tool is not ready. */
export const requiredMissing = (v: SetupView | undefined): boolean => !!v && REQUIRED.some((id) => v.items.find((i) => i.id === id)?.state !== 'ready');
const done = (i: SetupItem | undefined) => !i || i.state === 'ready' || i.state === 'skipped';

/** The step to open on: the first that is not complete, else the last. @req FR:reactor/setup/wizard.start */
export function startStep(v: SetupView): 1 | 2 | 3 {
  const by = (ids: SetupId[]) => ids.every((id) => done(v.items.find((i) => i.id === id)));
  if (!by(STEP1)) return 1;
  if (!by(STEP2)) return 2;
  return 3;
}

/** What the main button of the footer does for the first item left in the step. @req FR:reactor/setup/wizard.steps.main */
interface Hero { label: string; run: () => void; quiet?: boolean; icon?: boolean }

/** The row of a tool or a sign-in. Only the active row opens its body. @req FR:reactor/setup/walk.dialog */
function ToolRow({ host, item, active, err, onChange, focusHero }: { host: QueueHost; item: SetupItem; active: boolean; err: string; onChange: (v: SetupView) => void; focusHero: () => void }) {
  const id = item.id;
  const io = useMemo<TermIo>(() => ({
    subscribe: (fn) => host.onSetupOut?.(id, fn),
    input: (d) => void host.setupInput?.(id, d),
    resize: (c, r) => void host.setupResize?.(id, c, r),
  }), [host, id]);
  const sess = item.session;
  const ready = item.state === 'ready';
  const skipped = item.state === 'skipped';
  const held = item.state === 'blocked';
  const running = !!sess && !sess.failed;
  const failed = !!sess?.failed;
  const mark = ready ? 'done' : running ? 'now' : failed ? 'fail' : 'todo';
  const install = item.install;
  const hasCmd = item.actual === 'missing' && !!install && install.command !== '' && !install.channelMissing;
  const name = nameOf(id);
  // @req FR:reactor/setup/walk.why
  const why = S[`setupLine_${key(id)}` as 'setupLine_git'];
  // @req FR:reactor/setup/skip.consequence
  const line = item.restart && !sess ? S.setupRestartLine : ready || (held && item.hold !== 'offline') || failed ? firstLine(item) : skipped ? `${S.setupSkippedWord}. ${why}` : active && item.actual === 'needs-signin' && item.expired ? S.setupExpired : why;
  // @req FR:reactor/setup/walk.dialog.states
  const stateText = running ? (sess!.kind === 'install' ? S.setupRunInstall : S.setupRunSignin) : failed ? '' : skipped ? '' : stateOf(item.state);
  return (
    <ChecklistRow data-state={item.state} data-id={id} active={active}
      mark={<StepIcon state={mark} />} name={name} line={line} lineFail={failed} state={stateText}
      trailing={skipped ? <Button size="small" appearance="transparent" className="rx-rowlink" onClick={() => void host.setupSkip?.(id, false).then(onChange)}>{S.setupOptSet}</Button> : undefined}>
      {active && !ready && (
        <>
          {hasCmd && !sess && (
            <div className="rx-code">
              <pre>{install!.command}</pre>
              <span className="rx-m rx-code-src">{install!.source}</span>
              {/* @req FR:reactor/setup/install.confirm.copy */}
              <CopyIcon text={install!.command} />
            </div>
          )}
          {/* @req FR:reactor/setup/signin.start.helper */}
          {running && sess!.terminal === 'panel' && <><TermView io={io} label={S.setupTerminal} onLeave={focusHero} /><p className="rx-setup-how rx-m">{sess!.kind === 'install' ? S.setupHelperInstall : id === 'github-auth' ? S.setupHelperGh : S.setupHelperClaude}</p></>}
          {running && sess!.terminal === 'app' && <p className="rx-setup-how">{S.setupAppOpened}</p>}
          {running && sess!.terminal === 'none' && <><p className="rx-setup-how rx-m">{S.setupRunYourself}</p><div className="rx-code"><pre>{sess!.command}</pre><CopyIcon text={sess!.command} /></div></>}
          {/* @req FR:reactor/setup/install.verify.fail */}
          {failed && <Disclosure label={S.setupDetails}><div className="rx-code"><pre>{sess!.command}</pre></div></Disclosure>}
          {install?.channelMissing === 'winget' && <p className="rx-m rx-sconseq">{t('setupWingetNote', { name })}</p>}
          {err && <p className="rx-setup-fail" role="alert">{err}</p>}
        </>
      )}
    </ChecklistRow>
  );
}
const stateOf = (s: SetupItem['state']): string => (s === 'ready' ? S.setupState_ready : stateText(s));

/** One optional repo item: a row with a check or a ring, one short line, and one text button. @req FR:reactor/setup/wizard.repos */
function OptionRow({ id, choice, line, onSet }: { id: SetupOptionId; choice?: 'chosen' | 'skipped'; line?: string; onSet: () => void }) {
  const on = choice === 'chosen';
  return (
    <ChecklistRow data-id={id} data-state={choice ?? 'todo'} mark={<StepIcon state={on ? 'done' : 'todo'} />} name={S[`setupOpt_${id}` as 'setupOpt_cloud']} line={line ?? S[`setupOptWhy_${id}` as 'setupOptWhy_cloud']}
      trailing={<Button size="small" appearance="transparent" className="rx-rowlink" aria-label={`${on ? S.setupEdit : S.setupOptSet}: ${S[`setupOpt_${id}` as 'setupOpt_cloud']}`} onClick={onSet}>{on ? S.setupEdit : S.setupOptSet}</Button>} />
  );
}

const STEPS = [1, 2, 3] as const;

/** The sheet while the first check runs. */
function SetupLoading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const id = setTimeout(() => setSlow(true), 300); return () => clearTimeout(id); }, []);
  return (
    <Dialog open modalType="modal">
      <DialogSurface aria-label={S.setupTitle} aria-busy className="rx-setup rx-setupall">
        <DialogBody>
          <DialogContent>
            <span className="rx-sr" role="status" aria-live="polite">{S.setupState_checking}</span>
            <div className="rx-wiz-top"><StepProgress steps={STEPS.map((n) => S[`setupStep${n}` as 'setupStep1'])} current={1} label={S.setupStepsLabel} /></div>
            <h1 className="rx-wiz-h">{S.setupHead1}</h1>
            <p className="rx-wiz-lead">{S.setupSub1}</p>
            {slow && <Skeleton aria-hidden className="rx-cl">{[0, 1, 2, 3].map((i) => <SkeletonItem key={i} size={40} />)}</Skeleton>}
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/**
 * The setup flow: three steps, one visible at a time, one main button in the footer. It opens on the first open until steps 1 and 2 are complete, and again from Settings.
 * The board stays behind the sheet, and Close is always there; the gate shows it as a window.
 * @req FR:reactor/setup/first.open
 * @req FR:reactor/setup/first.open.board
 * @req FR:reactor/setup/first.open.none
 * @req FR:reactor/setup/walk.dialog
 * @req FR:reactor/setup/walk.dialog.done
 * @req FR:reactor/setup/walk.a11y
 * @req FR:reactor/setup/wizard.steps
 * @req FR:reactor/setup/wizard.steps.install
 * @req FR:reactor/setup/wizard.steps.main
 * @req FR:reactor/setup/wizard.steps.progress
 * @req FR:reactor/setup/wizard.steps.signin
 * @req FR:reactor/setup/wizard.indicator
 * @req FR:reactor/setup/wizard.nav
 * @req FR:reactor/setup/wizard.nav.skip
 * @req FR:reactor/setup/wizard.nav.recheck
 * @req FR:reactor/setup/wizard.start
 * @req FR:reactor/setup/offline.back
 */
export function SetupDialog({ host, onSettings }: { host: QueueHost; /** Opens the Settings page. */ onSettings?: () => void }) {
  const on = useSyncExternalStore(open.subscribe, open.get);
  const [view, setView] = useState<SetupView>();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [live, setLive] = useState('');
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const placed = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const prev = useRef<Map<SetupId, string>>(new Map());
  const apply = useCallback((v: SetupView) => {
    setView(v);
    // One announcement per state change. @req FR:reactor/setup/walk.a11y
    for (const i of v.items) {
      const was = prev.current.get(i.id);
      if (was !== undefined && was !== i.state) setLive(t('setupLive', { name: nameOf(i.id), state: stateText(i.state) }));
      prev.current.set(i.id, i.state);
    }
  }, []);
  const load = useCallback(() => { host.setup?.().then(apply, () => undefined); }, [host, apply]);
  // The first open: read the check, and open the dialog when step 1 or 2 is not complete.
  useEffect(() => { if (!host.setup) return; host.setup().then((v) => { apply(v); if (startStep(v) !== 3 || requiredMissing(v)) open.set(true); }, () => undefined); }, [host, apply]);
  // The check runs again by itself: every 2 seconds while a terminal runs or the network is gone, and when the window gets the focus. @req FR:reactor/setup/signin.detect @req FR:reactor/setup/wizard.nav.recheck
  const busy = !!view?.items.some((i) => i.session && !i.session.failed);
  useEffect(() => {
    if (!on || (!busy && !view?.offline)) return undefined;
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, [on, busy, view?.offline, load]);
  useEffect(() => {
    if (!on) return undefined;
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [on, load]);
  useEffect(() => { if (!on) { placed.current = false; return; } load(); }, [on, load]);
  // The dialog lands on the first step that is not complete. @req FR:reactor/setup/wizard.start.settings
  useEffect(() => { if (on && view && !placed.current) { placed.current = true; setStep(startStep(view)); } }, [on, view]);
  const gated = requiredMissing(view);
  // Once the gate lifts, the dialog lands on the next step that is not complete. @req FR:reactor/setup/wizard.gate
  const wasGated = useRef(false);
  useEffect(() => {
    if (gated) { wasGated.current = true; setStep(1); return; }
    if (wasGated.current && view) { wasGated.current = false; const n = startStep(view); setStep(n); if (n !== 3) open.set(true); }
  }, [gated, view]);
  // The focus moves to the heading of each step, so a screen reader reads it.
  useEffect(() => { if (view && (on || gated)) heading.current?.focus(); }, [step, !!view, on, gated]); // eslint-disable-line react-hooks/exhaustive-deps
  // The first check: the heading shows at once, and the rows show as skeletons after 300 ms. @req FR:reactor/setup/walk.dialog
  if (!view && on) return <SetupLoading />;
  if (!view || (!on && !gated)) return null;
  const item = (id: SetupId) => view.items.find((i) => i.id === id)!;
  const close = () => { for (const i of view.items) if (i.session && !i.session.failed) void host.setupStop?.(i.id); open.set(false); };
  const ids = step === 1 ? STEP1 : step === 2 ? STEP2 : [];
  const rows = ids.map(item);
  const todo = rows.filter((i) => !done(i));
  const next = todo.find((i) => i.state !== 'blocked');
  const running = rows.find((i) => i.session && !i.session.failed);
  const go = (n: number) => { setErr(''); setStep(Math.max(1, Math.min(3, n)) as 1 | 2 | 3); };
  const skipStep = async () => {
    let v = view;
    for (const i of todo) v = (await host.setupSkip?.(i.id, true)) ?? v;
    apply(v);
    go(step + 1);
  };
  const run = (f?: Promise<SetupView>) => { setErr(''); f?.then(apply, (e: unknown) => setErr(errorText(e))); };
  const pick = (o: SetupOptionId, c: 'chosen' | 'skipped') => { host.setupOption?.(o, c).then(apply, () => undefined); };
  const lack = item('catalyst').repos?.length ?? 0;
  const lines: Partial<Record<SetupOptionId, string>> = { catalyst: lack === 1 ? S.setupCatalystLackOne : t('setupCatalystLack', { n: lack }) };
  // @req FR:reactor/setup/wizard.repos.set
  const setUp = (o: SetupOptionId) => { pick(o, 'chosen'); if (onSettings) { close(); onSettings(); } };
  const optRow = (o: SetupOptionId) => <OptionRow key={o} id={o} choice={view.options?.[o]} line={lines[o]} onSet={() => setUp(o)} />;
  const mainOpts: SetupOptionId[] = ['collections', ...(lack ? ['catalyst' as const] : [])];
  const moreOpts: SetupOptionId[] = [...(lack ? ['autopilot' as const, 'commands' as const] : []), 'cloud'];
  /** The main button: the next action of the first item left, else Continue or Done. */
  const hero = ((): Hero | undefined => {
    // @req FR:reactor/setup/wizard.repos.done
    if (step === 3) return { label: S.setupDone, run: close };
    if (running) return { label: S.setupCancel, quiet: true, run: () => run(host.setupStop?.(running.id)?.then(() => host.setup!())) };
    const failedItem = rows.find((i) => i.session?.failed);
    if (failedItem) return { label: S.setupTryAgain, run: () => run(failedItem.session!.kind === 'install' ? host.setupInstall?.(failedItem.id) : host.setupSignin?.(failedItem.id)) };
    if (todo.length === 0) return { label: S.setupContinue, run: () => go(step + 1) };
    if (!next) return undefined;
    const name = nameOf(next.id);
    const inst = next.install;
    if (next.restart && host.setupRestart) return { label: S.setupRestart, run: () => void host.setupRestart!() };
    if (next.actual === 'missing' && inst && (inst.channelMissing || inst.channel === 'vendor') && inst.page) return { label: t('setupOpenPage', { name }), icon: true, run: () => host.open(inst.page!, { external: true }) };
    // @req FR:reactor/setup/install.confirm.one
    if (next.actual === 'missing' && inst && inst.command !== '') return { label: t('setupInstallName', { name }), run: () => run(host.setupInstall?.(next.id)) };
    if (next.actual === 'needs-signin') return { label: next.id === 'github-auth' ? S.setupSignInGithub : S.setupSignInClaude, run: () => run(host.setupSignin?.(next.id)) };
    return undefined;
  })();
  const lead = step === 3 ? (startStep(view) === 3 || (STEP1.concat(STEP2)).every((i) => done(item(i))) ? S.setupSub3Ready : S.setupSub3) : todo.length === 0 ? (step === 1 ? S.setupAllInstalled : S.setupAllSignedIn) : S[`setupSub${step}` as 'setupSub1'];
  const focusHero = () => foot.current?.querySelector<HTMLElement>('[data-primary]')?.focus();
  const manual = !!rows.some((i) => i.session?.terminal === 'none');
  const bodyEl = (
    <>
      <span className="rx-sr" role="status" aria-live="polite">{live}</span>
      <div className="rx-wiz-top">
        {/* @req FR:reactor/board-page/setup.wizard.progress */}
        <StepProgress steps={STEPS.map((n) => S[`setupStep${n}` as 'setupStep1'])} current={step} label={S.setupStepsLabel} />
        {!gated && <Button appearance="subtle" size="small" className="rx-tbb" aria-label={S.setupClose} title={S.setupClose} icon={<Dismiss16Regular />} onClick={close} />}
      </div>
      <div className="rx-wiz-step" key={step}>
        <h1 className="rx-wiz-h" ref={heading} tabIndex={-1}>{S[`setupHead${step}` as 'setupHead1']}</h1>
        <p className="rx-wiz-lead" id="rx-setup-lead">{lead}</p>
        {view.offline && (
          <Callout tone="info" className="rx-wiz-note"><span>{S.setupOffline}</span><CalloutAction onClick={() => { host.setupRecheck?.().then(apply, () => undefined); }}>{S.setupCheck}</CalloutAction></Callout>
        )}
        {step !== 3 && <ol className="rx-cl">{rows.map((i) => <ToolRow key={i.id} host={host} item={i} active={i.id === next?.id || (!!i.session && !i.session.failed)} err={i.id === next?.id ? err : ''} onChange={apply} focusHero={focusHero} />)}</ol>}
        {step === 3 && (
          <ol className="rx-cl">
            {mainOpts.map(optRow)}
            <li className="rx-cl-more"><Disclosure label={S.setupMore} defaultOpen={more}><ol className="rx-cl rx-cl-sub">{moreOpts.map(optRow)}</ol></Disclosure></li>
          </ol>
        )}
      </div>
    </>
  );
  const footEl = (
    <div className="rx-setup-foot" ref={foot}>
      {/* @req FR:reactor/setup/wizard.gate.noskip */}
      {!gated && step > 1 && <Button appearance="subtle" onClick={() => go(step - 1)}>{S.setupBack}</Button>}
      <span className="rx-grow" />
      {(view.offline || manual) && <Button appearance="subtle" onClick={() => { host.setupRecheck?.().then(apply, () => undefined); }}>{S.setupCheck}</Button>}
      {!gated && step < 3 && todo.length > 0 && !running && <Button appearance="subtle" onClick={() => void skipStep()}>{S.setupSkipFor}</Button>}
      {hero && <Button appearance={hero.quiet ? 'secondary' : 'primary'} data-primary={hero.quiet ? undefined : true} icon={hero.icon ? <Open16Regular /> : undefined} onClick={hero.run}>{hero.label}</Button>}
    </div>
  );
  // Return runs the main button, unless the focus is on another control or in the terminal.
  const onKey = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (e.key === 'Enter' && hero && !hero.quiet && !el.closest('button, a, input, textarea, select, .rx-term')) { e.preventDefault(); hero.run(); }
  };
  // While a required tool is missing, the setup fills the window and the board stays hidden. @req FR:reactor/setup/wizard.gate
  if (gated) {
    return (
      <div className="rx-gate" role="dialog" aria-modal="true" data-rx-modal aria-label={S.setupTitle} aria-describedby="rx-setup-lead" data-gate="" onKeyDown={onKey}>
        <div className="rx-setup rx-setupall rx-gate-box">
          <ReactorMark className="rx-gate-mark" />
          <div className="rx-gate-body">{bodyEl}</div>
          <div className="rx-gate-foot">{footEl}</div>
        </div>
      </div>
    );
  }
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface aria-label={S.setupTitle} aria-describedby="rx-setup-lead" className="rx-setup rx-setupall" onKeyDown={onKey}>
        <DialogBody>
          <DialogContent>{bodyEl}</DialogContent>
          <DialogActions>{footEl}</DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/**
 * The Setup check card of Settings: each item with its state, Check again, and the dialog on the first item that needs action.
 * @req FR:reactor/setup/repair.card
 * @req FR:reactor/setup/repair.card.open
 * @req FR:reactor/setup/repair.card.summary
 * @req FR:reactor/setup/repair.card.gate
 * @req FR:reactor/setup/skip.quiet
 */
export function SetupCard({ host }: { host: QueueHost }) {
  const [view, setView] = useState<SetupView>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { host.setup?.().then(setView, () => undefined); }, [host]);
  if (!host.setup || !requiredMissing(view)) return null;
  const need = needAction(view);
  const skipped = view?.items.filter((i) => i.state === 'skipped') ?? [];
  const recheck = () => { setBusy(true); void host.setupRecheck?.().then(setView, () => undefined).finally(() => setBusy(false)); };
  return (
    <>
      <div className="rx-lab"><h3>{S.setupCardTitle}</h3></div>
      <section className="rx-card rx-setupcard" aria-label={S.setupCardTitle}>
        <div className="rx-srow">
          <span className="rx-grow" role="status">{!view ? S.setupChecking : need.length === 0 ? S.setupCardAll : need.length === 1 ? S.setupCardNeedOne : t('setupCardNeed', { n: need.length })}</span>
          <Button size="small" icon={<ArrowSync16Regular />} disabled={busy} onClick={recheck}>{S.setupCheck}</Button>
        </div>
        <ol className="rx-cl">{view?.items.map((i) => (
          // @req FR:reactor/setup/repair.fix
          <ChecklistRow key={i.id} data-id={i.id} mark={<StepIcon state={i.state === 'ready' ? 'done' : 'todo'} />} name={nameOf(i.id)} state={stateText(i.state)}
            trailing={i.state !== 'ready' && i.state !== 'skipped' ? <Button size="small" appearance="transparent" className="rx-rowlink" onClick={() => { void host.setupStep?.(i.id); openSetup(); }}>{S.setupCardFix}</Button> : undefined} />
        ))}</ol>
        {skipped.length > 0 && <p className="rx-note rx-srow">{t('setupCardSkipped', { names: skipped.map((i) => nameOf(i.id)).join(', ') })}</p>}
      </section>
    </>
  );
}
