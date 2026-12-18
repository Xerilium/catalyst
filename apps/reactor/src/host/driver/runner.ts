/**
 * The runners: the only code that starts an agent process. A test replaces every one of them.
 */
import { execFileSync, spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { spawnTool } from '../proc';
import type { Work } from './executor';

/** What a runner needs to start one run. The prompt never leaves the process. */
export interface LaunchSpec { prompt: string; cwd: string; allow: string[]; deny: string[]; env: NodeJS.ProcessEnv; work: Work; /** The `--settings` JSON of the guard hook. @req FR:reactor/sweep-driver/switch.never.hook */ settings?: string; /** The most turns the agent takes; none for no limit. @req FR:reactor/sweep-driver/verify.same */ maxTurns?: number; /** The session to resume. @req FR:reactor/sweep-driver/context.resume */ resume?: string }
export interface RunResult { ok: boolean; cancelled?: boolean; error?: string; retryable?: boolean; /** The final answer of the agent, for the AI test only; never kept. @req FR:reactor/sweep-driver/verify.pass */ text?: string; /** The exit code of the agent process, when it exited. @req FR:reactor/sweep-driver/registry.record */ exitCode?: number; /** The final report of the agent. @req FR:reactor/sweep-driver/context.write */ report?: string; /** The session id from the output. @req FR:reactor/sweep-driver/context.resume */ sessionId?: string; /** True when the resume failed before the session started, so a new session may run. @req FR:reactor/sweep-driver/context.resume.fallback */ resumeFailed?: boolean }
export interface RunHandle {
  pid?: number;
  /** Settles when the run ends. It never rejects. */
  done: Promise<RunResult>;
  /** Stops the run: a polite stop first, then a forced stop. Safe to call twice. @req FR:reactor/sweep-driver/run.cancel */
  cancel(): void;
}
export interface Runner {
  name: string;
  /** True when the runner starts its run in a working folder of its own, so the host makes none. */
  ownFolder: boolean;
  canLaunch(w: Work): boolean;
  /** Rejects with a `LaunchError` when the run did not start. A failed run is a result, never a rejection. */
  launch(spec: LaunchSpec): Promise<RunHandle>;
}

/** The run did not start, so the next backend may try. @req FR:reactor/sweep-driver/run.backend.fallback */
export class LaunchError extends Error {}

type Spawn = (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;
type Timer = (fn: () => void, ms: number) => { unref?: () => void } | undefined;
type Kill = (pid: number, signal: NodeJS.Signals) => void;

/**
 * Stops a process tree: a polite stop now and a forced stop after the grace time, on every OS.
 * Returns a function that drops the forced stop, for a run that ended in time.
 * @req FR:reactor/sweep-driver/run.cancel
 */
export function killTree({ pid, platform = process.platform, kill = (p, s) => process.kill(p, s), taskkill = (args) => { nodeSpawn('taskkill', args, { stdio: 'ignore', windowsHide: true }).on('error', () => undefined); }, timer = (fn, ms) => setTimeout(fn, ms), graceMs = 5000, alive = () => true }: { pid: number; platform?: NodeJS.Platform; kill?: Kill; taskkill?: (args: string[]) => void; timer?: Timer; graceMs?: number; /** False once the process is gone. */ alive?: () => boolean }): () => void {
  let live = true;
  if (platform === 'win32') {
    taskkill(['/PID', String(pid), '/T']);
    timer(() => { if (live && alive()) taskkill(['/PID', String(pid), '/T', '/F']); }, graceMs)?.unref?.();
  } else {
    // The run leads its own group, so a negative pid reaches the whole tree.
    const send = (s: NodeJS.Signals) => { try { kill(-pid, s); } catch { try { kill(pid, s); } catch { /* gone already */ } } };
    send('SIGTERM');
    timer(() => { if (live && alive()) send('SIGKILL'); }, graceMs)?.unref?.();
  }
  return () => { live = false; };
}

/**
 * Stops each pid that still runs a `claude` command. A pid that another program took since is left alone.
 * @req FR:reactor/sweep-driver/run.stop.orphan
 */
export function reapOrphans(pids: number[], { commandOf = processCommand, kill = (pid: number) => { killTree({ pid }); } }: { commandOf?: (pid: number) => string | undefined; kill?: (pid: number) => void } = {}): void {
  for (const pid of pids) { const c = commandOf(pid); if (c && /\bclaude(\.exe|\.cmd)?\b/i.test(c)) kill(pid); }
}

/** The command line of a pid, or undefined when it does not run or cannot be read. */
export function processCommand(pid: number, platform: NodeJS.Platform = process.platform): string | undefined {
  try {
    const out = platform === 'win32'
      ? execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
      : execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 });
    return out.trim() && !/^INFO:/.test(out.trim()) ? out.trim() : undefined;
  } catch { return undefined; }
}

