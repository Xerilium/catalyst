/**
 * The one way Reactor writes and reads its own state files.
 * A write goes to a file beside the target, is flushed to the disk, and is renamed over the target, so a crash leaves the old file or the new one, never a part.
 * A file that cannot be read as JSON is copied to `.corrupt-<time>` and logged once, and the reader answers as if there were no file.
 * @req FR:reactor/queue-feed/fresh.userdir.atomic
 */
import { promises as fsp } from 'node:fs';
import { closeSync, copyFileSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

const pause = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/**
 * Renames over a file, and tries again up to 5 times when another program holds it, as an indexer or a virus scan can on Windows.
 * @req FR:reactor/queue-feed/fresh.userdir.atomic
 */
export function renameRetry(from: string, to: string, rename: (a: string, b: string) => void = renameSync, wait: (ms: number) => void = pause): void {
  for (let i = 0; ; i++) {
    try { rename(from, to); return; } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 5 || !(code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) throw e;
      wait(50 * (i + 1));
    }
  }
}

/** Writes text beside the file, flushes it to the disk, and renames it over the file. Throws when it cannot. */
/**
 * The write goes in a loop, because a full disk can take part of the text and answer the count it took; a short file is never renamed over the target, and a write with no progress is a full disk.
 * @req FR:reactor/queue-feed/fresh.userdir.atomic.full
 */
export function writeTextAtomic(file: string, text: string, o: { mode?: number; /** For tests: the write of the bytes. */ write?: (fd: number, buf: Buffer) => number } = {}): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const fd = openSync(tmp, 'w', o.mode ?? 0o600);
    try {
      const buf = Buffer.from(text);
      const put = o.write ?? ((f: number, b: Buffer) => writeSync(f, b));
      for (let at = 0; at < buf.length;) {
        const n = put(fd, buf.subarray(at));
        if (!(n > 0)) throw Object.assign(new Error('The disk is full. The write took no bytes.'), { code: 'ENOSPC' });
        at += n;
      }
      try { fsyncSync(fd); } catch { /* a disk that cannot flush still takes the rename */ } } finally { closeSync(fd); }
    renameRetry(tmp, file);
    if (failing) { failing = false; told({ ok: true }); }
  } catch (e) { rmSync(tmp, { force: true }); failing = true; told({ ok: false, code: (e as NodeJS.ErrnoException).code ?? 'UNKNOWN', file }); throw e; }
}

/** Who is told when a write fails and when one works again. @req FR:reactor/queue-feed/fresh.userdir.atomic.watch */
export type WriteEvent = { ok: true } | { ok: false; code: string; file: string };
const watchers = new Set<(e: WriteEvent) => void>();
let failing = false;
/** Calls `fn` with each failed write, and once with the first good write after a failure. */
export function watchWrites(fn: (e: WriteEvent) => void): () => void { watchers.add(fn); return () => { watchers.delete(fn); }; }
const told = (e: WriteEvent) => { for (const fn of watchers) { try { fn(e); } catch { /* a watcher never fails a write */ } } };

/** The cause of a failed write in plain words, for the notice. @req FR:reactor/sweep-driver/breaker.fatal.save */
export function saveFailure(code: string): string {
  if (code === 'ENOSPC') return 'The disk is full. Reactor cannot save its files.';
  if (code === 'EACCES' || code === 'EPERM') return 'Reactor cannot save its files. The folder is not writable.';
  if (code === 'EROFS') return 'Reactor cannot save its files. The disk is read-only.';
  if (code === 'EDQUOT') return 'Reactor cannot save its files. The disk quota is used up.';
  return 'Reactor cannot save its files. The disk did not take the write.';
}

/** Writes JSON atomically. */
export function writeJsonAtomic(file: string, data: unknown, o: { mode?: number; pretty?: boolean } = {}): void {
  writeTextAtomic(file, o.pretty ? `${JSON.stringify(data, null, 2)}\n` : JSON.stringify(data), o);
}

let sink: (event: string, fields: Record<string, unknown>) => void = () => undefined;
/** Sets where a corrupt file is logged. */
export function setStateLog(fn: (event: string, fields: Record<string, unknown>) => void): void { sink = fn; }
const reported = new Set<string>();

/**
 * Reads a state file as JSON. A missing file answers undefined. A file that is not JSON is kept as `.corrupt-<time>`, logged once, and answers undefined.
 * @req FR:reactor/queue-feed/fresh.userdir.atomic
 */
export function readJsonFile(file: string, now: () => number = Date.now): unknown {
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    if (!reported.has(`read:${file}`)) { reported.add(`read:${file}`); sink('state.unreadable', { file, error: (e as NodeJS.ErrnoException).code ?? String(e) }); }
    return undefined;
  }
  try { return JSON.parse(text); } catch {
    const kept = `${file}.corrupt-${now()}`;
    try { copyFileSync(file, kept); } catch { /* the log below still names the file */ }
    if (!reported.has(`bad:${file}`)) { reported.add(`bad:${file}`); sink('state.corrupt', { file, kept }); }
    return undefined;
  }
}

