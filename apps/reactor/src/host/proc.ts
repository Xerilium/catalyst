/**
 * The launcher: the one way the host starts a tool. On Windows it finds the command with its extension and quotes each argument for `cmd.exe`, so a `.cmd` tool such as an npm-installed `claude` starts and no argument splits or runs as a command.
 */
import { execFile, spawn, type ChildProcess, type ExecFileOptions, type SpawnOptions } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { delimiter as hostDelimiter, extname, win32 } from 'node:path';

export interface Resolved { file: string; args: string[]; verbatim: boolean }
interface Where { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; isFile?: (p: string) => boolean }

const fileThere = (p: string): boolean => { try { return existsSync(p) && statSync(p).isFile(); } catch { return false; } };

// The signs `cmd.exe` reads, each escaped with `^`. Same rules as cross-spawn.
const META = /([()\][%!^"`<>&|;, *?])/g;
const escapeCommand = (s: string) => s.replace(META, '^$1');
function escapeArgument(arg: string, twice: boolean): string {
  let a = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  a = `"${a}"`.replace(META, '^$1');
  return twice ? a.replace(META, '^$1') : a;
}

/** The full path of a command on Windows, with its extension, or undefined. */
export function findWindows(cmd: string, { env = process.env, isFile = fileThere }: Where = {}): string | undefined {
  const exts = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const names = extname(cmd) ? [cmd] : exts.map((e) => cmd + e.toLowerCase());
  const dirs = /[\\/]/.test(cmd) ? [''] : (env.PATH || env.Path || '').split(';').filter(Boolean);
  for (const d of dirs) for (const n of names) { const p = d ? win32.join(d, n) : n; if (isFile(p)) return p; }
  return undefined;
}

/**
 * The file and arguments to start `cmd` with no shell. A `.cmd` or `.bat` runs through `cmd.exe /d /s /c` with each part quoted; text with a line break is refused there.
 * @req FR:reactor/app/host.launch
 */
export function resolveCommand(cmd: string, args: string[], where: Where = {}): Resolved {
  if ((where.platform ?? process.platform) !== 'win32') return { file: cmd, args, verbatim: false };
  const env = where.env ?? process.env;
  const full = findWindows(cmd, where);
  if (!full || !/\.(cmd|bat)$/i.test(full)) return { file: full ?? cmd, args, verbatim: false };
  if (args.some((a) => /[\r\n]/.test(a))) throw new Error(`An argument of ${cmd} has a line break, which cmd.exe cannot pass. Pass the text in a file.`);
  const shim = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(full);
  const line = [escapeCommand(full), ...args.map((a) => escapeArgument(a, shim))].join(' ');
  return { file: env.ComSpec || env.COMSPEC || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
}

/** `spawn` through the launcher. Same shape as `child_process.spawn`, so a runner takes it as its spawn. @req FR:reactor/app/host.launch */
export function spawnTool(cmd: string, args: string[], opts: SpawnOptions = {}): ChildProcess {
  const r = resolveCommand(cmd, args, { env: opts.env ?? process.env });
  return spawn(r.file, r.args, { ...opts, shell: false, ...(r.verbatim ? { windowsVerbatimArguments: true } : {}) });
}

/** `execFile` through the launcher: it answers the exit code and the output, and never throws. @req FR:reactor/app/host.launch */
export function execTool(cmd: string, args: string[], opts: ExecFileOptions = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((ok) => {
    let r: Resolved;
    try { r = resolveCommand(cmd, args, { env: opts.env ?? process.env }); } catch (e) { ok({ code: 1, out: '', err: e instanceof Error ? e.message : String(e) }); return; }
    execFile(r.file, r.args, { windowsHide: true, ...opts, shell: false, ...(r.verbatim ? { windowsVerbatimArguments: true } : {}) }, (e, out, err) => ok({ code: e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code || 1 : 1) : 0, out: String(out ?? ''), err: String(err ?? '') }));
  });
}

/** The PATH folders of this OS, split. */
export const pathDirs = (p: string | undefined, delimiter: string = hostDelimiter): string[] => (p ?? '').split(delimiter).filter(Boolean);
