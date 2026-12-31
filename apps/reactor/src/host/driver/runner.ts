/**
 * The runners: the only code that starts an agent process. A test replaces every one of them.
 */
import { execFileSync, spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { randomUUID } from 'node:crypto';
import { spawnTool } from '../proc';
import type { Work } from './executor';
import { causeOf, errorLine, redact } from './errors';
import { RESULT_GRACE_MS } from '../limits';
import { PS_LOOKUP_MS } from '../limits';
export { RESULT_GRACE_MS };

/** What a runner needs to start one run. The prompt never leaves the process. */
export interface LaunchSpec { /** The PR is not of the owner: the agent loads the user settings only. @req FR:reactor/sweep-driver/switch.untrusted.settings */ untrusted?: boolean; /** The instructions of the owner from folders above their clone; never shown in a command line or a log. @req FR:reactor/sweep-driver/run.prompt.instructions.above */ instructions?: string; /** Skips the permission prompt; the deny list and the guard hook still refuse. Only for a run in its own folder. @req FR:reactor/sweep-driver/switch.worktree */ bypass?: boolean; /** The file that takes the output of the run, so the run keeps working when this process ends. @req FR:reactor/sweep-driver/run.survive */ outFile?: string; /** The model and the effort for `claude --model` and `--effort`; none for the Claude Code default. @req FR:reactor/sweep-driver/settings.card.model */ model?: string; effort?: string; /** Text appended to the system prompt of the run, such as the terse output block. @req FR:reactor/sweep-driver/run.terse */ appendSystem?: string; prompt: string; cwd: string; allow: string[]; deny: string[]; env: NodeJS.ProcessEnv; work: Work; /** The `--settings` JSON of the guard hook. @req FR:reactor/sweep-driver/switch.never.hook */ settings?: string; /** The most turns the agent takes; none for no limit. @req FR:reactor/sweep-driver/verify.same */ maxTurns?: number; /** The session to resume. @req FR:reactor/sweep-driver/context.resume */ resume?: string; /** Tells the session id once, as soon as the output names it. @req FR:reactor/sweep-driver/run.session.early */ onSession?: (id: string) => void }
export interface RunResult { ok: boolean; /** The steps the run was refused; the host does not try again, and the doctor looks at the cause. @req FR:reactor/sweep-driver/run.refused */ refused?: Refusal[]; cancelled?: boolean; /** The run was let go and keeps working. @req FR:reactor/sweep-driver/run.survive */ detached?: boolean; error?: string; retryable?: boolean; /** The final answer of the agent, for the AI test only; never kept. @req FR:reactor/sweep-driver/verify.pass */ text?: string; /** The exit code of the agent process, when it exited. @req FR:reactor/sweep-driver/registry.record */ exitCode?: number; /** The final report of the agent. @req FR:reactor/sweep-driver/context.write */ report?: string; /** The session id from the output. @req FR:reactor/sweep-driver/context.resume */ sessionId?: string; /** True when the resume failed before the session started, so a new session may run. @req FR:reactor/sweep-driver/context.resume.fallback */ resumeFailed?: boolean }
export interface RunHandle {
  pid?: number;
  /** Settles when the run ends. It never rejects. */
  done: Promise<RunResult>;
  /** Stops the run: a polite stop first, then a forced stop. Safe to call twice. @req FR:reactor/sweep-driver/run.cancel */
  cancel(): void;
  /** Sends one more message to the running agent. False when the run takes no more input. Absent when the backend cannot. @req FR:reactor/sweep-driver/live.send */
  send?(text: string): boolean;
  /** Stops the step that runs now; the run stays open for the next message. @req FR:reactor/chat/own.busy.send */
  interrupt?(): boolean;
  /** The Claude session of the run, once it says it. */
  session?(): string | undefined;
  /** True while `send` takes another message. @req FR:reactor/sweep-driver/live.savestop */
  open?(): boolean;
  /** The exact program and arguments of the run, redacted, with no prompt and no hook text. @req FR:reactor/sweep-driver/registry.record.with */
  ranWith?: string;
  /** The program and each argument, redacted, so a page can show and quote them. @req FR:reactor/sweep-driver/registry.record.with */
  ranArgs?: string[];
  /** Lets go of the run with no stop: it keeps working, and a later host adopts it. Absent when the run cannot outlive this process. @req FR:reactor/sweep-driver/run.survive */
  release?(): void;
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
      // The command line, not the image name: a `claude.cmd` run shows as cmd.exe or node.exe, and only its command line names claude.
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}').CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: PS_LOOKUP_MS })
      : execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_LOOKUP_MS });
    return out.trim() || undefined;
  } catch { return undefined; }
}

