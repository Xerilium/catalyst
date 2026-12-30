/**
 * The setup flow: one screen for the first need that is not ready, a mark that is the state, and one main button in the footer.
 * Reactor shows the command before a click and never sees a password, token, or code.
 * @req FR:reactor/setup/walk
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowSync16Regular, Button, Copy16Regular, Dialog, DialogSurface, Dismiss16Regular, Input, Open16Regular, ProgressBar } from './genesis';
import { ChecklistRow } from './checklistRow';
import { Disclosure } from './disclosure';
import { MarkFrame } from './mark';
import { StatusIcon } from './statusIcon';
import { StepIcon, TermView, type TermIo } from './CloudSetup';
import type { QueueHost, SetupId, SetupItem, SetupView } from './host';
import { S, t } from './strings';
import { errorText } from './errorText';
import { useNotifyApi } from './notify';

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
/** The product name on a screen, with no sign-in word. @req FR:reactor/setup/wizard.words */
const titleOf = (id: SetupId): string => t(`setupTitle_${key(id)}` as 'setupTitle_git');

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

/** The needs of setup, in the order they come. Catalyst is left to Settings. @req FR:reactor/setup/wizard.need */
export const NEEDS: SetupId[] = ['git', 'node', 'gh', 'claude', 'github-auth', 'claude-auth'];
/** The tools the app cannot run without. @req FR:reactor/setup/wizard.gate */
// @req FR:reactor/setup/wizard.gate.optional
const REQUIRED: SetupId[] = ['git', 'node', 'gh'];
/** True while a required tool is not ready. */
export const requiredMissing = (v: SetupView | undefined): boolean => !!v && REQUIRED.some((id) => v.items.find((i) => i.id === id)?.state !== 'ready');
const done = (i: SetupItem | undefined) => !i || i.state === 'ready' || i.state === 'skipped';
/** The first need that is not ready or skipped. @req FR:reactor/setup/wizard.start */
export const firstNeed = (v: SetupView | undefined): SetupItem | undefined => (v ? NEEDS.map((id) => v.items.find((i) => i.id === id)).find((i) => i && !done(i)) : undefined);

/** The names a text holds: owners and repos, split at commas and spaces, once each. @req FR:reactor/setup/repos.screen */
export const repoNames = (text: string): string[] => [...new Set(text.split(/[\s,]+/).filter(Boolean))];
/** True when every need is met and the sign-in reads no repo. */
const reposAsked = (v: SetupView | undefined): boolean => !!v && !firstNeed(v) && v.repos?.found === 0;
const SKIP_KEY = 'rx-setup-repos-skipped';
const reposSkipped = (): boolean => { try { return localStorage.getItem(SKIP_KEY) === '1'; } catch { return false; } };

type Ring = 'check' | 'work' | 'ready' | 'off' | 'todo';
type Badge = 'ok' | 'err' | undefined;
interface Screen { state: string; name: string; line: string; ring: Ring; badge?: Badge; command?: string; source?: string; manual?: string; term?: 'fold' | 'open' | 'app'; details?: string; main?: { label: string; run: () => void; quiet?: boolean; icon?: boolean }; skip?: boolean }

/** The mark: the Reactor circle with the state ring, and a badge for ready or a problem. @req FR:reactor/setup/wizard.need.one */
function SetupMark({ ring, badge }: { ring: Ring; badge?: Badge }) {
  return (
    <div className="rx-sm" data-ring={ring} data-badge={badge} aria-hidden>
      <svg className="rx-sm-ring" viewBox="0 0 100 100" focusable="false"><circle className="rx-sm-base" cx="50" cy="50" r="49" /><circle className="rx-sm-arc" cx="50" cy="50" r="49" /></svg>
      <span className="rx-sm-face"><MarkFrame mono className="rx-sm-glyph" /></span>
      {badge && <span className="rx-sm-badge"><StatusIcon tone={badge === 'ok' ? 'success' : 'critical'} /></span>}
    </div>
  );
}

