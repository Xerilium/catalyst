/**
 * A run that outlives the host: its pid and start time are in the registry, its output is in a file, and a later host takes it over.
 * @req FR:reactor/sweep-driver/run.survive
 */
import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_REFUSALS, agentError, killTree, readFrom, refusedError, streamParser, type RunHandle, type RunResult } from './runner';
import type { Run } from './types';
import { SAME_MS, KEEP_DAYS } from '../limits';
import { PS_LOOKUP_MS } from '../limits';

/** The start time of a pid in ms since the epoch, or undefined when no such process runs. */
export function processStart(pid: number, platform: NodeJS.Platform = process.platform): number | undefined {
  try {
    const out = platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${Math.trunc(pid)} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`], { encoding: 'utf8', windowsHide: true, timeout: PS_LOOKUP_MS })
      : execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_LOOKUP_MS, env: { ...process.env, LC_ALL: 'C' } });
    const t = Date.parse(out.trim());
    return Number.isFinite(t) ? t : undefined;
  } catch { return undefined; }
}

/** True when the pid still runs the process that started at `start`; another process with a reused pid starts at another time. */
export const sameProcess = (startOf: (pid: number) => number | undefined, pid: number, start: number | undefined): boolean => {
  const at = startOf(pid);
  return at !== undefined && start !== undefined && Math.abs(at - start) <= SAME_MS;
};

export interface AdoptDeps {
  startOf?: (pid: number) => number | undefined;
  read?: (file: string, at: number) => Buffer;
  every?: (fn: () => void, ms: number) => () => void;
  kill?: (pid: number) => void;
  /** Starts `claude --resume` for a message to a run with no pipe. */
  resume?: (id: string, text: string, cwd: string | undefined) => boolean;
  /** Ends what the process left in its group. @req FR:reactor/sweep-driver/run.result.group */
  reap?: (pid: number) => void;
}

/** Sends a message to a session by resuming it, with no pipe. The prompt goes in on stdin, so it shows in no process list. */
export const resumeWith = (command = 'claude') => (id: string, text: string, cwd: string | undefined): boolean => {
  try {
    const c = nodeSpawn(command, ['-p', '--resume', id], { ...(cwd ? { cwd } : {}), detached: true, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    c.on('error', () => undefined);
    c.stdin?.on('error', () => undefined);
    c.stdin?.end(text);
    c.unref();
    return true;
  } catch { return false; }
};

/**
 * Takes over a run an earlier host started: undefined unless the pid runs the same process and the output file is known.
 * The handle ends when the process is gone, with the result in the file.
 */
export function adoptRun(run: Run, { startOf = (p) => processStart(p), read = readFrom, every = (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); }, kill = (pid) => { killTree({ pid }); }, resume = resumeWith(), reap = () => undefined }: AdoptDeps = {}): RunHandle | undefined {
  if (run.pid === undefined || !run.outFile) return undefined;
  const { pid, outFile } = run;
  const parser = streamParser();
  let at = 0;
  let cancelled = false;
  // Set when the run was stopped for its refused steps, as a run that Reactor started is. @req FR:reactor/sweep-driver/run.survive.refused
  let refusedStop = false;
  const poll = () => {
    const t = read(outFile, at);
    if (t.length) { at += t.length; parser.push(t, true); }
    if (parser.s.refused.length >= MAX_REFUSALS && !refusedStop && !cancelled && parser.s.isError === undefined) { refusedStop = true; kill(pid); }
  };
  let settle: (r: RunResult) => void = () => undefined;
  const done = new Promise<RunResult>((r) => { settle = r; });
  poll();
  // A run whose process ended while Reactor was closed, with its result in the output file, ends with that result and runs no second time. @req FR:reactor/sweep-driver/run.survive.finished
  const alive = sameProcess(startOf, pid, run.procStart);
  if (!alive && parser.s.isError === undefined) return undefined;
  const finish = () => {
    const s = parser.s;
    if (refusedStop) settle({ ok: false, error: refusedError(s)!, retryable: false, refused: s.refused });
    else if (cancelled) settle({ ok: false, cancelled: true });
    // No exit code is known for a process another host started: a result that is not an error means it ended well.
    else if (s.isError === false) settle({ ok: true, ...(s.refused.length ? { refused: s.refused } : {}), ...(s.session ? { sessionId: s.session } : {}), ...(s.answer.trim() ? { report: s.answer.trim() } : {}) });
    else settle({ ok: false, error: s.isError ? (s.why.trim() ? `The AI reported an error: ${s.why.trim()}` : agentError(s.listed || s.err)) : 'The run ended while Reactor was closed, with no result.', retryable: s.isError !== true });
  };
  let stop: () => void = () => undefined;
  if (alive) {
    stop = every(() => {
      poll();
      if (sameProcess(startOf, pid, run.procStart)) return;
      stop();
      poll();
      if (startOf(pid) === undefined) reap(pid);
      finish();
    }, 1000);
  } else finish();
  return {
    pid,
    done,
    cancel() { cancelled = true; kill(pid); },
    // The wait ends, so a stop of the driver returns. @req FR:reactor/sweep-driver/run.stop.quit
    release() { stop(); settle({ ok: false, cancelled: true, detached: true }); },
    // The pipe is gone: a message resumes the session. @req FR:reactor/sweep-driver/run.survive.send
    send: (text) => !cancelled && !!parser.s.session && resume(parser.s.session, text, run.cwd),
    open: () => !cancelled && !!parser.s.session,
  };
}

/** The most bytes an output file of a run that is not active keeps, and the tail it keeps past that. The result is read already. */
export const KEEP_BYTES = 8 * 1024 * 1024;
const TAIL_BYTES = 1024 * 1024;

/** Cuts a file to its last bytes. */
function keepTail(file: string, bytes: number): void {
  const fd = openSync(file, 'r');
  try {
    const size = statSync(file).size;
    const buf = Buffer.alloc(Math.min(bytes, size));
    readSync(fd, buf, 0, buf.length, size - buf.length);
    closeSync(fd);
    writeFileSync(file, buf);
  } catch (e) { try { closeSync(fd); } catch { /* closed */ } throw e; }
}
/**
 * Makes the folder of the output files, removes the files of runs that are not active and are older than a few days, and cuts a file of a run that is not active past 8 MB to its last 1 MB.
 * @req FR:reactor/sweep-driver/run.survive
 */
export function prepareRuns(dir: string, active: Set<string>, now = Date.now()): string {
  try {
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) {
      const id = f.replace(/\.jsonl$/, '');
      if (active.has(id)) continue;
      try {
        const st = statSync(join(dir, f));
        if (now - st.mtimeMs > KEEP_DAYS * 86_400_000) rmSync(join(dir, f), { force: true });
        else if (st.size > KEEP_BYTES) keepTail(join(dir, f), TAIL_BYTES);
      } catch { /* gone already */ }
    }
  } catch { /* a folder that cannot be made leaves runs that end with this process */ }
  return dir;
}