/** Ends the processes a run left in its group, when its own process is gone. Windows keeps no group. @req FR:reactor/sweep-driver/run.result.group */
export function reapGroup(pid: number, { platform = process.platform, kill = (p, s) => process.kill(p, s), graceMs = 5000 }: { platform?: NodeJS.Platform; kill?: Kill; graceMs?: number } = {}): void {
  if (platform === 'win32' || pid <= 1) return;
  try { kill(-pid, 'SIGTERM'); } catch { return; }
  setTimeout(() => { try { kill(-pid, 'SIGKILL'); } catch { /* gone */ } }, graceMs).unref?.();
}

/** How a run gets its input: `stream` takes more messages while it works; `text` takes the prompt once. @req FR:reactor/sweep-driver/live.input */
export type InputMode = 'stream' | 'text';

/** One stream-json user message line. @req FR:reactor/sweep-driver/live.input */
const userLine = (text: string, uuid: string): string => `${JSON.stringify({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '', uuid })}\n`;

/**
 * `claude -p` with stream-json output, on the owner's own Claude Code sign-in. The prompt goes in on stdin, so it shows in no process list.
 * With stream input the run stays open for more messages, and the input ends once each message has its answer.
 * @req FR:reactor/sweep-driver/run.backend
 * @req FR:reactor/sweep-driver/switch.never.tools
 * @req FR:reactor/sweep-driver/switch.never.hook
 * @req NFR:reactor/sweep-driver/safe
 * @req FR:reactor/app/host.launch
 * @req FR:reactor/sweep-driver/live.input
 * @req FR:reactor/sweep-driver/live.input.text
 * @req FR:reactor/sweep-driver/live.input.auth
 * @req FR:reactor/sweep-driver/live.end
 * @req FR:reactor/sweep-driver/registry.record.model
 */
