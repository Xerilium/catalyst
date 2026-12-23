/**
 * The cloud setup dialog: for each repo, clone it, let the owner allow Claude Code in the folder in a terminal panel, and verify cloud.
 * Reactor shows the trust question of Claude Code and never answers it.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRight16Regular, ArrowSync16Regular, Button, CheckmarkCircle24Filled, ChevronRight16Regular, Copy16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DismissCircle24Filled, InfoLabel, Link, Window20Regular, useUncontrolledFocus } from './genesis';
import { repoFriendly } from './board';
import type { CloudSetupCause, CloudSetupState, QueueHost } from './host';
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

type Xterm = { open(el: HTMLElement): void; write(d: string): void; onData(fn: (d: string) => void): void; dispose(): void; cols: number; rows: number; focus(): void; resize?(cols: number, rows: number): void; attachCustomKeyEventHandler?(fn: (e: KeyboardEvent) => boolean): void };

/** The terminal is at least this many columns wide, and 232px high. @req FR:reactor/sweep-driver/cloud.setup.terminal.fit */
const MIN_COLS = 48;
const TERM_H = 232;
/** A token of the theme as a color the terminal can use. */
const tok = (name: string, fallback: string): string => (typeof document === 'undefined' ? fallback : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback);

/** The columns that fit `width` pixels of 13px code, never fewer than the floor. */
export const fitCols = (width: number, cell = 7.8): number => Math.max(MIN_COLS, Math.floor(width / cell));

/**
 * The terminal panel: xterm.js, fed by the output of the host terminal, and sending the keys of the owner.
 * The panel is outside the control of the focus trap of the dialog, so the trap does not take the focus back from the terminal.
 * It takes the focus when it opens, again after the dialog places its first focus, on a click, and when the focus falls to nothing. Ctrl+Shift+M leaves it for the footer.
 * @req FR:reactor/sweep-driver/cloud.setup.terminal
 * @req FR:reactor/sweep-driver/cloud.setup.terminal.focus
 * @req FR:reactor/sweep-driver/cloud.setup.terminal.fit
 */
export interface TermIo { /** Calls `fn` with the output of the terminal; answers the stop. */ subscribe(fn: (data: string) => void): (() => void) | undefined; input(data: string): void; resize(cols: number, rows: number): void }

export function TermView({ io, label, onLeave }: { io: TermIo; label: string; onLeave: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const term = useRef<Xterm | undefined>(undefined);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const free = useUncontrolledFocus();
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    let frame = 0;
    let watch: ResizeObserver | undefined;
    const early: string[] = [];
    off = io.subscribe((d) => { if (term.current) term.current.write(d); else early.push(d); });
    void (async () => {
      const [{ Terminal }] = await Promise.all([import('@xterm/xterm'), import('@xterm/xterm/css/xterm.css')]);
      if (gone || !el.current) return;
      const font = tok('--gen-type-code-family', 'monospace');
      const x = new Terminal({
        cols: MIN_COLS, rows: 12, convertEol: false, cursorBlink: true, fontSize: 13, fontFamily: font,
        theme: { background: tok('--gen-color-surface-2', 'black'), foreground: tok('--gen-color-text-primary', 'white'), cursor: tok('--gen-color-primary', 'white'), selectionBackground: tok('--gen-color-brand-150', 'gray') },
      }) as unknown as Xterm;
      term.current = x;
      x.open(el.current);
      // Fit the width, and tell the host the size.
      const fit = () => { const w = el.current?.clientWidth ?? 0; if (w > 0) x.resize?.(fitCols(w - 16), Math.floor((TERM_H - 16) / 17)); io.resize(x.cols, x.rows); };
      fit();
      if (typeof ResizeObserver !== 'undefined') { watch = new ResizeObserver(fit); watch.observe(el.current); }
      for (const d of early.splice(0)) x.write(d);
      x.onData((d) => io.input(d));
      x.attachCustomKeyEventHandler?.((e) => { if (e.type === 'keydown' && e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm') { leave.current(); return false; } return true; });
      x.focus();
      frame = requestAnimationFrame(() => { if (!gone) x.focus(); });
    })();
    // Focus that falls to nothing, such as when the dialog renders again, goes back to the terminal.
    const box = el.current;
    const lost = (e: FocusEvent) => { if (!e.relatedTarget) requestAnimationFrame(() => { if (!gone && (!document.activeElement || document.activeElement === document.body)) term.current?.focus(); }); };
    const key = (e: KeyboardEvent) => { if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); e.stopPropagation(); leave.current(); } };
    box?.addEventListener('focusout', lost);
    box?.addEventListener('keydown', key, true);
    return () => { gone = true; cancelAnimationFrame(frame); watch?.disconnect(); box?.removeEventListener('focusout', lost); box?.removeEventListener('keydown', key, true); off?.(); term.current?.dispose(); term.current = undefined; };
  }, [io]);
  return <div ref={el} {...free} className="rx-term" role="group" aria-label={label} onClick={() => term.current?.focus()} />;
}

