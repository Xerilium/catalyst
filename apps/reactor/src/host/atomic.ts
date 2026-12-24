/**
 * The one way Reactor writes and reads its own state files.
 * A write goes to a file beside the target, is flushed to the disk, and is renamed over the target, so a crash leaves the old file or the new one, never a part.
 * A file that cannot be read as JSON is copied to `.corrupt-<time>` and logged once, and the reader answers as if there were no file.
 * @req FR:reactor/queue-feed/fresh.userdir.atomic
 */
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
export function writeTextAtomic(file: string, text: string, o: { mode?: number } = {}): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const fd = openSync(tmp, 'w', o.mode ?? 0o600);
    try { writeSync(fd, text); try { fsyncSync(fd); } catch { /* a disk that cannot flush still takes the rename */ } } finally { closeSync(fd); }
    renameRetry(tmp, file);
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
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