export function cliRunner({ spawn = spawnTool as Spawn, command = 'claude', platform = process.platform, timer, kill, taskkill, graceMs, input = () => 'text', uuid = randomUUID, files = { open: (f: string) => openSync(f, 'a'), close: (fd: number) => closeSync(fd), read: readFrom }, every = (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); } }: { spawn?: Spawn; command?: string; platform?: NodeJS.Platform; timer?: Timer; kill?: Kill; taskkill?: (args: string[]) => void; graceMs?: number; input?: () => InputMode; uuid?: () => string; /** The output file of a run that outlives this process. */ files?: { open(file: string): number; close(fd: number): void; read(file: string, at: number): Buffer }; /** Repeats a function; answers how to stop it. */ every?: (fn: () => void, ms: number) => () => void } = {}): Runner {
  return {
    name: 'cli',
    ownFolder: false,
    canLaunch: () => true,
    launch: (spec) => new Promise<RunHandle>((ok, no) => {
      const stream = input() === 'stream';
      const args = stream ? ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['-p', '--output-format', 'stream-json', '--verbose'];
      const append = [spec.appendSystem, spec.instructions].filter(Boolean).join('\n\n');
      if (append) args.push('--append-system-prompt', append);
      // The text of the owner's files is in no record of the run.
      const shown = (a: string) => (spec.instructions ? a.replace(spec.instructions, () => '<instructions>') : a);
      if (spec.model) args.push('--model', spec.model);
      if (spec.effort) args.push('--effort', spec.effort);
      if (spec.allow.length) args.push('--allowedTools', spec.allow.join(','));
      if (spec.deny.length) args.push('--disallowedTools', spec.deny.join(','));
      // Project settings and `.mcp.json` of a PR can run commands with no tool call. @req FR:reactor/sweep-driver/switch.untrusted.settings
      if (spec.untrusted) args.push('--setting-sources', 'user', '--strict-mcp-config');
      if (spec.settings) args.push('--settings', spec.settings);
      if (spec.bypass) args.push('--permission-mode', 'bypassPermissions');
      // A mode in the owner's settings never widens a run on a PR of another. @req FR:reactor/sweep-driver/switch.untrusted.tools
      else if (spec.untrusted) args.push('--permission-mode', 'default');
      if (spec.maxTurns) args.push('--max-turns', String(spec.maxTurns));
      if (spec.resume) args.push('--resume', spec.resume);
      let child: ChildProcess;
      // The output goes to a file, never a pipe: a run whose pipe closes with this process would end with it. @req FR:reactor/sweep-driver/run.survive
      let fd: number | undefined;
      try { if (spec.outFile) fd = files.open(spec.outFile); } catch (e) { no(new LaunchError(`The output file of the run could not open: ${e instanceof Error ? e.message : String(e)}`)); return; }
      try { child = spawn(command, args, { cwd: spec.cwd, env: spec.env, detached: true, stdio: fd !== undefined ? ['pipe', fd, fd] : ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (e) { if (fd !== undefined) files.close(fd); no(new LaunchError(e instanceof Error ? e.message : String(e))); return; }
      if (fd !== undefined) { try { files.close(fd); } catch { /* the child has its own copy */ } }
      let started = false;
      let cancelled = false;
      let exited = false;
      // The error lines the agent listed in its result, and the end of what it wrote to stderr, for a result with no text. @req FR:reactor/sweep-driver/run.retry.reason
      const parser = streamParser((ids) => { if (stream) answered(ids); });
      const st = parser.s;
      // The session id goes out once, as soon as the output names it, so a running run can be opened in Claude Desktop. @req FR:reactor/sweep-driver/run.session.early
      let told: string | undefined;
      /** Set when the run was stopped for its refused steps. @req FR:reactor/sweep-driver/run.refused */
      let refusedStop = false;
      /** Set when the process stayed after its result and Reactor stopped it. @req FR:reactor/sweep-driver/run.result.exit */
      let resultStop = false;
      let resultTimer: { unref?: () => void } | undefined;
      const stopTree = () => {
        if (cancelled || exited || child.pid === undefined) return;
        cancelled = true;
        // The input ends before the signal, so a pending prompt cancels at once.
        endInput();
        drop = killTree({ pid: child.pid, platform, alive: () => !exited, ...(kill ? { kill } : {}), ...(taskkill ? { taskkill } : {}), ...(timer ? { timer } : {}), ...(graceMs !== undefined ? { graceMs } : {}) });
      };
      const sync = () => {
        if (st.session && st.session !== told) { told = st.session; try { spec.onSession?.(told); } catch { /* the callback never stops the run */ } }
        // One refused step is for the agent to work around; many of them end the run. @req FR:reactor/sweep-driver/run.refused
        if (st.refused.length >= MAX_REFUSALS && !refusedStop && !cancelled && !exited) { refusedStop = true; stopTree(); }
        // A process that stays after its result holds its slot: it is stopped after a short grace, and the result stands. @req FR:reactor/sweep-driver/run.result.exit
        // A background agent of the run still works, so this result is not the last one. @req FR:reactor/sweep-driver/run.result.tasks
        const over = () => st.isError !== undefined && !unanswered.size && !parser.s.tasks.size;
        if (over() && !resultTimer && !cancelled && !exited) {
          resultTimer = (timer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms)))(() => { resultTimer = undefined; if (!exited && !cancelled && over()) { resultStop = true; stopTree(); } }, RESULT_GRACE_MS) as { unref?: () => void } | undefined;
          resultTimer?.unref?.();
        }
      };
      let drop: (() => void) | undefined;
      let settle: (r: RunResult) => void = () => undefined;
      const done = new Promise<RunResult>((r) => { settle = r; });
      // The messages sent that have no answer yet, and whether the input is still open. @req FR:reactor/sweep-driver/live.end
      const unanswered = new Set<string>();
      let open = stream;
      const endInput = () => { if (!open) return; open = false; try { child.stdin?.end(); } catch { /* the run ends anyway */ } };
      const write = (text: string): boolean => {
        if (!open || cancelled || exited) return false;
        const id = uuid();
        try { child.stdin?.write(userLine(text, id)); } catch { return false; }
        unanswered.add(id);
        return true;
      };
      // A result names the messages it answered. An older Claude Code names only the last of them, or none, so its result answers all.
      const answered = (ids: unknown) => {
        if (Array.isArray(ids)) for (const id of ids) unanswered.delete(String(id)); else unanswered.clear();
        // @req FR:reactor/sweep-driver/run.result.tasks
        if (!unanswered.size && !parser.s.tasks.size) endInput();
      };
      // Only the last 4 KB of stderr stays, so a long run never grows it without end.
      child.stderr?.on('data', (d: Buffer | string) => { st.err = (st.err + String(d)).slice(-4096); });
      child.stdout?.on('data', (d: Buffer | string) => { parser.push(String(d)); sync(); });
      // The output file is read as it grows. @req FR:reactor/sweep-driver/run.survive
      let at = 0;
      const poll = () => { if (!spec.outFile) return; const t = files.read(spec.outFile, at); if (t.length) { at += t.length; parser.push(t, true); sync(); } };
      const stopPoll = spec.outFile ? every(poll, 300) : () => undefined;
      child.once('error', (e: NodeJS.ErrnoException) => {
        if (!started) { no(new LaunchError(e.code === 'ENOENT' ? 'Claude Code is not installed.' : `The run did not start: ${e.message}`)); return; }
        exited = true;
        settle({ ok: false, error: `The run failed: ${e.message}`, retryable: false });
      });
      child.once('spawn', () => {
        started = true;
        try { child.stdin?.on('error', () => undefined); if (!stream) child.stdin?.end(spec.prompt); } catch { /* the run reads its prompt or fails */ }
        if (stream) write(spec.prompt);
        ok({
          ...(child.pid !== undefined ? { pid: child.pid } : {}),
          ranWith: redact([command, ...args.map((a, i) => (args[i - 1] === '--settings' ? '<hook>' : shown(a)))].join(' ')) ?? command,
          // Each argument is redacted by itself, so a long list never cuts the start of the command.
          ranArgs: [command, ...args.map((a, i) => (args[i - 1] === '--settings' ? '<hook>' : redact(shown(a)) ?? shown(a)))],
          ...(spec.outFile ? { release() { if (exited || cancelled) return; stopPoll(); child.unref(); (child.stdin as unknown as { unref?: () => void } | null)?.unref?.(); settle({ ok: false, cancelled: true, detached: true }); } } : {}),
          done,
          ...(stream ? { send: write, open: () => open && !cancelled && !exited, interrupt: () => {
            if (!open || cancelled || exited) return false;
            try { child.stdin?.write(`${JSON.stringify({ type: 'control_request', request_id: uuid(), request: { subtype: 'interrupt' } })}\n`); } catch { return false; }
            return true;
          } } : {}),
          session: () => st.session,
          cancel() { stopTree(); },
        });
      });
      child.once('close', (code: number | null) => {
        exited = true;
        poll();
        stopPoll();
        drop?.();
        // Only a process this runner really started has a group to end; a scripted one has a made-up pid.
        if (child.pid !== undefined && spawn === (spawnTool as Spawn)) reapGroup(child.pid, { platform, ...(graceMs !== undefined ? { graceMs } : {}) });
        const exit = typeof code === 'number' ? { exitCode: code } : {};
        const sid = st.session ? { sessionId: st.session } : {};
        if (refusedStop) settle({ ok: false, error: refusedError(st)!, retryable: false, refused: st.refused, ...exit, ...sid });
        else if (cancelled && !resultStop) settle({ ok: false, cancelled: true });
        else if ((code === 0 || resultStop) && st.isError !== true) settle({ ok: true, ...exit, ...sid, ...(st.refused.length ? { refused: st.refused } : {}), ...(spec.maxTurns && st.answer ? { text: st.answer.slice(0, 200) } : {}), ...(!spec.maxTurns && st.answer.trim() ? { report: st.answer.trim() } : {}) });
        // A resume of a lost session ends with no session and no result, or with `No conversation found`. @req FR:reactor/sweep-driver/context.resume.fallback @req FR:reactor/sweep-driver/context.resume.lost
        else if (spec.resume && ((!st.session && st.isError === undefined) || LOST_SESSION.test(`${st.why}\n${st.listed}\n${st.err}`))) settle({ ok: false, resumeFailed: true, error: 'The session could not resume.', retryable: true, ...exit });
        // The agent's own words say why a run failed, such as a missing sign-in. @req FR:reactor/sweep-driver/run.retry.reason
        else settle({ ok: false, error: st.isError ? (st.why.trim() ? `The AI reported an error: ${st.why.trim()}` : agentError(st.listed || st.err)) : (st.err.trim() ? `The AI stopped with code ${code ?? 'none'}: ${errorLine(redact(st.err)) ?? ''}`.replace(/: $/, '.') : `The AI session stopped with code ${code ?? 'none'}. Try again.`), retryable: st.isError !== true, ...exit });
      });
    }),
  };
}

/**
 * Reads the stream-json lines of a run: the session id, the result, and the lines that are not JSON.
 * A launched run and an adopted run share it.
 * @req FR:reactor/sweep-driver/run.survive
 */
export function streamParser(onAnswered?: (ids: unknown) => void) {
  const s = { isError: undefined as boolean | undefined, why: '', listed: '', err: '', answer: '', session: undefined as string | undefined, denied: [] as string[], refused: [] as Refusal[], tasks: new Set<string>() };

  const uses = new Map<string, string>();
  const calls = new Map<string, Refusal>();
  const decoder = new StringDecoder('utf8');
  let buf = '';
  const feed = (l: string) => {
    try {
      const j = JSON.parse(l) as { type?: string; is_error?: boolean; result?: unknown; session_id?: unknown; user_message_uuids?: unknown; errors?: unknown; subtype?: unknown; task_id?: unknown; task_type?: unknown };
      // The background work of the run: a result is not the last one while it goes. A new turn follows its end. @req FR:reactor/sweep-driver/run.result.tasks
      if (j.type === 'system' && typeof j.task_id === 'string') {
        if (j.subtype === 'task_started' && (j.task_type === 'local_agent' || j.task_type === 'local_workflow')) s.tasks.add(j.task_id);
        else if (j.subtype === 'task_notification' && s.tasks.delete(j.task_id)) s.isError = undefined;
      }
      if (typeof j.session_id === 'string' && /^[\w-]{8,}$/.test(j.session_id)) s.session = j.session_id;
      refusals(j as Record<string, unknown>, uses, s.denied, s.refused, calls);
      if (j.type === 'result') { s.isError = !!j.is_error; if (Array.isArray(j.errors)) s.listed = j.errors.map(String).join('\n'); else if (typeof j.subtype === 'string' && j.subtype.startsWith('error')) s.listed = j.subtype.replace(/_/g, ' '); if (typeof j.result === 'string') { if (s.isError) s.why = j.result; else s.answer = j.result; } onAnswered?.(j.user_message_uuids); }
    } catch { /* not a JSON line */ }
  };
  return {
    s,
    /** Takes text from the output; `stray` keeps the lines that are not JSON, as the end of stderr. */
    push(chunk: string | Buffer, stray = false) {
      buf += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) { feed(l); if (stray && l.trim() && !l.trimStart().startsWith('{')) s.err = (s.err + l + '\n').slice(-4096); }
    },
  };
}