/**
 * `claude -p` with stream-json output. The prompt goes in on stdin, so it shows in no process list.
 * @req FR:reactor/sweep-driver/run.backend
 * @req FR:reactor/sweep-driver/switch.never.tools
 * @req FR:reactor/sweep-driver/switch.never.hook
 * @req NFR:reactor/sweep-driver/safe
 * @req FR:reactor/app/host.launch
 */
export function cliRunner({ spawn = spawnTool as Spawn, command = 'claude', platform = process.platform, timer, kill, taskkill, graceMs }: { spawn?: Spawn; command?: string; platform?: NodeJS.Platform; timer?: Timer; kill?: Kill; taskkill?: (args: string[]) => void; graceMs?: number } = {}): Runner {
  return {
    name: 'cli',
    ownFolder: false,
    canLaunch: () => true,
    launch: (spec) => new Promise<RunHandle>((ok, no) => {
      const args = ['-p', '--output-format', 'stream-json', '--verbose'];
      if (spec.allow.length) args.push('--allowedTools', spec.allow.join(','));
      if (spec.deny.length) args.push('--disallowedTools', spec.deny.join(','));
      if (spec.settings) args.push('--settings', spec.settings);
      if (spec.maxTurns) args.push('--max-turns', String(spec.maxTurns));
      if (spec.resume) args.push('--resume', spec.resume);
      let child: ChildProcess;
      try { child = spawn(command, args, { cwd: spec.cwd, env: spec.env, detached: platform !== 'win32', stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); } catch (e) { no(new LaunchError(e instanceof Error ? e.message : String(e))); return; }
      let started = false;
      let cancelled = false;
      let exited = false;
      let isError: boolean | undefined;
      let why = '';
      let answer = '';
      let session: string | undefined;
      let drop: (() => void) | undefined;
      let settle: (r: RunResult) => void = () => undefined;
      const done = new Promise<RunResult>((r) => { settle = r; });
      let buf = '';
      child.stdout?.on('data', (d: Buffer | string) => {
        buf += String(d);
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) { try { const j = JSON.parse(l) as { type?: string; is_error?: boolean; result?: unknown; session_id?: unknown }; if (typeof j.session_id === 'string' && /^[\w-]{8,}$/.test(j.session_id)) session = j.session_id; if (j.type === 'result') { isError = !!j.is_error; if (typeof j.result === 'string') { if (isError) why = j.result; else answer = j.result; } } } catch { /* not a JSON line */ } }
      });
      child.once('error', (e: NodeJS.ErrnoException) => {
        if (!started) { no(new LaunchError(e.code === 'ENOENT' ? 'Claude Code is not installed: the `claude` command was not found.' : `The run did not start: ${e.message}`)); return; }
        exited = true;
        settle({ ok: false, error: `The run failed: ${e.message}`, retryable: false });
      });
      child.once('spawn', () => {
        started = true;
        try { child.stdin?.on('error', () => undefined); child.stdin?.end(spec.prompt); } catch { /* the run reads its prompt or fails */ }
        ok({
          ...(child.pid !== undefined ? { pid: child.pid } : {}),
          done,
          cancel() {
            if (cancelled || exited || child.pid === undefined) return;
            cancelled = true;
            drop = killTree({ pid: child.pid, platform, alive: () => !exited, ...(kill ? { kill } : {}), ...(taskkill ? { taskkill } : {}), ...(timer ? { timer } : {}), ...(graceMs !== undefined ? { graceMs } : {}) });
          },
        });
      });
      child.once('close', (code: number | null) => {
        exited = true;
        drop?.();
        const exit = typeof code === 'number' ? { exitCode: code } : {};
        const sid = session ? { sessionId: session } : {};
        if (cancelled) settle({ ok: false, cancelled: true });
        else if (code === 0 && isError !== true) settle({ ok: true, ...exit, ...sid, ...(spec.maxTurns && answer ? { text: answer.slice(0, 200) } : {}), ...(!spec.maxTurns && answer.trim() ? { report: answer.trim() } : {}) });
        // A resume of a lost session ends with no session and no result. @req FR:reactor/sweep-driver/context.resume.fallback
        else if (spec.resume && !session && isError === undefined) settle({ ok: false, resumeFailed: true, error: 'The session could not resume.', retryable: true, ...exit });
        // The agent's own words say why a run failed, such as a missing sign-in. @req FR:reactor/sweep-driver/run.retry.reason
        else settle({ ok: false, error: isError ? (why.trim() ? `The agent reported an error: ${why.trim()}` : 'The agent reported an error.') : `The agent stopped with code ${code ?? 'none'}.`, retryable: isError !== true, ...exit });
      });
    }),
  };
}

/** The Agent SDK backend. Not built yet: it reports it cannot launch, so the next backend runs. @req FR:reactor/sweep-driver/run.backend.stub */
export function sdkRunner(): Runner {
  return { name: 'sdk', ownFolder: false, canLaunch: () => false, launch: () => Promise.reject(new LaunchError('The Agent SDK backend is not available.')) };
}
