/**
 * Where Reactor keeps the user's own state: `.xe/reactor` in the home folder, built with `node:path` so it holds on every OS.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { writeJsonAtomic } from './atomic';

/** The user-level Catalyst folder. @req FR:reactor/queue-feed/fresh.userdir */
export const userDir = (home: string = homedir()): string => join(home, '.xe');

/** The folder of all Reactor state. @req FR:reactor/queue-feed/fresh.userdir */
// @req FR:reactor/queue-feed/fresh.userdir.override
export const reactorDir = (home?: string): string => (home === undefined && process.env.REACTOR_DIR ? process.env.REACTOR_DIR : join(userDir(home), 'reactor'));

/** A file or folder under the Reactor folder. */
export const reactorPath = (...parts: string[]): string => join(reactorDir(), ...parts);

/** The schema number of the settings folder that this build reads and writes. Raise it with each migration. @req FR:reactor/release/keep.version */
export const SCHEMA = 1;

/**
 * Answers false, and writes nothing, when the settings folder is from a newer Reactor. Else it writes `version.json` where none can be read.
 * A file that is there and cannot be read is copied first, and `damaged` gets the path of the copy; with no copy it stays as it is.
 * @req FR:reactor/release/keep.version
 * @req FR:reactor/release/keep.version.damaged
 * @req FR:reactor/release/keep.newer
 * @req FR:reactor/release/$schema
 */
export function claimSchema({ dir = reactorDir(), app, now = () => new Date(), damaged }: { dir?: string; app: string; now?: () => Date; damaged?: (copy: string) => void }): boolean {
  const file = join(dir, 'version.json');
  let kept: unknown;
  try { kept = (JSON.parse(readFileSync(file, 'utf8')) as { schema?: unknown }).schema; } catch { /* none, or not readable */ }
  if (typeof kept === 'number') return kept <= SCHEMA;
  if (existsSync(file)) {
    const copy = `${file}.damaged-${now().toISOString().replace(/[:.]/g, '-')}`;
    try { copyFileSync(file, copy); } catch { return true; }
    damaged?.(copy);
  }
  try { writeJsonAtomic(file, { schema: SCHEMA, app, at: now().toISOString() }, { pretty: true }); } catch { /* the next start writes it */ }
  return true;
}

/** The user-level policy file, used when the search finds no project file. @req FR:reactor/queue-feed/fresh.config.user */
export const userPolicyFile = (home: string = homedir()): string => join(userDir(home), 'config', 'reactor.json');

/** Each file an earlier build kept in the old folder, with the env override that points elsewhere, and where it lives now. */
const MOVES: { from: string[]; env: string; to: (home: string) => string }[] = [
  { from: ['cache', 'queue.json'], env: 'REACTOR_CACHE_FILE', to: (h) => join(reactorDir(h), 'cache', 'queue.json') },
  { from: ['actions.json'], env: 'REACTOR_ACTIONS_FILE', to: (h) => join(reactorDir(h), 'actions.json') },
  { from: ['banners.json'], env: 'REACTOR_BANNERS_FILE', to: (h) => join(reactorDir(h), 'banners.json') },
  { from: ['dispatches.json'], env: 'REACTOR_DISPATCH_FILE', to: (h) => join(reactorDir(h), 'dispatches.json') },
  { from: ['reactor-state.json'], env: 'REACTOR_STATE_FILE', to: (h) => join(reactorDir(h), 'reactor-state.json') },
  { from: ['sessions.json'], env: 'REACTOR_SESSIONS_FILE', to: (h) => join(reactorDir(h), 'sessions.json') },
  { from: ['write-log.jsonl'], env: 'REACTOR_WRITE_LOG', to: (h) => join(reactorDir(h), 'write-log.jsonl') },
  { from: ['logs', 'reactor.log'], env: 'REACTOR_LOG_FILE', to: (h) => join(reactorDir(h), 'logs', 'reactor.log') },
];

/**
 * Moves each file of the old `.catalyst` folder to its new place: copy, then remove. It never overwrites, and a file with an env override stays.
 * @req FR:reactor/queue-feed/fresh.userdir.migrate
 */
export function migrateLegacy({ home = homedir(), env = process.env, log = () => undefined }: { home?: string; env?: NodeJS.ProcessEnv; log?: (event: string, fields: Record<string, unknown>) => void } = {}): string[] {
  const moved: string[] = [];
  for (const m of MOVES) {
    if (env[m.env]) continue;
    const from = join(home, '.catalyst', ...m.from);
    const to = m.to(home);
    if (!existsSync(from) || existsSync(to)) continue;
    try {
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(from, to);
      rmSync(from, { force: true });
      moved.push(to);
      log('migrate', { from, to });
    } catch (e) { log('migrate-failed', { from, to, error: e instanceof Error ? e.message : String(e) }); }
  }
  return moved;
}

/**
 * Copies an earlier policy file to the user-level file once: the first `.xe/config/reactor.json` from the app folder up, else the file of the old folder.
 * It never overwrites, and it never changes or removes the original.
 * @req FR:reactor/queue-feed/fresh.config.import
 */
export function importPolicy({ appDir, home = homedir(), env = process.env, log = () => undefined }: { appDir: string; home?: string; env?: NodeJS.ProcessEnv; log?: (event: string, fields: Record<string, unknown>) => void }): string | undefined {
  const to = userPolicyFile(home);
  if (env.REACTOR_QUEUE_CONFIG || existsSync(to)) return undefined;
  let from: string | undefined;
  for (let dir = resolve(appDir); !from; dir = dirname(dir)) {
    const f = join(dir, '.xe', 'config', 'reactor.json');
    if (existsSync(f)) from = f;
    if (dirname(dir) === dir) break;
  }
  const old = join(home, '.catalyst', 'reactor.json');
  from ??= existsSync(old) ? old : undefined;
  if (!from) return undefined;
  try { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); log('import-config', { from, to }); return to; } catch (e) { log('import-config-failed', { from, error: e instanceof Error ? e.message : String(e) }); return undefined; }
}