/** What a tool call did, in a few words: the command of a Bash call, or the tool and its file. */
/**
 * A tool call the permission system or the guard refused: the tool, its file or pattern, and the command of a Bash call. `guard` marks a step the deny list forbids.
 * @req FR:reactor/sweep-driver/doctor.known
 */
export interface Refusal { tool: string; target?: string; command?: string; guard?: boolean }
const structured = (tool: unknown, input: unknown): Refusal => {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const command = typeof i.command === 'string' ? i.command : undefined;
  const target = [i.file_path, i.path, i.pattern, i.url].find((v) => typeof v === 'string') as string | undefined;
  return { tool: typeof tool === 'string' ? tool : 'a tool', ...(target ? { target: redact(target) ?? '' } : {}), ...(command ? { command: redact(command) ?? '' } : {}) };
};
/** One blocked step in a few words, with no script text: the tool and its path, or the program of a command. */
export const shortRefusal = (r: Refusal): string => {
  if (r.command) { const prog = redact(r.command)?.trim().split(/\s+/)[0] ?? 'a command'; return `${r.tool} ${prog.slice(0, 40)}`; }
  return [r.tool, r.target?.slice(0, 80)].filter(Boolean).join(' ');
};
const describeCall = (tool: unknown, input: unknown): string => {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const cmd = typeof i.command === 'string' ? i.command : undefined;
  if (cmd) return cmd;
  const target = [i.file_path, i.path, i.pattern, i.url].find((v) => typeof v === 'string') as string | undefined;
  return [typeof tool === 'string' ? tool : 'a tool', target].filter(Boolean).join(' ');
};

