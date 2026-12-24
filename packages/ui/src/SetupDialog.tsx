/**
 * The setup dialog: one row per item, one next action, and a terminal for each install and sign-in.
 * Reactor shows the command before a click and never sees a password, token, or code.
 * @req FR:reactor/setup/walk
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowSync16Regular, Button, Copy16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dismiss16Regular, Link, Open16Regular, ProgressBar } from './genesis';
import { StepIcon, TermView, type TermIo } from './CloudSetup';
import type { QueueHost, SetupId, SetupItem, SetupOptionId, SetupView } from './host';
import { S, t } from './strings';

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
  if (i.state === 'blocked') return i.hold === 'offline' ? S.setupOffline : t('setupFinishFirst', { name: nameOf(i.hold as SetupId) });
  if (i.session?.failed) return i.session.failed.startsWith('Finish the installer') ? S.setupFailXcode : i.session.kind === 'signin' ? S.setupFailSignin : S.setupFailInstall;
  if (i.id === 'catalyst') return i.repos?.length ? t('setupCatalystRepos', { repos: i.repos.join(', ') }) : '';
  if (i.state === 'needs-signin' || i.actual === 'needs-signin') return i.expired ? S.setupExpired : t('setupNeedsSignin', { name });
  if (i.install?.channel === 'vendor' || i.install?.channelMissing) return t('setupMissingPage', { name });
  return t('setupMissing', { name, source: i.install?.source ?? '' });
}

/** The rows that are not ready or skipped. */
export const needAction = (v: SetupView | undefined): SetupItem[] => (v ? v.items.filter((i) => i.state !== 'ready' && i.state !== 'skipped') : []);

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => { void navigator.clipboard?.writeText(text); setDone(true); }}>{done ? S.setupCopied : S.setupCopyCmd}</Button>;
}

const STEP1: SetupId[] = ['git', 'node', 'gh', 'claude'];
const STEP2: SetupId[] = ['github-auth', 'claude-auth'];
const OPTIONS: SetupOptionId[] = ['collections', 'catalyst', 'autopilot', 'commands', 'cloud'];
/** The tools the app cannot run without. @req FR:reactor/setup/wizard.gate */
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
/** True when step 3 has a choice for every option. */
const reposComplete = (v: SetupView) => OPTIONS.every((o) => v.options?.[o]);