/** The terminal of the cloud setup of one repo. */
function TerminalPanel({ host, repo, onLeave }: { host: QueueHost; repo: string; onLeave: () => void }) {
  const io = useMemo<TermIo>(() => ({
    subscribe: (fn) => host.onCloudSetup?.(repo, (e) => { if (e.type === 'out') fn(e.data); }),
    input: (d) => void host.cloudSetupInput?.(repo, d),
    resize: (c, r) => void host.cloudSetupResize?.(repo, c, r),
  }), [host, repo]);
  return <TermView io={io} label={S.sSetupTerminal} onLeave={onLeave} />;
}

const STEPS = ['copy', 'trust', 'check'] as const;
const stepName = { copy: 'sSetupCopy', trust: 'sSetupTrust', check: 'sSetupCheck' } as const;
const stepInfo = { copy: 'sSetupInfoCopy', trust: 'sSetupInfoTrust', check: 'sSetupCheckInfo' } as const;
const stepWords = { copy: ['sSetupCopyWait', 'sSetupCopyRun', 'sSetupCopyDone'], trust: ['sSetupTrustWait', 'sSetupTrustRun', 'sSetupTrustDone'], check: ['sSetupCheckWait', 'sSetupCheckRun', 'sSetupCheckDone'] } as const;
const CAUSE: Record<CloudSetupCause, 'sSetupCause_no_network' | 'sSetupCause_no_access' | 'sSetupCause_folder_exists' | 'sSetupCause_disk' | 'sSetupCause_declined' | 'sSetupCause_no_answer' | 'sSetupCause_no_claude' | 'sSetupCause_timeout' | 'sSetupCause_signed_out' | 'sSetupCause_no_pr' | 'sSetupCause_usage'> = {
  'no-network': 'sSetupCause_no_network', 'no-access': 'sSetupCause_no_access', 'folder-exists': 'sSetupCause_folder_exists', disk: 'sSetupCause_disk', declined: 'sSetupCause_declined', 'no-answer': 'sSetupCause_no_answer',
  'no-claude': 'sSetupCause_no_claude', timeout: 'sSetupCause_timeout', 'signed-out': 'sSetupCause_signed_out', 'no-pr': 'sSetupCause_no_pr', usage: 'sSetupCause_usage',
};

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

/**
 * The node of a step: its number while it waits, a turning arc while it runs, a check when done, and an x when it failed.
 * @req FR:reactor/sweep-driver/cloud.setup.icons
 */
