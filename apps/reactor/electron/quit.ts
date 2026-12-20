/**
 * The quit step of the shell: the owner confirms when runs are active, then the driver stops and lets its runs go, so each local run keeps working and the next start adopts it.
 * Quit when done waits for the runs and the sweep in flight, with no new start, and never stops a run.
 */

/** The longest the app waits for its runs at quit. @req FR:reactor/sweep-driver/run.stop.quit */
export const QUIT_WAIT_MS = 8000;
/** How often a quit when done looks for the end of the runs. */
export const DONE_POLL_MS = 2000;

/** What the owner chose at quit. */
export type QuitChoice = 'quit' | 'when-done' | 'cancel';

/** The words of the check at quit. @req FR:reactor/sweep-driver/run.stop.quit.ask @req FR:reactor/sweep-driver/run.stop.quit.done */
export const quitAsk = (n: number) => ({
  message: `${n} ${n === 1 ? 'run is' : 'runs are'} active. ${n === 1 ? 'It keeps' : 'They keep'} working after you quit, and Reactor picks ${n === 1 ? 'it' : 'them'} up when it opens again.`,
  detail: 'Quit when done starts no new run, lets the running ones and the sweep finish, then quits. It never stops a run.',
  confirm: 'Quit',
  whenDone: 'Quit when done',
  cancel: 'Cancel',
});

/**
 * A `before-quit` listener. With active runs, the first quit asks the owner first; Cancel keeps the app open.
 * Then the quit is held until the driver stopped (or the wait ran out) and the host closed; then it quits for real.
 * Quit when done holds the quit with no new start until no run and no sweep is left; a second quit asks again.
 * @req FR:reactor/sweep-driver/run.stop.quit
 * @req FR:reactor/sweep-driver/run.stop.quit.ask
 * @req FR:reactor/sweep-driver/run.stop.quit.done
 */
export function quitGuard({ stop, close, quit, active = () => 0, ask = async () => 'quit', busy = active, drain = () => undefined, wait = QUIT_WAIT_MS, timer = (fn, ms) => { setTimeout(fn, ms); } }: {
  stop: () => Promise<void>;
  close: () => Promise<void>;
  /** Quits again; the guard then lets it through. */
  quit: () => void;
  /** The runs that a quit stops. */
  active?: () => number;
  /** Asks the owner: quit now, quit when done, or cancel. A plain true or false is quit or cancel. */
  ask?: (n: number) => Promise<QuitChoice | boolean>;
  /** The runs and sweeps left, for a quit when done. */
  busy?: () => number;
  /** Starts no new run while on. */
  drain?: (on: boolean) => void;
  wait?: number;
  timer?: (fn: () => void, ms: number) => void;
}): (e: { preventDefault(): void }) => void {
  let phase: 'open' | 'asking' | 'draining' | 'stopping' | 'done' = 'open';
  const end = () => {
    phase = 'stopping';
    const capped = Promise.race([stop().catch(() => undefined), new Promise<void>((ok) => timer(ok, wait))]);
    void capped.then(() => close().catch(() => undefined)).finally(() => { phase = 'done'; quit(); });
  };
  const choice = (c: QuitChoice | boolean): QuitChoice => (c === true ? 'quit' : c === false ? 'cancel' : c);
  // Looks for the end of the runs; a cancel in between stops the wait.
  let loop = 0;
  const watch = () => {
    const mine = ++loop;
    timer(() => {
      if (phase !== 'draining' || mine !== loop) return;
      if (busy() <= 0) { drain(false); end(); return; }
      watch();
    }, DONE_POLL_MS);
  };
  return (e) => {
    if (phase === 'done') return;
    e.preventDefault();
    if (phase === 'asking' || phase === 'stopping') return;
    const n = active();
    if (phase === 'open' && n <= 0) { end(); return; }
    const was = phase;
    phase = 'asking';
    void ask(Math.max(n, busy())).catch(() => 'cancel' as const).then((c) => {
      const pick = choice(c);
      if (pick === 'quit') { drain(false); end(); }
      else if (pick === 'when-done') { drain(true); phase = 'draining'; watch(); }
      else if (was === 'draining') { drain(false); phase = 'open'; }
      else phase = 'open';
    });
  };
}