interface Lazy { text: string; mode?: number; next?: { text: string; mode?: number }; sync?: boolean }
const lazy = new Map<string, Lazy>();
let lazySeq = 0;
let lazyOn = true;
let LAZY_RETRY_MS = 1000;
let LAZY_RETRY_MAX_MS = 30_000;
/** Sets the first wait and the longest wait of a retry of a lazy write; a test sets small ones. */
export function setLazyRetry(firstMs: number, maxMs: number): void { LAZY_RETRY_MS = firstMs; LAZY_RETRY_MAX_MS = maxMs; }
/** Turns lazy writes off, so a test reads the file the moment a state changes. */
export function setLazyWrites(on: boolean): void { lazyOn = on; }

/**
 * Writes a file atomically without holding the main loop: the flush to the disk, which can take hundreds of milliseconds when the disk is busy, runs off the loop.
 * A write that comes while another of the same file runs becomes the next one, so only the last text of a burst is written, and a write never lands out of order.
 * A write that fails is told to the watchers like a sync one, the text is kept for a read, and the write is tried again with a growing wait until it works; a newer text replaces the kept one.
 * @req NFR:reactor/sweep-driver/perf.stall
 * @req FR:reactor/queue-feed/fresh.userdir.atomic.lazy.fail
 */
export function writeTextLazy(file: string, text: string, o: { mode?: number } = {}): void {
  if (!lazyOn) { writeTextAtomic(file, text, o); return; }
  const have = lazy.get(file);
  if (have) { have.next = { text, ...(o.mode !== undefined ? { mode: o.mode } : {}) }; return; }
  const entry: Lazy = { text, ...(o.mode !== undefined ? { mode: o.mode } : {}) };
  lazy.set(file, entry);
  void (async () => {
    let cur: { text: string; mode?: number } | undefined = entry;
    let backoff = LAZY_RETRY_MS;
    while (cur && !entry.sync) {
      const tmp = `${file}.${process.pid}.${++lazySeq}.tmp`;
      try {
        await fsp.mkdir(dirname(file), { recursive: true });
        const h = await fsp.open(tmp, 'w', cur.mode ?? 0o600);
        try { await h.writeFile(cur.text); try { await h.sync(); } catch { /* a disk that cannot flush still takes the rename */ } } finally { await h.close(); }
        // A flush at quit wrote the file already, so this older text must not replace it.
        if (entry.sync) { await fsp.rm(tmp, { force: true }); break; }
        await fsp.rename(tmp, file);
        backoff = LAZY_RETRY_MS;
        if (failing) { failing = false; told({ ok: true }); }
      } catch (e) {
        await fsp.rm(tmp, { force: true }).catch(() => undefined);
        failing = true;
        told({ ok: false, code: (e as NodeJS.ErrnoException).code ?? 'UNKNOWN', file });
        // With no newer text, the same text is tried again after a wait.
        if (!entry.next) { await new Promise<void>((ok) => { const t = setTimeout(ok, backoff); t.unref?.(); }); backoff = Math.min(backoff * 2, LAZY_RETRY_MAX_MS); continue; }
      }
      cur = entry.next; entry.next = undefined;
      // The waiting text is the newest one, so a read of the file before the rename sees it.
      if (cur) entry.text = cur.text;
    }
    if (lazy.get(file) === entry) lazy.delete(file);
  })();
}

/** Writes JSON with `writeTextLazy`. */
export function writeJsonLazy(file: string, data: unknown, o: { mode?: number; pretty?: boolean } = {}): void {
  writeTextLazy(file, o.pretty ? `${JSON.stringify(data, null, 2)}\n` : JSON.stringify(data), o);
}

/** The text a lazy write of the file has not landed yet, or undefined. */
export function pendingText(file: string): string | undefined { const e = lazy.get(file); return e ? (e.next ?? e).text : undefined; }

/** Writes every waiting lazy write now, in order, for a quit: the process may end before the async writes do. */
/** Whether state files are written behind the caller. */
export const lazyWritesOn = (): boolean => lazyOn;
/** Work to finish before the lazy writes are flushed, such as a write that waits to be serialized. */
export const beforeFlush = new Set<() => void>();
export function flushLazy(): void {
  for (const fn of [...beforeFlush]) { try { fn(); } catch { /* the flush goes on */ } }
  for (const [file, e] of [...lazy]) {
    e.sync = true;
    const last = e.next ?? e;
    try { writeTextAtomic(file, last.text, last.mode !== undefined ? { mode: last.mode } : {}); } catch { /* the next change saves again */ }
    lazy.delete(file);
  }
}
