/**
 * The setup dialog: one row per item, one next action, and a terminal for each install and sign-in.
 * Reactor shows the command before a click and never sees a password, token, or code.
 * @req FR:reactor/setup/walk
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowSync16Regular, Button, Copy16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Link, Open16Regular } from './genesis';
import { StepIcon, TermView, type TermIo } from './CloudSetup';
import type { QueueHost, SetupId, SetupItem, SetupView } from './host';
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

function Row({ host, item, first, busy, onChange, onFocus }: { host: QueueHost; item: SetupItem; first: boolean; busy: boolean; onChange: (v: SetupView) => void; onFocus: boolean }) {
  const [details, setDetails] = useState(false);
  const [err, setErr] = useState('');
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { if (onFocus) ref.current?.scrollIntoView?.({ block: 'nearest' }); }, [onFocus]);
  const run = (f?: Promise<SetupView>) => { setErr(''); f?.then(onChange, (e: unknown) => setErr(e instanceof Error ? e.message : String(e))); };
  const id = item.id;
  const name = nameOf(id);
  const notReady = item.state !== 'ready';
  const skipped = item.state === 'skipped';
  const io = useMemo<TermIo>(() => ({
    subscribe: (fn) => host.onSetupOut?.(id, fn),
    input: (d) => void host.setupInput?.(id, d),
    resize: (c, r) => void host.setupResize?.(id, c, r),
  }), [host, id]);
  const sess = item.session;
  const held = item.state === 'blocked';
  const mark = item.state === 'ready' ? 'done' : sess && !sess.failed ? 'now' : sess?.failed ? 'fail' : 'todo';
  const install = item.install;
  const canInstall = item.actual === 'missing' && install && install.command !== '' && !install.channelMissing && !held && !sess;
  const canSignin = item.actual === 'needs-signin' && !held && !sess;
  const primary = first && !skipped;
  const line = firstLine(item);
  return (
    <li ref={ref} data-state={item.state} data-id={id} aria-current={first ? 'step' : undefined}>
      <StepIcon state={mark} n={undefined} />
      <div className="rx-stepb">
        <div className="rx-stepn"><span>{name}</span><span className="rx-m rx-sstate">{stateText(item.state)}</span></div>
        <p className="rx-stepd rx-m">{S[`setupWhy_${key(id)}` as 'setupWhy_git']}</p>
        {line && <p className="rx-stepd" data-fail={sess?.failed ? '' : undefined}>{line}</p>}
        {skipped && <p className="rx-stepd rx-m">{S[`setupSkip_${key(id)}` as 'setupSkip_git']}</p>}
        {canInstall && install && (
          <div className="rx-sinst">
            <p className="rx-stepd rx-m">{t('setupFrom', { source: install.source, name })}</p>
            <div className="rx-code"><pre>{install.command}</pre><CopyButton text={install.command} /></div>
          </div>
        )}
        {!sess && item.actual === 'missing' && install?.channelMissing && (
          <p className="rx-stepd rx-m">{install.channelMissing === 'winget' ? t('setupWingetNote', { name }) : ''}</p>
        )}
        {sess && sess.terminal === 'panel' && !sess.failed && <><TermView io={io} label={S.setupTerminal} onLeave={() => ref.current?.querySelector<HTMLElement>('button')?.focus()} /><p className="rx-setup-how rx-m">{sess.kind === 'install' ? S.setupHelperInstall : id === 'github-auth' ? S.setupHelperGh : S.setupHelperClaude}</p></>}
        {sess && sess.terminal === 'app' && !sess.failed && <p className="rx-setup-how">{S.setupAppOpened}</p>}
        {sess && sess.terminal === 'none' && !sess.failed && <><p className="rx-setup-how rx-m">{S.setupRunYourself}</p><div className="rx-code"><pre>{sess.command}</pre><CopyButton text={sess.command} /></div></>}
        {sess?.failed && <><Link as="button" className="rx-setup-more" aria-expanded={details} onClick={() => setDetails(!details)}>{S.setupDetails}</Link>{details && <div className="rx-code"><pre>{sess.command}</pre></div>}</>}
        {err && <p className="rx-setup-fail" role="alert">{err}</p>}
        {notReady && (
          <div className="rx-sact">
            {canInstall && <Button size="small" appearance={primary ? 'primary' : 'secondary'} data-primary={primary || undefined} disabled={busy} onClick={() => run(host.setupInstall?.(id))}>{S.setupInstall}</Button>}
            {canInstall && id === 'claude' && item.needs.length === 0 && <Button size="small" appearance="subtle" disabled={busy} onClick={() => run(host.setupInstall?.(id, 'npm'))}>{S.setupNpm}</Button>}
            {canSignin && <Button size="small" appearance={primary ? 'primary' : 'secondary'} data-primary={primary || undefined} disabled={busy} onClick={() => run(host.setupSignin?.(id))}>{S.setupSignIn}</Button>}
            {install?.page && item.actual === 'missing' && !sess && (install.channelMissing || install.channel === 'vendor' || !held) && <Button size="small" appearance="subtle" icon={<Open16Regular />} onClick={() => host.open(install.page!, { external: true })}>{install.channelMissing === 'brew' ? S.setupBrewPage : t('setupVendorPage', { name })}</Button>}
            {sess && !sess.failed && <Button size="small" onClick={() => run(host.setupStop?.(id)?.then(() => host.setup!()))}>{S.setupCancel}</Button>}
            {sess?.failed && <Button size="small" appearance="primary" onClick={() => run(sess.kind === 'install' ? host.setupInstall?.(id) : host.setupSignin?.(id))}>{S.setupTryAgain}</Button>}
            {!skipped && <Button size="small" appearance="subtle" onClick={() => run(host.setupSkip?.(id, true))}>{S.setupSkip}</Button>}
            {skipped && <Button size="small" appearance="subtle" onClick={() => run(host.setupSkip?.(id, false))}>{S.setupSetUp}</Button>}
          </div>
        )}
        {notReady && !skipped && !sess && <p className="rx-stepd rx-m rx-sconseq">{S[`setupSkip_${key(id)}` as 'setupSkip_git']}</p>}
      </div>
    </li>
  );
}

/**
 * Opens on the first open until every item is ready or skipped, and again from Settings. The board stays behind it.
 * @req FR:reactor/setup/first.open
 * @req FR:reactor/setup/first.open.board
 * @req FR:reactor/setup/first.open.none
 * @req FR:reactor/setup/walk.dialog
 * @req FR:reactor/setup/walk.dialog.next
 * @req FR:reactor/setup/walk.dialog.done
 * @req FR:reactor/setup/walk.a11y
 * @req FR:reactor/setup/offline.back
 */