/** One screen of one need. The terminal stays folded until the owner opens it. */
function SetupScreen({ host, id, sc, heading, onFocusMain, children }: { host: QueueHost; id: SetupId; sc: Screen; heading: React.RefObject<HTMLHeadingElement | null>; onFocusMain: () => void; children?: React.ReactNode }) {
  const io = useMemo<TermIo>(() => ({
    subscribe: (fn) => host.onSetupOut?.(id, fn),
    input: (d) => void host.setupInput?.(id, d),
    resize: (c, r) => void host.setupResize?.(id, c, r),
  }), [host, id]);
  return (
    <div className="rx-sf" data-need={id} data-ring={sc.ring} key={id}>
      <SetupMark ring={sc.ring} badge={sc.badge} />
      <span className="rx-sf-state">{sc.state}</span>
      <h1 className="rx-sf-name" ref={heading} tabIndex={-1}>{sc.name}</h1>
      {sc.line && <p className="rx-sf-line" id="rx-setup-lead">{sc.line}</p>}
      <div className="rx-sf-extra">
        {children}
        {sc.command && (
          <div className="rx-code" data-testid="setup-command">
            <pre>{sc.command}</pre>
            {/* @req FR:reactor/setup/install.confirm.copy */}
            <CopyIcon text={sc.command} />
          </div>
        )}
        {sc.term && sc.term !== 'app' && <Disclosure label={S.setupShowTerm} defaultOpen={sc.term === 'open'}><TermView io={io} label={S.setupTerminal} onLeave={onFocusMain} /></Disclosure>}
        {sc.term === 'app' && <p className="rx-sf-note">{S.setupAppOpened}</p>}
        {sc.details && <Disclosure label={S.setupDetails}><div className="rx-code"><pre>{sc.details}</pre></div></Disclosure>}
      </div>
    </div>
  );
}

/**
 * The setup dialog. It opens on the first need that is not ready or skipped, moves on by itself, and shows Reactor is ready for 600 ms before it closes.
 * A missing required tool fills the window, with no way out; every other time it is a sheet over the board.
 * @req FR:reactor/setup/first.open
 * @req FR:reactor/setup/first.open.board
 * @req FR:reactor/setup/first.open.none
 * @req FR:reactor/setup/walk.dialog
 * @req FR:reactor/setup/walk.dialog.states
 * @req FR:reactor/setup/walk.a11y
 * @req FR:reactor/setup/wizard.need
 * @req FR:reactor/setup/wizard.need.auto
 * @req FR:reactor/setup/wizard.need.none
 * @req FR:reactor/setup/wizard.main
 * @req FR:reactor/setup/wizard.progress
 * @req FR:reactor/setup/wizard.skip
 * @req FR:reactor/setup/wizard.nav
 * @req FR:reactor/setup/wizard.nav.recheck
 * @req FR:reactor/setup/wizard.start
 * @req FR:reactor/setup/wizard.done
 * @req FR:reactor/setup/offline.back
 */