/** One tool or sign-in of step 1 or 2. */
function ToolRow({ host, item, next, onChange }: { host: QueueHost; item: SetupItem; next: boolean; onChange: (v: SetupView) => void }) {
  const [details, setDetails] = useState(false);
  const [err, setErr] = useState('');
  const ref = useRef<HTMLLIElement>(null);
  const run = (f?: Promise<SetupView>) => { setErr(''); f?.then(onChange, (e: unknown) => setErr(e instanceof Error ? e.message : String(e))); };
  const id = item.id;
  const io = useMemo<TermIo>(() => ({
    subscribe: (fn) => host.onSetupOut?.(id, fn),
    input: (d) => void host.setupInput?.(id, d),
    resize: (c, r) => void host.setupResize?.(id, c, r),
  }), [host, id]);
  const sess = item.session;
  const held = item.state === 'blocked';
  const ready = item.state === 'ready';
  const skipped = item.state === 'skipped';
  const mark = ready ? 'done' : sess && !sess.failed ? 'now' : sess?.failed ? 'fail' : 'todo';
  const install = item.install;
  const hasCmd = item.actual === 'missing' && !!install && install.command !== '' && !install.channelMissing;
  const canInstall = hasCmd && !held && !sess;
  const canSignin = item.actual === 'needs-signin' && !held && !sess;
  const line = ready ? firstLine(item) : sess?.failed || held || item.id !== 'catalyst' ? firstLine(item) : '';
  const name = nameOf(id);
  return (
    <li ref={ref} data-state={item.state} data-id={id}>
      <StepIcon state={mark} />
      <div className="rx-stepb">
        <div className="rx-stepn"><span>{name}</span><span className="rx-m rx-sstate">{skipped ? S.setupState_skipped : ready ? S.setupState_ready : stateText(item.state)}</span></div>
        {line && <p className="rx-stepd rx-m" data-fail={sess?.failed ? '' : undefined}>{line}</p>}
        {hasCmd && !sess && <div className="rx-code"><pre>{install!.command}</pre><CopyButton text={install!.command} /></div>}
        {hasCmd && !sess && <p className="rx-stepd rx-m rx-sconseq">{t('setupFrom', { source: install!.source, name })}</p>}
        {sess && sess.terminal === 'panel' && !sess.failed && <><TermView io={io} label={S.setupTerminal} onLeave={() => ref.current?.querySelector<HTMLElement>('button')?.focus()} /><p className="rx-setup-how rx-m">{sess.kind === 'install' ? S.setupHelperInstall : id === 'github-auth' ? S.setupHelperGh : S.setupHelperClaude}</p></>}
        {sess && sess.terminal === 'app' && !sess.failed && <p className="rx-setup-how">{S.setupAppOpened}</p>}
        {sess && sess.terminal === 'none' && !sess.failed && <><p className="rx-setup-how rx-m">{S.setupRunYourself}</p><div className="rx-code"><pre>{sess.command}</pre><CopyButton text={sess.command} /></div></>}
        {sess?.failed && <><Link as="button" className="rx-setup-more" aria-expanded={details} onClick={() => setDetails(!details)}>{S.setupDetails}</Link>{details && <div className="rx-code"><pre>{sess.command}</pre></div>}</>}
        {err && <p className="rx-setup-fail" role="alert">{err}</p>}
        {!ready && !skipped && (
          <div className="rx-sact">
            {canInstall && next && <Button size="small" appearance="primary" data-primary onClick={() => run(host.setupInstall?.(id))}>{S.setupInstall}</Button>}
            {canSignin && <Button size="small" appearance="primary" data-primary onClick={() => run(host.setupSignin?.(id))}>{S.setupSignIn}</Button>}
            {install?.page && item.actual === 'missing' && !sess && (install.channelMissing || install.channel === 'vendor') && <Button size="small" appearance="subtle" icon={<Open16Regular />} onClick={() => host.open(install.page!, { external: true })}>{install.channelMissing === 'brew' ? S.setupBrewPage : t('setupVendorPage', { name })}</Button>}
            {install?.channelMissing === 'winget' && <span className="rx-m rx-sconseq">{t('setupWingetNote', { name })}</span>}
            {sess && !sess.failed && <Button size="small" onClick={() => run(host.setupStop?.(id)?.then(() => host.setup!()))}>{S.setupCancel}</Button>}
            {sess?.failed && <Button size="small" appearance="primary" data-primary onClick={() => run(sess.kind === 'install' ? host.setupInstall?.(id) : host.setupSignin?.(id))}>{S.setupTryAgain}</Button>}
          </div>
        )}
      </div>
    </li>
  );
}

/** One optional repo step. @req FR:reactor/setup/wizard.repos */
function OptionRow({ id, choice, repos, onPick, onOpen }: { id: SetupOptionId; choice?: 'chosen' | 'skipped'; repos?: string[]; onPick: (c: 'chosen' | 'skipped') => void; onOpen?: () => void }) {
  return (
    <li data-id={id} data-state={choice ?? 'todo'}>
      <StepIcon state={choice === 'chosen' ? 'done' : 'todo'} />
      <div className="rx-stepb">
        <div className="rx-stepn"><span>{S[`setupOpt_${id}` as 'setupOpt_cloud']}</span><span className="rx-m rx-sstate">{choice === 'chosen' ? S.setupChosen : choice === 'skipped' ? S.setupSkippedWord : ''}</span></div>
        <p className="rx-stepd rx-m">{S[`setupOptWhy_${id}` as 'setupOptWhy_cloud']}</p>
        {id === 'catalyst' && !!repos?.length && <p className="rx-stepd rx-m">{t('setupCatalystRepos', { repos: repos.join(', ') })}</p>}
        <div className="rx-sact">
          {choice !== 'chosen' && <Button size="small" appearance="primary" data-primary onClick={() => onPick('chosen')}>{S.setupOptSet}</Button>}
          {choice === 'chosen' && onOpen && <Button size="small" icon={<Open16Regular />} onClick={onOpen}>{S.setupOpenSettings}</Button>}
          {choice !== 'skipped' && <Button size="small" appearance="subtle" onClick={() => onPick('skipped')}>{S.setupSkipStep}</Button>}
        </div>
      </div>
    </li>
  );
}

