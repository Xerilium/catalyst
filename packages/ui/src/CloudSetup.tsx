/**
 * The Set up cloud dialog: for each repo, copy the repo, let the owner trust the folder in a terminal panel, and check cloud.
 * Reactor shows the trust question of Claude Code and never answers it.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowSync16Regular, Button, CheckmarkCircle16Regular, Circle16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DismissCircle16Regular, InfoLabel, Spinner, useUncontrolledFocus } from './genesis';
import type { CloudSetupState, QueueHost } from './host';
import { S, t } from './strings';

/** The repos waiting for setup. Any row can open the dialog; one mount shows it. */
const queue = (() => {
  let repos: string[] = [];
  const subs = new Set<() => void>();
  const emit = () => { for (const fn of subs) fn(); };
  return {
    open(list: string[]) { const add = list.filter((r) => !repos.some((x) => x.toLowerCase() === r.toLowerCase())); if (add.length) { repos = [...repos, ...add]; emit(); } },
    close() { repos = []; emit(); },
    get: () => repos,
    subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; },
  };
})();

/** Opens the Set up cloud dialog for these repos. @req FR:reactor/sweep-driver/cloud.setup */
export const openCloudSetup = (repos: string[]): void => queue.open(repos);

type Xterm = { open(el: HTMLElement): void; write(d: string): void; onData(fn: (d: string) => void): void; dispose(): void; cols: number; rows: number; focus(): void };

/**
 * The terminal panel: xterm.js, fed by the output of the host terminal, and sending the keys of the owner.
 * The panel is outside the control of the focus trap of the dialog, so the trap does not take the focus back from the terminal.
 * It takes the focus when it opens, again after the dialog places its first focus, on a click, and when the focus falls to nothing.
 * @req FR:reactor/sweep-driver/cloud.setup.terminal
 * @req FR:reactor/sweep-driver/cloud.setup.terminal.focus
 */
function TerminalPanel({ host, repo }: { host: QueueHost; repo: string }) {
  const el = useRef<HTMLDivElement>(null);
  const term = useRef<Xterm | undefined>(undefined);
  const free = useUncontrolledFocus();
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    let frame = 0;
    const early: string[] = [];
    off = host.onCloudSetup?.(repo, (e) => { if (e.type === 'out') { if (term.current) term.current.write(e.data); else early.push(e.data); } });
    void (async () => {
      const [{ Terminal }] = await Promise.all([import('@xterm/xterm'), import('@xterm/xterm/css/xterm.css')]);
      if (gone || !el.current) return;
      const x = new Terminal({ cols: 100, rows: 24, convertEol: false, cursorBlink: true, fontSize: 13 }) as unknown as Xterm;
      term.current = x;
      x.open(el.current);
      for (const d of early.splice(0)) x.write(d);
      x.onData((d) => void host.cloudSetupInput?.(repo, d));
      void host.cloudSetupResize?.(repo, x.cols, x.rows);
      x.focus();
      frame = requestAnimationFrame(() => { if (!gone) x.focus(); });
    })();
    // Focus that falls to nothing, such as when the dialog renders again, goes back to the terminal.
    const box = el.current;
    const lost = (e: FocusEvent) => { if (!e.relatedTarget) requestAnimationFrame(() => { if (!gone && (!document.activeElement || document.activeElement === document.body)) term.current?.focus(); }); };
    box?.addEventListener('focusout', lost);
    return () => { gone = true; cancelAnimationFrame(frame); box?.removeEventListener('focusout', lost); off?.(); term.current?.dispose(); term.current = undefined; };
  }, [host, repo]);
  return <div ref={el} {...free} className="rx-term" role="group" aria-label={S.sSetupTerminal} onClick={() => term.current?.focus()} />;
}

const STEPS = ['copy', 'trust', 'check'] as const;
const stepText = { copy: 'sSetupCopy', trust: 'sSetupTrust', check: 'sSetupCheck' } as const;

type Step = (typeof STEPS)[number];
/** The state of one step: done, now, failed, or still to come. `reached` is the last step that started. */
export type StepMark = 'done' | 'now' | 'fail' | 'todo';
function mark(s: CloudSetupState | undefined, reached: Step, step: Step): StepMark {
  if (s?.step === 'done') return 'done';
  const at = !s || s.step === 'fail' ? reached : s.step;
  const i = STEPS.indexOf(step);
  const j = STEPS.indexOf(at);
  return i < j ? 'done' : i > j ? 'todo' : s?.step === 'fail' ? 'fail' : 'now';
}