export function SetupDialog({ host }: { host: QueueHost; /** Opens the Settings page. */ onSettings?: () => void }) {
  const on = useSyncExternalStore(open.subscribe, open.get);
  const [view, setView] = useState<SetupView>();
  const [live, setLive] = useState('');
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  const [skips, setSkips] = useState<SetupId[]>([]);
  const [names, setNames] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const prev = useRef<Map<SetupId, string>>(new Map());
  const had = useRef(false);
  const apply = useCallback((v: SetupView) => {
    setView(v);
    // One announcement per state change. @req FR:reactor/setup/walk.a11y
    for (const i of v.items) {
      const was = prev.current.get(i.id);
      if (was !== undefined && was !== i.state) setLive(t('setupLive', { name: titleOf(i.id), state: stateText(i.state) }));
      prev.current.set(i.id, i.state);
    }
  }, []);
  const load = useCallback(() => { host.setup?.().then(apply, () => undefined); }, [host, apply]);
  // The first open: read the check, and open the dialog when a need is left.
  useEffect(() => { if (!host.setup) return; host.setup().then((v) => { apply(v); if (firstNeed(v) || (reposAsked(v) && !reposSkipped())) open.set(true); }, () => undefined); }, [host, apply]);
  // The check runs again by itself: every 2 seconds while a terminal runs or the network is gone, and when the window gets the focus. @req FR:reactor/setup/signin.detect
  const busy = !!view?.items.some((i) => i.session && !i.session.failed);
  useEffect(() => {
    if (!busy && !(on && view?.offline)) return undefined;
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, [on, busy, view?.offline, load]);
  useEffect(() => {
    if (!on) return undefined;
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [on, load]);
  useEffect(() => { if (!on) { had.current = false; setSkips([]); return; } load(); }, [on, load]);
  // A closed sheet with a live terminal keeps a way back, to finish it or to cancel it. @req FR:reactor/setup/signin.cancel
  const notify = useNotifyApi();
  const hidden = !on && !requiredMissing(view) ? view?.items.find((i) => i.session && !i.session.failed)?.id : undefined;
  useEffect(() => {
    if (!hidden) { notify?.clearKey('setup-hidden'); return; }
    notify?.push({ key: 'setup-hidden', kind: 'info', text: t('setupStillRuns', { name: titleOf(hidden) }), action: { label: S.setupShow, run: openSetup } });
  }, [hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  // A session that fails while the sheet is closed says so. @req FR:reactor/setup/signin.cancel
  const ran = useRef<SetupId>(undefined);
  useEffect(() => {
    if (on) { ran.current = undefined; notify?.clearKey('setup-failed'); return; }
    if (hidden) { ran.current = hidden; return; }
    const id = ran.current;
    if (id && view?.items.some((i) => i.id === id && i.session?.failed)) notify?.push({ key: 'setup-failed', kind: 'error', text: t('setupDidNotFinish', { name: titleOf(id) }), action: { label: S.setupShow, run: openSetup } });
    ran.current = undefined;
  }, [on, hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  const need = firstNeed(view);
  const reposNeed = !need && reposAsked(view) && !reposSkipped();
  const gated = requiredMissing(view);
  // The last need is met: the page says Reactor is ready for 600 ms, then closes. @req FR:reactor/setup/wizard.done
  const gate = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!view) return;
    if (need || reposNeed) {
      had.current = true;
      // Once the gate lifts, the sheet opens on the next need. @req FR:reactor/setup/wizard.gate
      if (gate.current && !gated) open.set(true);
      gate.current = gated;
      return;
    }
    gate.current = false;
    if (had.current && on) { had.current = false; setReady(true); timer.current = setTimeout(() => { setReady(false); open.set(false); }, 600); } else if (on) open.set(false);
  }, [need, reposNeed, view, on, gated]);
  // The focus moves to the name of each new screen, so a screen reader reads it.
  const shown = ready ? 'ready' : need?.id ?? (reposNeed ? 'repos' : '');
  useEffect(() => { heading.current?.focus(); }, [shown]);
  if (!view && on) return <SetupDialogShell gated={false} progress={0} total={NEEDS.length} live="" foot={null} onClose={() => open.set(false)}><div className="rx-sf" data-ring="check" data-need="checking"><SetupMark ring="check" /><span className="rx-sf-state">{S.setupState_checking}</span><h1 className="rx-sf-name" ref={heading} tabIndex={-1}>{S.setupWinTitle}</h1><p className="rx-sf-line" id="rx-setup-lead">{S.setupCheckLine}</p></div></SetupDialogShell>;
  if (!view) return null;
  const count = NEEDS.filter((id) => done(view.items.find((i) => i.id === id))).length;
  // Closing only hides the dialog; only Cancel ends a session. @req FR:reactor/setup/signin.cancel
  const close = () => open.set(false);
  if (ready) {
    const sc: Screen = { state: S.setupState_ready, name: S.setupReady, line: '', ring: 'ready', badge: 'ok' };
    return <SetupDialogShell gated={false} progress={NEEDS.length} total={NEEDS.length} live={live} foot={null} onClose={close}><SetupScreen host={host} id={'git'} sc={sc} heading={heading} onFocusMain={() => undefined} /></SetupDialogShell>;
  }
  if (!need && !reposNeed) return null;
  if (!need) {
    if (!on) return null;
    // @req FR:reactor/setup/repos.screen
    const list = repoNames(names);
    const sc: Screen = { state: S.setupState_repos, name: S.setupReposName, line: view.repos?.error ? `${S.setupReposLine} ${view.repos.error}` : S.setupReposLine, ring: 'todo' };
    const use = () => { if (!list.length) return; setErr(''); host.setupRepos?.(list).then(apply, (e: unknown) => setErr(errorText(e))); };
    const skipRepos = () => { try { localStorage.setItem(SKIP_KEY, '1'); } catch { /* the choice lasts for this run */ } had.current = false; open.set(false); };
    const foot = (
      <div className="rx-setup-foot">
        <span className="rx-grow" />
        <Button appearance="subtle" onClick={skipRepos}>{S.setupSkipFor}</Button>
        <Button appearance="primary" data-primary disabled={!list.length} onClick={use}>{list.length === 1 ? S.setupReposUseOne : t('setupReposUse', { n: list.length })}</Button>
      </div>
    );
    return (
      <SetupDialogShell gated={false} progress={NEEDS.length} total={NEEDS.length} live={live} foot={foot} onClose={() => open.set(false)} onKey={(e) => { if (e.key === 'Enter' && list.length && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); use(); } }}>
        <SetupScreen host={host} id="git" sc={sc} heading={heading} onFocusMain={() => undefined}>
          <Input aria-label={S.setupReposLabel} placeholder="owner/repo" value={names} onChange={(_, d) => setNames(d.value)} />
          <p className="rx-sf-note">{S.setupReposHint}</p>
          {err && <p className="rx-sf-note" role="alert">{err}</p>}
        </SetupScreen>
      </SetupDialogShell>
    );
  }
  if (!on && !gated) return null;
  const run = (f?: Promise<SetupView>) => { setErr(''); f?.then(apply, (e: unknown) => setErr(errorText(e))); };
  const recheck = () => { host.setupRecheck?.().then(apply, () => undefined); };
  const sc = screenOf(host, need, view, run, recheck, err);
  const optional = !REQUIRED.includes(need.id);
  const skip = () => { void host.setupSkip?.(need.id, true).then((v) => { setSkips((a) => [...a, need.id]); apply(v); }); };
  const back = () => { const id = skips[skips.length - 1]; if (!id) return; void host.setupSkip?.(id, false).then((v) => { setSkips((a) => a.slice(0, -1)); apply(v); }); };
  const focusMain = () => foot.current?.querySelector<HTMLElement>('[data-primary]')?.focus();
  const footEl = (
    <div className="rx-setup-foot" ref={foot}>
      {/* @req FR:reactor/setup/wizard.gate.noskip */}
      {!gated && skips.length > 0 && <Button appearance="subtle" onClick={back}>{S.setupBack}</Button>}
      <span className="rx-grow" />
      {!gated && optional && sc.skip !== false && <Button appearance="subtle" onClick={skip}>{S.setupSkipFor}</Button>}
      {sc.main && <Button appearance={sc.main.quiet ? 'secondary' : 'primary'} data-primary={sc.main.quiet ? undefined : true} icon={sc.main.icon ? <Open16Regular /> : undefined} onClick={sc.main.run}>{sc.main.label}</Button>}
    </div>
  );
  return (
    <SetupDialogShell gated={gated} running={busy} progress={count} total={NEEDS.length} live={live} foot={footEl} onClose={close}>
      <SetupScreen host={host} id={need.id} sc={sc} heading={heading} onFocusMain={focusMain} />
    </SetupDialogShell>
  );
}

/** The frame: the whole window while a required tool is missing, else a sheet over the board. @req FR:reactor/setup/wizard.gate */
function SetupDialogShell({ gated, running, progress, total, live, foot, onClose, onKey, children }: { gated: boolean; /** A terminal runs, so a click on the backdrop must not close the sheet. */ running?: boolean; progress: number; total: number; live: string; foot: React.ReactNode; onClose: () => void; onKey?: (e: React.KeyboardEvent) => void; children: React.ReactNode }) {
  const bar = <ProgressBar className="rx-sf-prog" thickness="medium" max={total} value={progress} aria-valuetext={t('setupOf', { n: progress, total })} aria-label={S.setupProgressLabel} />;
  const body = (
    <>
      <span className="rx-sr" role="status" aria-live="polite">{live}</span>
      {bar}
      {!gated && <Button appearance="subtle" size="small" className="rx-tbb rx-sf-close" aria-label={S.setupClose} title={S.setupClose} icon={<Dismiss16Regular />} onClick={onClose} />}
      <div className="rx-sf-body">{children}</div>
      {foot}
    </>
  );
  if (gated) {
    return <div className="rx-gate" role="dialog" aria-modal="true" data-rx-modal aria-label={S.setupTitle} aria-describedby="rx-setup-lead" data-gate="" onKeyDown={onKey}><div className="rx-sheet-win">{body}</div></div>;
  }
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !(running && d.type === 'backdropClick')) onClose(); }}>
      <DialogSurface aria-label={S.setupTitle} aria-describedby="rx-setup-lead" className="rx-sheet" onKeyDown={onKey}>{body}</DialogSurface>
    </Dialog>
  );
}

