/**
 * The quit step of the shell: the driver stops and its runs end before the app goes, so no agent outlives it.
 */

/** The longest the app waits for its runs at quit. @req FR:reactor/sweep-driver/run.stop.quit */
export const QUIT_WAIT_MS = 8000;

/**
 * A `before-quit` listener. The first quit is held until the driver stopped (or the wait ran out) and the host closed; then it quits for real.
 * @req FR:reactor/sweep-driver/run.stop.quit
 */
export function quitGuard({ stop, close, quit, wait = QUIT_WAIT_MS, timer = (fn, ms) => { setTimeout(fn, ms); } }: {
  stop: () => Promise<void>;
  close: () => Promise<void>;
  /** Quits again; the guard then lets it through. */
  quit: () => void;
  wait?: number;
  timer?: (fn: () => void, ms: number) => void;
}): (e: { preventDefault(): void }) => void {
  let phase: 'open' | 'stopping' | 'done' = 'open';
  return (e) => {
    if (phase === 'done') return;
    e.preventDefault();
    if (phase === 'stopping') return;
    phase = 'stopping';
    const capped = Promise.race([stop().catch(() => undefined), new Promise<void>((ok) => timer(ok, wait))]);
    void capped.then(() => close().catch(() => undefined)).finally(() => { phase = 'done'; quit(); });
  };
}
