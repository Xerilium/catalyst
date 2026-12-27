import { STALL_MS, SLEEP_GAP_MS } from './limits';
export { STALL_MS, SLEEP_GAP_MS };

export function watchStalls(
  log: { write(event: string, fields: Record<string, unknown>): void },
  o: { now?: () => number; every?: (fn: () => void, ms: number) => () => void; step?: number; /** What ran in the window of the stall, for the log line. */ blame?: (windowMs: number) => unknown[] } = {},
): () => void {
  // The loop clock does not follow the wall clock, so a change of the time of day shows no stall. @req NFR:reactor/sweep-driver/perf.stall
  const now = o.now ?? (() => performance.now());
  const step = o.step ?? 50;
  const every = o.every ?? ((fn, ms) => { const h = setInterval(fn, ms); h.unref?.(); return () => clearInterval(h); });
  let last = now();
  return every(() => {
    const t = now();
    const late = t - last - step;
    last = t;
    if (late > SLEEP_GAP_MS) { log.write('host.wake', { ms: Math.round(late) }); return; }
    if (late > STALL_MS) { const top = o.blame?.(late + step) ?? []; log.write('host.stall', { ms: Math.round(late), ...(top.length ? { top } : {}) }); }
  }, step);
}
