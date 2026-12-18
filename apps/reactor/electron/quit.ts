/**
 * The quit step of the shell: the owner confirms when runs are active, then the driver stops and lets its runs go, so each local run keeps working and the next start adopts it.
 */

/** The longest the app waits for its runs at quit. @req FR:reactor/sweep-driver/run.stop.quit */
export const QUIT_WAIT_MS = 8000;

/** The words of the check at quit. @req FR:reactor/sweep-driver/run.stop.quit.ask */
export const quitAsk = (n: number) => ({
  message: `${n} ${n === 1 ? 'run is' : 'runs are'} active. ${n === 1 ? 'It keeps' : 'They keep'} working after you quit, and Reactor picks ${n === 1 ? 'it' : 'them'} up when it opens again.`,
  confirm: 'Quit',
  cancel: 'Cancel',
});

/**
 * A `before-quit` listener. With active runs, the first quit asks the owner first; Cancel keeps the app open.
 * Then the quit is held until the driver stopped (or the wait ran out) and the host closed; then it quits for real.
 * @req FR:reactor/sweep-driver/run.stop.quit
 * @req FR:reactor/sweep-driver/run.stop.quit.ask
 */
export function quitGuard({ stop, close, quit, active = () => 0, ask = async () => true, wait = QUIT_WAIT_MS, timer = (fn, ms) => { setTimeout(fn, ms); } }: {
  stop: () => Promise<void>;
  close: () => Promise<void>;
  /** Quits again; the guard then lets it through. */
  quit: () => void;
  /** The runs that a quit stops. */
  active?: () => number;
  /** Asks the owner to quit and stop the runs; true to quit. */
  ask?: (n: number) => Promise<boolean>;
  wait?: number;
  timer?: (fn: () => void, ms: number) => void;
}): (e: { preventDefault(): void }) => void {
  let phase: 'open' | 'asking' | 'stopping' | 'done' = 'open';
  const end = () => {
    phase = 'stopping';
    const capped = Promise.race([stop().catch(() => undefined), new Promise<void>((ok) => timer(ok, wait))]);
    void capped.then(() => close().catch(() => undefined)).finally(() => { phase = 'done'; quit(); });
  };
  return (e) => {
    if (phase === 'done') return;
    e.preventDefault();
    if (phase !== 'open') return;
    const n = active();
    if (n <= 0) { end(); return; }
    phase = 'asking';
    void ask(n).catch(() => false).then((yes) => { if (yes) end(); else phase = 'open'; });
  };
}