/** The state of a step as its icon: a spinner while it runs, a check, an empty circle, or an x. @req FR:reactor/sweep-driver/cloud.setup.icons */
export function StepIcon({ state }: { state: StepMark }) {
  return (
    <span className="rx-vic" data-icon={state} aria-hidden>
      {state === 'done' ? <CheckmarkCircle16Regular /> : state === 'fail' ? <DismissCircle16Regular /> : state === 'now' ? <Spinner size="extra-tiny" className="rx-vspin" /> : <Circle16Regular />}
    </span>
  );
}

/**
 * One dialog that sets up each repo in turn, in three plain steps with progress and Try again.
 * @req FR:reactor/sweep-driver/cloud.setup
 * @req FR:reactor/sweep-driver/cloud.setup.fallback
 */
export function CloudSetupDialog({ host, onDone }: { host: QueueHost; /** Called when a repo is ready, so the rows read the new state. */ onDone?: (repo: string) => void }) {
  const repos = useSyncExternalStore(queue.subscribe, queue.get);
  const [at, setAt] = useState(0);
  const [state, setState] = useState<CloudSetupState>();
  const [reached, setReached] = useState<Step>('copy');
  const repo = repos[at];
  useEffect(() => {
    if (!repo) return undefined;
    setState(undefined);
    setReached('copy');
    const off = host.onCloudSetup?.(repo, (e) => { if (e.type === 'state' && e.state.repo.toLowerCase() === repo.toLowerCase()) setState(e.state); });
    void host.setupCloud?.(repo).then(setState, (e: unknown) => setState({ repo, step: 'fail', reason: e instanceof Error ? e.message : String(e) }));
    return () => off?.();
  }, [host, repo]);
  useEffect(() => { const st = state?.step; if (st === 'copy' || st === 'trust' || st === 'check') setReached(st); }, [state?.step]);
  useEffect(() => { if (repo && state?.step === 'done') onDone?.(repo); }, [repo, state?.step, onDone]);
  if (!repo) return null;
  const close = () => { if (state && state.step !== 'done' && state.step !== 'fail') void host.stopCloudSetup?.(repo); setAt(0); setState(undefined); queue.close(); };
  const retry = () => { setState(undefined); void host.setupCloud?.(repo).then(setState, () => undefined); };
  const next = () => { setState(undefined); setAt((n) => n + 1); };
  const last = at >= repos.length - 1;
  const trustText = state?.terminal === 'app' ? S.sSetupTrustApp : state?.terminal === 'none' ? t('sSetupTrustNone', { dir: state.dir ?? '' }) : S.sSetupTrustPanel;
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface aria-label={S.sSetupTitle} className="rx-setup">
        <DialogBody>
          <DialogTitle>{S.sSetupTitle}</DialogTitle>
          <DialogContent>
            <p className="rx-setup-repo">{repos.length > 1 ? t('sSetupRepoOf', { n: at + 1, total: repos.length, repo }) : repo}</p>
            <ol className="rx-steps">
              {STEPS.map((step) => {
                const m = mark(state, reached, step);
                return (
                  <li key={step} data-state={m}>
                    <StepIcon state={m} />
                    {step === 'check' ? <InfoLabel info={S.sSetupCheckInfo}>{S.sSetupCheck}</InfoLabel> : <span>{S[stepText[step]]}</span>}
                  </li>
                );
              })}
            </ol>
            {state?.step === 'trust' && <p className="rx-setup-how" role="status">{trustText}</p>}
            {state?.step === 'trust' && state.terminal === 'panel' && <TerminalPanel host={host} repo={repo} />}
            {state?.step === 'check' && <p className="rx-setup-how" role="status">{S.sSetupChecking}</p>}
            {state?.step === 'done' && <p className="rx-setup-how" role="status">{t('sSetupDone', { repo })}</p>}
            {state?.step === 'fail' && <p className="rx-setup-how rx-setup-fail" role="alert">{state.reason}</p>}
          </DialogContent>
          <DialogActions>
            {state?.step === 'fail' && <Button appearance="primary" icon={<ArrowSync16Regular />} onClick={retry}>{S.sSetupRetry}</Button>}
            {state?.step === 'done' && !last && <Button appearance="primary" onClick={next}>{S.sSetupNext}</Button>}
            <Button appearance={state?.step === 'done' && last ? 'primary' : 'secondary'} onClick={close}>{state?.step === 'done' || state?.step === 'fail' ? S.sSetupClose : S.sSetupCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