/** The words of a tool result that say the permission system or the guard refused the call. Not a failed command: only a refusal. */
const REFUSED = /requires approval|requested permissions? to use|has been denied|haven't granted it|Reactor blocked this step/i;

/** Keeps the tool calls an agent made, and notes each one that was refused. @req FR:reactor/sweep-driver/run.refused */
function refusals(j: Record<string, unknown>, uses: Map<string, string>, denied: string[], refused: Refusal[], calls: Map<string, Refusal>): void {
  const note = (what: string, call?: Refusal, guard = false) => { if (!denied.includes(what)) { denied.push(what); if (call) refused.push({ ...call, ...(guard ? { guard: true } : {}) }); } };
  const parts = (j.message as { content?: unknown } | undefined)?.content;
  if (Array.isArray(parts)) {
    for (const p of parts as Record<string, unknown>[]) {
      if (j.type === 'assistant' && p.type === 'tool_use' && typeof p.id === 'string') { uses.set(p.id, describeCall(p.name, p.input)); calls.set(p.id, structured(p.name, p.input)); }
      else if (j.type === 'user' && p.type === 'tool_result' && p.is_error === true) {
        const text = typeof p.content === 'string' ? p.content : Array.isArray(p.content) ? (p.content as { text?: unknown }[]).map((c) => (typeof c.text === 'string' ? c.text : '')).join(' ') : '';
        if (REFUSED.test(text)) note(uses.get(String(p.tool_use_id)) ?? 'a command', calls.get(String(p.tool_use_id)), /Reactor blocked this step/i.test(text));
      }
    }
  }
  if (j.type === 'result' && Array.isArray(j.permission_denials)) for (const d of j.permission_denials as { tool_name?: unknown; tool_input?: unknown }[]) note(describeCall(d.tool_name, d.tool_input), structured(d.tool_name, d.tool_input));
}

