/**
 * The launcher: the one way the host starts a tool. On Windows it finds the command with its extension and quotes each argument for `cmd.exe`, so a `.cmd` tool such as an npm-installed `claude` starts and no argument splits or runs as a command.
 */
import { execFile, spawn, type ChildProcess, type ExecFileOptions, type SpawnOptions } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { extname, win32 } from 'node:path';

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

type Ran = { code: number; out: string; err: string };

/**
 * A command the caller can stop: it leads its own process group, so an abort or a time limit ends each process it started.
 * @req FR:reactor/sweep-driver/run.cancel.tool
 */
function execGroup(r: Resolved, { signal, timeout, maxBuffer = 1024 * 1024, cwd, env }: ExecFileOptions): Promise<Ran> {
  return new Promise((ok) => {
    if (signal!.aborted) { ok({ code: 1, out: '', err: 'The command was stopped.' }); return; }
    const win = process.platform === 'win32';
    const child = spawn(r.file, r.args, { ...(cwd ? { cwd } : {}), ...(env ? { env } : {}), detached: !win, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], ...(r.verbatim ? { windowsVerbatimArguments: true } : {}) });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    let why = '';
    let force: NodeJS.Timeout | undefined;
    const send = (s: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      if (win) { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined); return; }
      try { process.kill(-child.pid, s); } catch { /* gone already */ }
    };
    const end = (reason: string) => {
      if (why) return;
      why = reason;
      send('SIGTERM');
      force = setTimeout(() => { send('SIGKILL'); child.stdout?.destroy(); child.stderr?.destroy(); }, 5000);
    };
    const keep = (to: Buffer[]) => (d: Buffer) => { size += d.length; if (size > maxBuffer) end('ERR_CHILD_PROCESS_STDIO_MAXBUFFER'); else to.push(d); };
    child.stdout?.on('data', keep(out));
    child.stderr?.on('data', keep(err));
    const abort = () => end('The command was stopped.');
    signal!.addEventListener('abort', abort, { once: true });
    const clock = timeout ? setTimeout(() => end('The command went past its time limit.'), timeout) : undefined;
    const done = (code: number, last: string) => {
      clearTimeout(clock);
      clearTimeout(force);
      signal!.removeEventListener('abort', abort);
      ok({ code, out: Buffer.concat(out).toString(), err: [Buffer.concat(err).toString(), last].filter(Boolean).join('\n') });
    };
    child.on('error', (e) => done(1, e.message));
    child.on('close', (code) => done(why ? 1 : code ?? 1, why));
  });
}

/** `execFile` through the launcher: it answers the exit code and the output, and never throws. @req FR:reactor/app/host.launch */
export function execTool(cmd: string, args: string[], opts: ExecFileOptions = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((ok) => {
    let r: Resolved;
    try { r = resolveCommand(cmd, args, { env: opts.env ?? process.env }); } catch (e) { ok({ code: 1, out: '', err: e instanceof Error ? e.message : String(e) }); return; }
    if (opts.signal) { void execGroup(r, opts).then(ok); return; }
    execFile(r.file, r.args, { windowsHide: true, ...opts, shell: false, ...(r.verbatim ? { windowsVerbatimArguments: true } : {}) }, (e, out, err) => ok({ code: e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code || 1 : 1) : 0, out: String(out ?? ''), err: String(err ?? '') }));
  });
}

