/**
 * Writes a state file only when it changed, and at most once for each window: the first write goes at once, the rest of the window become one write at its end.
 * @req FR:reactor/sweep-driver/nfr.writes
 */
import { writeAtomic } from '../actions';

export interface Saver { save(data: unknown): void; /** Writes the waiting change now. */ flush(): void; /** The writes made so far, for a test. */ writes(): number }

export function createSaver(file: string, o: { windowMs?: number; now?: () => number; write?: (f: string, d: unknown) => void } = {}): Saver {
  const windowMs = o.windowMs ?? 1000;
  const now = o.now ?? Date.now;
  const write = o.write ?? writeAtomic;
  let last = '';
  let at = -Infinity;
  let waiting: { text: string; data: unknown } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let n = 0;
  const put = (text: string, data: unknown) => { try { write(file, data); last = text; at = now(); n++; } catch { /* a state file that cannot be saved never stops a run */ } };
  const flush = () => { if (timer) { clearTimeout(timer); timer = undefined; } const w = waiting; waiting = undefined; if (w && w.text !== last) put(w.text, w.data); };
  return {
    save(data) {
      const text = JSON.stringify(data);
      if (text === last && !waiting) return;
      if (now() - at >= windowMs) { waiting = undefined; if (timer) { clearTimeout(timer); timer = undefined; } if (text !== last) put(text, data); return; }
      waiting = { text, data };
      if (!timer) { timer = setTimeout(flush, Math.max(1, windowMs - (now() - at))); timer.unref?.(); }
    },
    flush,
    writes: () => n,
  };
}