const STEPS = [1, 2, 3] as const;

/**
 * The setup wizard: three steps, one visible at a time. It opens on the first open until steps 1 and 2 are complete, and again from Settings.
 * The board stays behind it, and Close is always there.
 * @req FR:reactor/setup/first.open
 * @req FR:reactor/setup/first.open.board
 * @req FR:reactor/setup/first.open.none
 * @req FR:reactor/setup/walk.dialog
 * @req FR:reactor/setup/walk.dialog.done
 * @req FR:reactor/setup/walk.a11y
 * @req FR:reactor/setup/wizard.steps
 * @req FR:reactor/setup/wizard.steps.install
 * @req FR:reactor/setup/wizard.steps.progress
 * @req FR:reactor/setup/wizard.steps.signin
 * @req FR:reactor/setup/wizard.indicator
 * @req FR:reactor/setup/wizard.nav
 * @req FR:reactor/setup/wizard.start
 * @req FR:reactor/setup/offline.back
 */
export function SetupDialog({ host, onSettings }: { host: QueueHost; /** Opens the Settings page. */ onSettings?: () => void }) {
  const on = useSyncExternalStore(open.subscribe, open.get);
  const [view, setView] = useState<SetupView>();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [live, setLive] = useState('');
  const placed = useRef(false);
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
  // While a terminal runs or the network is gone, the dialog reads again every 2 seconds. @req FR:reactor/setup/signin.detect
  const busy = !!view?.items.some((i) => i.session && !i.session.failed);
  useEffect(() => {
    if (!on || (!busy && !view?.offline)) return undefined;
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, [on, busy, view?.offline, load]);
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
  if (!view || (!on && !gated)) return null;
  const item = (id: SetupId) => view.items.find((i) => i.id === id)!;
  const close = () => { for (const i of view.items) if (i.session && !i.session.failed) void host.setupStop?.(i.id); open.set(false); };
  const ids = step === 1 ? STEP1 : step === 2 ? STEP2 : [];
  const rows = ids.map(item);
  const todo = rows.filter((i) => !done(i));
  const firstMissing = rows.find((i) => i.actual === 'missing' && i.state !== 'ready' && i.state !== 'skipped' && !i.hold)?.id;
  const stepDone = step === 3 ? reposComplete(view) : todo.length === 0;
  const running = rows.find((i) => i.session && !i.session.failed);
  const skipStep = async () => {
    if (step === 3) { for (const o of OPTIONS) if (!view.options?.[o]) await host.setupOption?.(o, 'skipped'); close(); return; }
    let v = view;
    for (const i of todo) v = (await host.setupSkip?.(i.id, true)) ?? v;
    apply(v);
    setStep((step + 1) as 2 | 3);
  };
  const warn = todo.map((i) => S[`setupSkip_${key(i.id)}` as 'setupSkip_git']).join(' ');
  const pick = (o: SetupOptionId, c: 'chosen' | 'skipped') => { host.setupOption?.(o, c).then(apply, () => undefined); };
  const go = (n: number) => setStep(Math.max(1, Math.min(3, n)) as 1 | 2 | 3);
  const bodyEl = (
    <>
            <span className="rx-sr" role="status" aria-live="polite">{live}</span>
            <div className="rx-wiz-ind">
              <span className="rx-sr">{t('setupStepOf', { n: step, total: 3 })}</span>
              <ol className="rx-wiz-dots" aria-label={S.setupTitle}>
                {STEPS.map((n) => <li key={n} data-on={n === step || undefined} data-done={n < step || undefined} aria-current={n === step ? 'step' : undefined}><span className="rx-wiz-dot" aria-hidden />{S[`setupStep${n}` as 'setupStep1']}</li>)}
              </ol>
            </div>
            <h3 className="rx-wiz-h">{S[`setupHead${step}` as 'setupHead1']}</h3>
            <p className="rx-stepd rx-m rx-wiz-sub">{S[`setupSub${step}` as 'setupSub1']}</p>
            {step !== 3 && running && step === 1 && <ProgressBar className="rx-wiz-bar" aria-label={t('setupInstalling', { name: nameOf(running.id) })} />}
            {step !== 3 && <ol className="rx-steps">{rows.map((i) => <ToolRow key={i.id} host={host} item={i} next={i.id === firstMissing} onChange={apply} />)}</ol>}
            {step !== 3 && todo.length === 0 && <p className="rx-stepd rx-wiz-ok">{step === 1 ? S.setupAllInstalled : S.setupAllSignedIn}</p>}
            {step !== 3 && todo.length > 0 && <p className="rx-stepd rx-m rx-sconseq">{t('setupSkipWarn', { what: warn })}</p>}
            {step === 3 && <ol className="rx-steps">{OPTIONS.map((o) => <OptionRow key={o} id={o} choice={view.options?.[o]} repos={o === 'catalyst' ? item('catalyst').repos : undefined} onPick={(c) => pick(o, c)} onOpen={onSettings ? () => { close(); onSettings(); } : undefined} />)}</ol>}
            {step === 3 && reposComplete(view) && <p className="rx-stepd rx-wiz-ok">{view.done ? S.setupReadyAll : ''}</p>}
    </>
  );
  const footEl = (
            <div className="rx-setup-foot">
              {step !== 3 && <Button icon={<ArrowSync16Regular />} className="rx-wiz-chk" onClick={() => { host.setupRecheck?.().then(apply, () => undefined); }}>{S.setupCheck}</Button>}
              {!gated && step > 1 && <Button onClick={() => go(step - 1)}>{S.setupBack}</Button>}
              {!gated && !stepDone && <Button appearance="subtle" onClick={() => void skipStep()}>{S.setupSkipStep}</Button>}
              {!gated && step < 3 && <Button appearance={stepDone ? 'primary' : 'secondary'} data-primary={stepDone || undefined} onClick={() => go(step + 1)}>{S.setupNext}</Button>}
              {!gated && step === 3 && <Button appearance="primary" data-primary onClick={close}>{S.setupDone}</Button>}
            </div>
  );
  // While a required tool is missing, the setup fills the window and the board stays hidden. @req FR:reactor/setup/wizard.gate
  if (gated) {
    return (
      <div className="rx-gate" role="dialog" aria-modal="true" aria-label={S.setupTitle} data-gate="">
        <div className="rx-setup rx-setupall rx-gate-box">
          <h2 className="rx-gate-title">{S.setupTitle}</h2>
          <div className="rx-gate-body">{bodyEl}</div>
          <div className="rx-gate-foot">{footEl}</div>
        </div>
      </div>
    );
  }
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface aria-label={S.setupTitle} className="rx-setup rx-setupall">
        <DialogBody>
          <DialogTitle action={<Button appearance="subtle" aria-label={S.setupClose} icon={<Dismiss16Regular />} onClick={close} />}>{S.setupTitle}</DialogTitle>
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
        {view?.items.map((i) => (
          <div key={i.id} className="rx-srow" data-id={i.id}>
            <StepIcon state={i.state === 'ready' ? 'done' : 'todo'} />
            <span className="rx-grow">{nameOf(i.id)}</span>
            <span className="rx-m">{stateText(i.state)}</span>
            {i.state !== 'ready' && i.state !== 'skipped' && <Button size="small" appearance="subtle" onClick={() => { void host.setupStep?.(i.id); openSetup(); }}>{S.setupCardFix}</Button>}
          </div>
        ))}
        {skipped.length > 0 && <p className="rx-note rx-srow">{t('setupCardSkipped', { names: skipped.map((i) => nameOf(i.id)).join(', ') })}</p>}
      </section>
    </>
  );
}