/**
 * The error of a run that was stopped for its refused steps, or undefined when none was refused.
 * @req FR:reactor/sweep-driver/run.refused
 */
export function refusedError(s: { denied: string[] }): string | undefined {
  return s.denied.length ? REFUSED_ERROR : undefined;
}

/** The refused steps that end a run. @req FR:reactor/sweep-driver/run.refused */
export const MAX_REFUSALS = 8;
export const REFUSED_ERROR = 'A step needs permission Reactor does not give. Open the log.';

/** Reads the new bytes of a file from an offset; empty when there are none. */
// @req NFR:reactor/sweep-driver/perf.output
export const readFrom = (file: string, at: number): Buffer => {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const out = Buffer.alloc(Math.max(0, fstatSync(fd).size - at));
    return out.length ? out.subarray(0, readSync(fd, out, 0, out.length, at)) : out;
  } catch { return Buffer.alloc(0); } finally { if (fd !== undefined) closeSync(fd); }
};

/** What Claude Code says when the session to resume is gone. @req FR:reactor/sweep-driver/context.resume.lost */
const LOST_SESSION = /No conversation found with session ID/i;

/**
 * The words of a failed agent result with no text: the cause when its output shows one, else its own error line, hidden and short, else a plain sentence.
 * @req FR:reactor/sweep-driver/run.retry.reason
 * @req FR:reactor/sweep-driver/cause
 */
export function agentError(output: string): string {
  const cause = causeOf(output);
  if (cause) return cause;
  const line = errorLine(redact(output));
  return line ? `The AI reported an error: ${line}` : 'The AI reported an error.';
}

/** The Agent SDK backend. Not built yet: it reports it cannot launch, so the next backend runs. @req FR:reactor/sweep-driver/run.backend.stub */
export function sdkRunner(): Runner {
  return { name: 'sdk', ownFolder: false, canLaunch: () => false, launch: () => Promise.reject(new LaunchError('Reactor cannot start Claude here. Reinstall Reactor, then try again.')) };
}
