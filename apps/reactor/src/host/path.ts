/**
 * The PATH of an app started from the Dock, Finder, or a launcher: the owner's login shell PATH, else the usual tool folders.
 */
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { TOOL_PROBE_MS } from './limits';

/** The folders where `gh`, `claude`, `git`, and `npx` usually live outside the system folders. */
export const knownDirs = (home: string = homedir()): string[] => ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', join(home, '.local', 'bin'), join(home, '.claude', 'local'), join(home, '.npm-global', 'bin'), join(home, '.volta', 'bin'), join(home, '.bun', 'bin')];

/** `first`, then each folder of `rest` that it lacks. */
export const mergePath = (first: string[], rest: string[]): string[] => [...new Set([...first, ...rest].filter(Boolean))];

const MARK = '__REACTOR_PATH__';

/** Runs the login shell once and answers its PATH, or undefined. A shell that prints more than the PATH still works: the PATH sits between marks. */
export const shellPath = (shell: string, run: (file: string, args: string[]) => Promise<string> = (f, a) => new Promise((ok, no) => { execFile(f, a, { timeout: TOOL_PROBE_MS, env: { ...process.env, TERM: 'dumb' } }, (e, out) => (e ? no(e) : ok(String(out)))); })): Promise<string | undefined> =>
  run(shell, ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`]).then((out) => new RegExp(`${MARK}(.*?)${MARK}`, 's').exec(out)?.[1]?.trim() || undefined, () => undefined);

/**
 * Sets `env.PATH` from the login shell, else adds the usual tool folders. Answers where it came from. Windows keeps its PATH: a launcher there passes the user PATH.
 * @req FR:reactor/app/host.path
 * @req FR:reactor/app/host.path.log
 */
export async function fixPath({ env = process.env, platform = process.platform, home = homedir(), shell = env.SHELL || '/bin/zsh', read = shellPath, log = () => undefined }: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; home?: string; shell?: string; read?: (shell: string) => Promise<string | undefined>; log?: (event: string, fields: Record<string, unknown>) => void } = {}): Promise<'shell' | 'known' | 'kept'> {
  if (platform === 'win32') return 'kept';
  const now = (env.PATH ?? '').split(delimiter).filter(Boolean);
  const got = await read(shell);
  const source = got ? 'shell' : 'known';
  env.PATH = mergePath(got ? got.split(delimiter) : now, got ? now : knownDirs(home)).join(delimiter);
  // The source and the count only: a PATH can name private folders.
  log('path', { source, dirs: env.PATH.split(delimiter).length });
  return source;
}