export function StepIcon({ state, n }: { state: StepMark; n?: number }) {
  return (
    <span className="rx-vic" data-icon={state} aria-hidden>
      {state === 'done' ? <CheckmarkCircle24Filled /> : state === 'fail' ? <DismissCircle24Filled /> : state === 'now'
        ? <svg className="rx-arc" width="20" height="20" viewBox="0 0 20 20" focusable="false"><circle className="rx-arc-t" cx="10" cy="10" r="8" fill="none" strokeWidth="2" /><circle className="rx-arc-f" cx="10" cy="10" r="8" fill="none" strokeWidth="2" strokeLinecap="round" strokeDasharray="37.7 12.6" /></svg>
        : <span className="rx-num">{n ?? ''}</span>}
    </span>
  );
}

/** `0:42` from seconds. */
export const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** The seconds since `key` last changed, while `on`. */
function useElapsed(on: boolean, key: string): number {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    setSec(0);
    if (!on) return undefined;
    const t0 = Date.now();
    const id = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [on, key]);
  return sec;
}

/** A code block with its Copy button. */
function CodeBlock({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="rx-code">
      <pre>{text}</pre>
      <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => { void navigator.clipboard?.writeText(text); setDone(true); }}>{done ? S.sSetupCopied : S.sSetupCopyText}</Button>
    </div>
  );
}

/** The cause of a failure in words: the typed cause, else the host reason as is. */
const causeText = (st: CloudSetupState): string => (st.cause ? t(CAUSE[st.cause], { dir: st.dir ?? '' }) : st.reason ?? '');

/**
 * One dialog that sets up each repo in turn, as a vertical stepper with the words of each state, a cause on a failed step, and Retry.
 * @req FR:reactor/sweep-driver/cloud.setup
 * @req FR:reactor/sweep-driver/cloud.setup.icons
 * @req FR:reactor/sweep-driver/cloud.setup.failure
 * @req FR:reactor/sweep-driver/cloud.setup.footer
 * @req FR:reactor/sweep-driver/cloud.setup.fallback
 */
