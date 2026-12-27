/**
 * Names what blocks the main loop. A stall is logged with the slowest sync operations of its window, a single sync section of 25 ms or more is logged as `host.block`, and the delay of the loop is logged every 30 s as `host.loop`.
 * The host runs inside the window process, so a stall freezes the PR pane and chat too. Only names, sizes, and times are logged, never content or a folder path.
 * @req NFR:reactor/sweep-driver/perf.stall.attribution
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { basename } from 'node:path';

export const BLOCK_MS = 25;
/** A JSON text under this size is too small to matter, and its timing is not taken. */
const JSON_BYTES = 256 * 1024;
const KEEP_MS = 5_000;
const MAX_BLOCK_LOGS_PER_MIN = 30;

export interface Op { op: string; ms: number; bytes?: number; at: number }
type Sink = { write(event: string, fields: Record<string, unknown>): void };

export interface BlockWatch {
  /** Runs a sync function and records it when it takes 25 ms or more. Answers what the function answers. */
  timed<T>(op: string, fn: () => T, bytes?: number): T;
  /** The slowest operations of the last `windowMs`, for a stall to name. */
  top(windowMs: number, n?: number): { op: string; ms: number; bytes?: number }[];
  /** Wraps the sync functions of the given module objects, and JSON.parse and JSON.stringify. Answers a function that puts them back. */
  patch(mods: Record<string, Record<string, unknown>>, json?: JSON): () => void;
  /** Logs the delay of the loop every 30 s. Answers a stop function. */
  loop(every?: (fn: () => void, ms: number) => () => void): () => void;
}

export function createBlockWatch(log: Sink, o: { now?: () => number; ms?: number } = {}): BlockWatch {
  const now = o.now ?? (() => performance.now());
  const limit = o.ms ?? BLOCK_MS;
  let ops: Op[] = [];
  let minute = { at: -Infinity, n: 0 };
  const record = (op: string, ms: number, bytes?: number) => {
    const at = now();
    ops.push({ op, ms, ...(bytes !== undefined ? { bytes } : {}), at });
    if (ops.length > 200) ops = ops.slice(-100);
    if (at - minute.at > 60_000) minute = { at, n: 0 };
    if (++minute.n <= MAX_BLOCK_LOGS_PER_MIN) log.write('host.block', { op, ms: Math.round(ms), ...(bytes !== undefined ? { bytes } : {}) });
  };
  const timed = <T>(op: string, fn: () => T, bytes?: number): T => {
    const t0 = now();
    try { return fn(); } finally { const ms = now() - t0; if (ms >= limit) record(op, ms, bytes); }
  };
  /** A file name with no folder: the state file or the log, never where it is. */
  const nameOf = (v: unknown): string => (typeof v === 'string' ? basename(v) : '');
  return {
    timed,
    top(windowMs, n = 3) {
      const from = now() - windowMs;
      return [...ops.filter((x) => x.at >= from)].sort((a, b) => b.ms - a.ms).slice(0, n).map(({ op, ms, bytes }) => ({ op, ms: Math.round(ms), ...(bytes !== undefined ? { bytes } : {}) }));
    },
    patch(mods, json = JSON) {
      const undo: (() => void)[] = [];
      for (const [mod, obj] of Object.entries(mods)) {
        for (const name of Object.keys(obj)) {
          const fn = obj[name];
          if (!/Sync$/.test(name) || typeof fn !== 'function') continue;
          const wrapped = function (this: unknown, ...args: unknown[]) {
            const t0 = now();
            try { return (fn as (...a: unknown[]) => unknown).apply(this, args); } finally { const ms = now() - t0; if (ms >= limit) record(`${mod}.${name}${nameOf(args[0]) ? ` ${nameOf(args[0])}` : ''}`, ms); }
          };
          try { obj[name] = wrapped; undo.push(() => { obj[name] = fn; }); } catch { /* a frozen module stays as it is */ }
        }
      }
      const parse = json.parse;
      const stringify = json.stringify;
      json.parse = ((text: string, ...rest: never[]) => { const big = typeof text === 'string' && text.length >= JSON_BYTES; return big ? timed('JSON.parse', () => parse.call(json, text, ...rest), text.length) : parse.call(json, text, ...rest); }) as typeof JSON.parse;
      json.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
        const t0 = now();
        const out = stringify.apply(json, args);
        const ms = now() - t0;
        if (ms >= limit && typeof out === 'string' && out.length >= JSON_BYTES) record('JSON.stringify', ms, out.length);
        return out;
      }) as typeof JSON.stringify;
      undo.push(() => { json.parse = parse; json.stringify = stringify; });
      return () => { for (const u of undo.reverse()) u(); };
    },
    loop(every = (fn, ms) => { const h = setInterval(fn, ms); h.unref?.(); return () => clearInterval(h); }) {
      const h = monitorEventLoopDelay({ resolution: 20 });
      h.enable();
      const stop = every(() => {
        const ms = (x: number) => Math.round(x / 1e6);
        log.write('host.loop', { p50: ms(h.percentile(50)), p99: ms(h.percentile(99)), max: ms(h.max) });
        h.reset();
      }, 30_000);
      return () => { stop(); h.disable(); };
    },
  };
}

let active: BlockWatch | undefined;
/** Sets the watch that `timedOp` uses; undefined turns it off. */
export function setActiveWatch(w: BlockWatch | undefined): void { active = w; }
/** Times a sync entry point of the host, such as the view or the pending work; with no watch it only runs the function. */
export const timedOp = <T>(op: string, fn: () => T): T => (active ? active.timed(op, fn) : fn());