/** What one need shows in its state: the words, the mark, the command, and the main button. @req FR:reactor/setup/walk.dialog.states */
function screenOf(host: QueueHost, i: SetupItem, view: SetupView, run: (f?: Promise<SetupView>) => void, recheck: () => void, err: string): Screen {
  const id = i.id;
  const name = titleOf(id);
  const sess = i.session;
  const inst = i.install;
  const optional = !REQUIRED.includes(id);
  // @req FR:reactor/setup/skip.consequence
  const cost = optional ? ` ${S[`setupCost_${key(id)}` as 'setupCost_claude']}` : '';
  const check = { label: S.setupCheck, run: recheck };
  if (view.offline || i.hold === 'offline') return { state: S.setupState_blocked, name, line: S.setupOffline, ring: 'off', main: check };
  if (i.state === 'blocked') return { state: S.setupState_blocked, name, line: t('setupFinishFirst', { name: nameOf(i.hold as SetupId) }), ring: 'off', skip: false };
  if (sess && !sess.failed) {
    if (sess.terminal === 'none') return { state: S.setupState_missing, name, line: S.setupRunYourself, ring: 'todo', command: sess.command, main: check };
    const install = sess.kind === 'install';
    return { state: install ? S.setupRunInstall : S.setupRunSignin, name, line: install ? t('setupLineInstalling', { source: inst?.source ?? S.setupTheInstaller }) : S.setupLineSignin, ring: 'work', term: sess.terminal === 'app' ? 'app' : id === 'github-auth' ? 'open' : 'fold', skip: false, main: { label: S.setupCancel, quiet: true, run: () => run(host.setupStop?.(id)?.then(() => host.setup!())) } };
  }
  if (sess?.failed) {
    const xcode = sess.failed.startsWith('Finish the installer');
    return { state: S.setupFailed, name, line: xcode ? S.setupFailXcode : sess.kind === 'signin' ? S.setupFailSignin : S.setupFailInstall, ring: 'todo', badge: 'err', details: sess.command, main: xcode ? check : { label: S.setupTryAgain, run: () => run(sess.kind === 'install' ? host.setupInstall?.(id) : host.setupSignin?.(id)) } };
  }
  if (i.restart && host.setupRestart) return { state: S.setupRestartNeeded, name, line: S.setupRestartLine, ring: 'todo', main: { label: S.setupRestart, run: () => void host.setupRestart!() } };
  const failed = err ? { line: err } : undefined;
  if (i.actual === 'needs-signin') return { state: S.setupState_needs_signin, name, line: (i.expired ? S.setupExpiredLine : S[`setupSign_${key(id)}` as 'setupSign_github_auth']) + cost, ring: 'todo', ...failed, main: { label: id === 'github-auth' ? S.setupSignInGithub : S.setupSignInClaude, run: () => run(host.setupSignin?.(id)) } };
  if (i.actual === 'missing' && inst?.channelMissing === 'brew') return { state: S.setupNeedsBrew, name: S.setupBrewName, line: S.setupBrewLine, ring: 'todo', main: inst.page ? { label: t('setupOpenPage', { name: S.setupBrewName }), icon: true, run: () => host.open(inst.page!, { external: true }) } : undefined };
  if (i.actual === 'missing' && inst && (inst.channelMissing || inst.channel === 'vendor') && inst.page) return { state: S.setupState_missing, name, line: t('setupMissingPage', { name }) + cost, ring: 'todo', main: { label: t('setupOpenPage', { name }), icon: true, run: () => host.open(inst.page!, { external: true }) } };
  // @req FR:reactor/setup/install.confirm.one
  if (i.actual === 'missing' && inst && inst.command !== '') return { state: S.setupState_missing, name, line: t('setupLineMissing', { name, source: inst.source }) + cost, ring: 'todo', command: inst.command, ...failed, main: { label: t('setupInstallName', { name }), run: () => run(host.setupInstall?.(id)) } };
  return { state: stateText(i.state), name, line: firstLine(i), ring: 'todo', main: check };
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
