/**
 * Logs each stall of the main loop over 200 ms: a timer that should fire every 50 ms fires late by the length of the stall.
 * @req NFR:reactor/sweep-driver/perf.stall
 */
export const STALL_MS = 200;

export function watchStalls(
  log: { write(event: string, fields: Record<string, unknown>): void },
  o: { now?: () => number; every?: (fn: () => void, ms: number) => () => void; step?: number; /** What ran in the window of the stall, for the log line. */ blame?: (windowMs: number) => unknown[] } = {},
): () => void {
  const now = o.now ?? Date.now;
  const step = o.step ?? 50;
  const every = o.every ?? ((fn, ms) => { const h = setInterval(fn, ms); h.unref?.(); return () => clearInterval(h); });
  let last = now();
  return every(() => {
    const t = now();
    const late = t - last - step;
    last = t;
    if (late > STALL_MS) { const top = o.blame?.(late + step) ?? []; log.write('host.stall', { ms: Math.round(late), ...(top.length ? { top } : {}) }); }
  }, step);
}
