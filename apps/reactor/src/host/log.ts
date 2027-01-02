/**
 * The app log: one JSON line per event in a small rotating file. Every write goes through `Log`, so a later logger replaces this one with no other change.
 */
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { reactorPath } from './userdir';

export interface Log {
  /** Writes one event. Never throws. */
  write(event: string, fields?: Record<string, unknown>): void;
  /** The file the log is written to. */
  readonly path: string;
  /** Shows the file in the system file manager. */
  reveal(): void;
  /** Opens the file in the system's default app. */
  open(): void;
}

/** The log file: `REACTOR_LOG_FILE`, else `logs/reactor.log` in the Reactor folder of the user. @req FR:reactor/queue-feed/fresh.log */
export function logFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_LOG_FILE || reactorPath('logs', 'reactor.log');
}

/** A value that could be a credential never reaches the file. */
const SECRET = /(gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|sk-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*|Bearer\s+\S+|Basic\s+\S{8,}|\/\/[^\s/@:]+:[^\s/@]+@)/g;
/** A mail address or the name of a user in a path never reaches the file. */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const USER_PATH = /((?:\/Users\/|\/home\/|[A-Za-z]:[\\/]+Users[\\/]+))[^\\/\s"']+/gi;
export const scrub = (text: string, home: string = homedir()): string => {
  let t = text;
  if (home.length > 3) t = t.split(home).join('~');
  return t.replace(SECRET, (m) => (m.startsWith('//') ? '//[hidden]@' : '[hidden]')).replace(EMAIL, '[email]').replace(USER_PATH, '$1~');
};
const KEY = /token|secret|password|authorization|credential|header/i;
const clean = (v: unknown, depth = 0): unknown => {
  if (typeof v === 'string') return scrub(v).slice(0, 500);
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return depth > 2 ? undefined : v.slice(0, 20).map((x) => clean(x, depth + 1));
  if (v && typeof v === 'object') return depth > 2 ? undefined : Object.fromEntries(Object.entries(v).filter(([k]) => !KEY.test(k)).map(([k, x]) => [k, clean(x, depth + 1)]));
  return v;
};

/** The system command that shows the file in the file manager (`reveal`) or opens it in its default app (`open`). */
export function fileCommand(how: 'reveal' | 'open', file: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === 'darwin') return ['open', how === 'reveal' ? ['-R', file] : [file]];
  if (platform === 'win32') return how === 'reveal' ? ['explorer.exe', [`/select,${file}`]] : ['cmd.exe', ['/c', 'start', '""', file]];
  return ['xdg-open', [how === 'reveal' ? dirname(file) : file]];
}
const run = (how: 'reveal' | 'open') => (f: string) => { const [c, a] = fileCommand(how, f); execFile(c, a, () => undefined); };

/** The older files of a log: `reactor.log.1` is the newest of them. */
const KEEP = 4;

/** Moves each file one place older and drops the oldest, so the log holds at most five files. */
export function rollFile(file: string, keep = KEEP): void {
  for (let n = keep; n >= 1; n--) { try { renameSync(n === 1 ? file : `${file}.${n - 1}`, `${file}.${n}`); } catch { /* that file does not exist */ } }
}

/**
 * @req FR:reactor/queue-feed/fresh.log
 * @req FR:reactor/queue-feed/fresh.log.private
 * @req FR:reactor/queue-feed/fresh.log.rotate
 * @req FR:reactor/queue-feed/fresh.log.swap
 */
// @req NFR:reactor/queue-feed/perf.log
export function createLog({ file = logFile(), now = () => new Date(), maxBytes = 2_000_000, reveal = run('reveal'), open = run('open') }: { file?: string; now?: () => Date; /** The size at which the file rolls over. */ maxBytes?: number; reveal?: (file: string) => void; open?: (file: string) => void } = {}): Log {
  const roll = () => rollFile(file);
  const write = (event: string, fields: Record<string, unknown> = {}): void => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      try { if (statSync(file).size >= maxBytes) roll(); } catch { /* no file yet */ }
      appendFileSync(file, `${JSON.stringify({ at: now().toISOString(), event, ...(clean(fields) as object) })}\n`, { mode: 0o600 });
    } catch { /* a log that cannot be written never stops a read */ }
  };
  return {
    write,
    path: file,
    reveal() { try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, '', { mode: 0o600 }); } catch { /* the opener says so */ } reveal(file); },
    open() { try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, '', { mode: 0o600 }); } catch { /* the opener says so */ } open(file); },
  };
}

/** A log that writes nothing, for a host without one. */
export const noLog: Log = { write: () => undefined, path: '', reveal: () => undefined, open: () => undefined };