export function SetupDialog({ host }: { host: QueueHost }) {
  const on = useSyncExternalStore(open.subscribe, open.get);
  const [view, setView] = useState<SetupView>();
  const [live, setLive] = useState('');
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
  // The first open: read the check, and open the dialog when something needs action.
  useEffect(() => { if (!host.setup) return; host.setup().then((v) => { apply(v); if (!v.done) open.set(true); }, () => undefined); }, [host, apply]);
  // While a terminal runs or the network is gone, the dialog reads again every 2 seconds. @req FR:reactor/setup/signin.detect @req FR:reactor/setup/offline.back
  const busy = !!view?.items.some((i) => i.session && !i.session.failed);
  useEffect(() => {
    if (!on || (!busy && !view?.offline)) return undefined;
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, [on, busy, view?.offline, load]);
  useEffect(() => { if (on) load(); }, [on, load]);
  if (!on || !view) return null;
  const need = needAction(view);
  const firstId = need[0]?.id;
  const done = view.done;
  const close = () => { for (const i of view.items) if (i.session && !i.session.failed) void host.setupStop?.(i.id); open.set(false); };
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface aria-label={S.setupTitle} className="rx-setup rx-setupall">
        <DialogBody>
          <DialogTitle>{S.setupTitle}</DialogTitle>
          <DialogContent>
            <span className="rx-sr" role="status" aria-live="polite">{live}</span>
            <p className="rx-stepd rx-setup-count">{done ? S.setupReadyAll : t('setupCount', { n: view.ready, total: view.items.length })}</p>
            <ol className="rx-steps">
              {view.items.map((i) => <Row key={i.id} host={host} item={i} first={i.id === firstId} busy={false} onChange={apply} onFocus={view.step === i.id} />)}
            </ol>
          </DialogContent>
          <DialogActions>
            <div className="rx-setup-foot">
              <Button icon={<ArrowSync16Regular />} onClick={() => { host.setupRecheck?.().then(apply, () => undefined); }}>{S.setupCheck}</Button>
              <Button appearance={done ? 'primary' : 'secondary'} data-primary={done || undefined} onClick={close}>{done ? S.setupDone : S.setupClose}</Button>
            </div>
          </DialogActions>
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
 * @req FR:reactor/setup/skip.quiet
 */
export function SetupCard({ host }: { host: QueueHost }) {
  const [view, setView] = useState<SetupView>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { host.setup?.().then(setView, () => undefined); }, [host]);
  if (!host.setup) return null;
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