export function CloudSetupDialog({ host, onDone }: { host: QueueHost; /** Called when a repo is ready, so the rows read the new state. */ onDone?: (repo: string) => void }) {
  const repos = useSyncExternalStore(queue.subscribe, queue.get);
  const [at, setAt] = useState(0);
  const [state, setState] = useState<CloudSetupState>();
  const [reached, setReached] = useState<Step>('copy');
  const [details, setDetails] = useState(false);
  const retryBtn = useRef<HTMLButtonElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const repo = repos[at];
  useEffect(() => {
    if (!repo) return undefined;
    setState(undefined);
    setReached('copy');
    setDetails(false);
    const off = host.onCloudSetup?.(repo, (e) => { if (e.type === 'state' && e.state.repo.toLowerCase() === repo.toLowerCase()) setState(e.state); });
    void host.setupCloud?.(repo).then(setState, (e: unknown) => setState({ repo, step: 'fail', reason: e instanceof Error ? e.message : String(e) }));
    return () => off?.();
  }, [host, repo]);
  useEffect(() => { const st = state?.step; if (st === 'copy' || st === 'trust' || st === 'check') setReached(st); }, [state?.step]);
  useEffect(() => { if (repo && state?.step === 'done') onDone?.(repo); }, [repo, state?.step, onDone]);
  // A failure takes the focus to Retry. @req FR:reactor/sweep-driver/cloud.setup.failure
  useEffect(() => { if (state?.step === 'fail') requestAnimationFrame(() => retryBtn.current?.focus()); }, [state?.step]);
  const running = state?.step === 'copy' || state?.step === 'trust' || state?.step === 'check' || !state;
  const nowStep: Step | undefined = running ? (state && state.step !== 'done' && state.step !== 'fail' ? state.step : reached) : undefined;
  const secs = useElapsed(!!repo && !!nowStep, nowStep ?? '');
  if (!repo) return null;
  const close = () => { if (state && state.step !== 'done' && state.step !== 'fail') void host.stopCloudSetup?.(repo); setAt(0); setState(undefined); queue.close(); };
  const retry = () => { setState(undefined); setDetails(false); void host.setupCloud?.(repo).then(setState, () => undefined); };
  const next = () => { setState(undefined); setAt((n) => n + 1); };
  const last = at >= repos.length - 1;
  const name = repoFriendly(repo);
  const done = state?.step === 'done';
  const failed = state?.step === 'fail';
  const title = t(done ? 'sSetupTitleDone' : 'sSetupTitle', { name });
  const cause = state && failed ? causeText(state) : '';
  const raw = failed ? [repo, state?.dir, state?.reason].filter(Boolean).join('\n') : '';
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface aria-label={title} className="rx-setup">
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>
            {name !== repo && <p className="rx-setup-repo rx-m">{repo}</p>}
            <span className="rx-sr" role="status" aria-live="polite">{done ? t('sSetupDone', { name }) : nowStep ? t('sSetupStepNow', { n: STEPS.indexOf(nowStep) + 1, total: STEPS.length, name: S[stepName[nowStep]] }) : ''}</span>
            <ol className="rx-steps">
              {STEPS.map((step, i) => {
                const m = mark(state, reached, step);
                const [wait, run, ok] = stepWords[step];
                const words = m === 'done' ? t(ok, { dir: state?.dir ?? '' }) : m === 'now' ? S[run] : m === 'fail' ? '' : S[wait];
                return (
                  <li key={step} data-state={m} aria-current={m === 'now' || m === 'fail' ? 'step' : undefined}>
                    <StepIcon state={m} n={i + 1} />
                    <div className="rx-stepb">
                      <div className="rx-stepn"><InfoLabel info={S[stepInfo[step]]} label={t('capAbout', { name: S[stepName[step]] })}>{S[stepName[step]]}</InfoLabel>{m === 'now' && <span className="rx-m rx-stept" aria-hidden>{clock(secs)}</span>}</div>
                      {m === 'fail'
                        ? <div className="rx-stepd">
                            <p className="rx-setup-fail" role="alert">{cause}</p>
                            <Link as="button" className="rx-setup-more" aria-expanded={details} onClick={() => setDetails(!details)}><ChevronRight16Regular className="rx-chev" data-open={details || undefined} aria-hidden />{S.sSetupDetails}</Link>
                            {details && <CodeBlock text={raw} />}
                          </div>
                        : <p className="rx-stepd rx-m" title={m === 'done' && step === 'copy' ? state?.dir : undefined}>{words}</p>}
                      {step === 'trust' && m === 'now' && state?.step === 'trust' && state.terminal === 'app' && <p className="rx-setup-how"><Window20Regular aria-hidden /> {S.sSetupAppOpened}</p>}
                      {step === 'trust' && m === 'now' && state?.step === 'trust' && state.terminal === 'none' && <><p className="rx-setup-how rx-m">{S.sSetupRunCmd}</p><CodeBlock text={`cd ${state.dir ?? ''} && claude`} /></>}
                      {step === 'trust' && m === 'now' && state?.step === 'trust' && (state.terminal ?? 'panel') === 'panel' && <><TerminalPanel host={host} repo={repo} onLeave={() => foot.current?.querySelector<HTMLElement>('button')?.focus()} /><p className="rx-setup-how rx-m">{S.sSetupHelper}</p></>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </DialogContent>
          <DialogActions>
            <div ref={foot} className="rx-setup-foot">
              {repos.length > 1 && <span className="rx-m rx-setup-n">{t('sSetupRepoOf', { n: at + 1, total: repos.length })}</span>}
              {running && <Button onClick={close}>{S.sSetupCancel}</Button>}
              {failed && <><Button onClick={close}>{S.sSetupClose}</Button><Button ref={retryBtn} appearance="primary" icon={<ArrowSync16Regular />} onClick={retry}>{S.sSetupRetry}</Button></>}
              {done && <><Button appearance={last ? 'primary' : 'secondary'} onClick={close}>{S.sSetupClose}</Button>{!last && <Button appearance="primary" icon={<ArrowRight16Regular />} iconPosition="after" onClick={next}>{S.sSetupNext}</Button>}</>}
            </div>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
