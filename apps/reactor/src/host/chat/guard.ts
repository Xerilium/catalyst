/**
 * The rules of a chat: a step is allowed or refused at once, and no step ever waits on the owner.
 * The merge, ready, label, push, and force rules are the ones of a sweep run, so one check serves both.
 */
import { checkCommand, checkPath, checkWrites, lexShell, resolveReal } from '../driver/guard';
import { reactorDir } from '../userdir';
import * as fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { checkPublish } from '../driver/publish';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** A file that holds a secret. A sample or template file is not one. */
const SECRET_FILE = /(^|[\\/])(\.env(\.[\w.-]+)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|ed25519|ecdsa|dsa)|[\w.-]+\.(pem|p12|pfx|keystore)|[\w.-]*credentials(\.json)?|\.claude\.json|secrets?\.(json|ya?ml|toml)|\.git-credentials)$/i;
const SAMPLE = /\.(example|sample|template|dist)$/i;
const SECRET_DIR = /(^|[\\/])\.(ssh|aws|gnupg)[\\/]/i;

/** True for a path that holds a secret. @req FR:reactor/chat/guard.deny.secret */
export const secretPath = (p: string): boolean => !SAMPLE.test(p) && (SECRET_FILE.test(p) || SECRET_DIR.test(p));

/** Why a command reads or prints a secret, or undefined. @req FR:reactor/chat/guard.deny.secret */
export function secretCommand(command: string): string | undefined {
  const why = 'A chat MUST NOT read, print, or write a secret.';
  for (const word of command.split(/\s+/)) { const w = word.replace(/^['"<>]+|['"]+$/g, ''); if (w && secretPath(w)) return why; }
  if (/\b(printenv|env|set|export)\b[^;&|\n]*(token|secret|password|passwd|api_?key|credential)/i.test(command)) return why;
  if (/\$\{?\w*(token|secret|password|api_?key)\w*\}?/i.test(command) && /\b(echo|printf|cat|print)\b/i.test(command)) return why;
  if (/\bgh\s+auth\s+(token|status\s+(-t|--show-token))\b/.test(command)) return why;
  if (/\bsecurity\s+find-(generic|internet)-password\b/.test(command)) return why;
  return undefined;
}

const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * Why a tool call is refused whatever the owner answers, or undefined.
 * @req FR:reactor/chat/guard.deny
 * @req FR:reactor/chat/guard.deny.never
 * @req FR:reactor/chat/guard.deny.force
 * @req FR:reactor/chat/guard.deny.secret
 * @req FR:reactor/chat/guard.hook
 */
export function hardRule(tool: string, input: Record<string, unknown>, scripts: (name: string) => string | undefined = () => undefined, untrusted = false): string | undefined {
  if (tool === 'Bash' && typeof input.command === 'string') return checkCommand(input.command, scripts, 0, undefined, undefined, untrusted && 'chat')?.replace(/^A run MUST/, 'A chat MUST') ?? secretCommand(input.command);
  if (FILE_TOOLS.has(tool)) {
    const f = input.file_path ?? input.notebook_path;
    if (typeof f === 'string' && secretPath(f)) return 'A chat MUST NOT read, print, or write a secret.';
  }
  return undefined;
}

/** True for a step that updates the code or the text of the PR, so the turn takes the WIP label. A comment or a review is no update. @req FR:reactor/chat/work.wip.read */
export function updatesPr(tool: string, input: Record<string, unknown>): boolean {
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) return !/^(?:\/private)?\/tmp\//.test(String(input.file_path ?? input.notebook_path ?? ''));
  if (tool !== 'Bash' || typeof input.command !== 'string') return false;
  // The words of a comment are data, not a command.
  const bare = dropHeredocs(input.command).replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '""');
  return /\bgit\s+(commit|push|rebase|merge(?!-)|cherry-pick|reset|am|apply|revert|checkout\s+-b)\b|\bgh\s+pr\s+edit\b/i.test(bare);
}

/** True for a step that writes to the PR or its branch, which Plan mode refuses. */
export function changesPr(tool: string, input: Record<string, unknown>): boolean {
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) return true;
  if (tool !== 'Bash' || typeof input.command !== 'string') return false;
  return /\bgit\s+(commit|push|rebase|merge|cherry-pick|reset|am|apply|revert|checkout\s+-b)\b|\bgh\s+(pr|issue)\s+(comment|edit|close|review)\b|\bgh\s+api\b[^;&|]*(-X|--method)\s*(POST|PUT|PATCH|DELETE)/i.test(input.command);
}


/** Programs that only read a heredoc as data. Any other program, such as a shell, xargs, eval, or an interpreter, may run it. */
const DATA_READERS = new Set(['cat', 'tee', 'grep', 'egrep', 'fgrep', 'rg', 'jq', 'sed', 'awk', 'sort', 'uniq', 'wc', 'head', 'tail', 'cut', 'tr', 'diff', 'gh', 'git', 'echo', 'printf', 'cd', 'ls', 'true']);

/**
 * Removes each comment, and the body of each heredoc that only a known data reader takes. Any other body is a command text, so it stays and is checked.
 * The shell reader of the write check says what is a heredoc; a text it cannot follow stays whole.
 * @req FR:reactor/chat/guard.ordinary
 */
export function dropHeredocs(command: string): string {
  const { comments, docs, unsure } = lexShell(command);
  if (unsure) return command;
  const data = docs.filter(({ from }) => {
    // The whole logical line: a backslash joins the lines before it.
    let start = command.lastIndexOf('\n', from - 1) + 1;
    while (start > 1 && command[start - 2] === '\\') start = command.lastIndexOf('\n', start - 2) + 1;
    const head = command.slice(start, from);
    const words = head.replace(/<<-?\s*(['"]?)\w+\1/g, ' ').split(/&&|\|\||;|\|/).map((x) => x.trim().replace(/^(?:\w+=\S*\s+)+/, '').split(/\s+/)[0] ?? '').filter(Boolean);
    return words.length > 0 && words.every((w) => DATA_READERS.has(w.replace(/^.*\//, ''))) && !/\$\(|`|(?:\||&&)\s*$/.test(head);
  });
  let out = command;
  for (const [a, b] of [...comments, ...data.map((d): [number, number] => [d.from, d.to])].sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + out.slice(b);
  return out;
}

/**
 * The text of a command with the inside of each quoted string blanked, so a `>` in a query, a filter, or a pattern is not read as a redirect.
 * @req FR:reactor/chat/guard.ordinary
 */
export function unquoted(s: string): string {
  let out = '';
  let q = '';
  let keep = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (q) { if (ch === '\\' && q === '"') { out += keep ? ch + (s[i + 1] ?? '') : '  '; i += 1; continue; } if (ch === q) { q = ''; out += ch; } else out += keep ? ch : ' '; continue; }
    if (ch === '\\') { out += '  '; i += 1; continue; }
    if (ch === '"' || ch === "'") { q = ch; keep = />\s*$/.test(out); }
    out += ch;
  }
  return out;
}

/**
 * The subcommands of a shell command: it splits on `&&`, `||`, `;`, `|`, `&`, and new lines outside quotes, and pulls the text of `$( )` and backticks out as subcommands too.
 * A long quoted argument, such as a `--jq` filter, stays inside its subcommand.
 * @req NFR:reactor/chat/no-prompt
 */
export function subcommands(command: string): string[] {
  const out: string[] = [];
  command = dropHeredocs(command);
  const walk = (s: string) => {
    let cur = '';
    let q: '"' | "'" | '' = '';
    const push = () => { const t = cur.trim(); if (t) out.push(t); cur = ''; };
    for (let i = 0; i < s.length; i += 1) {
      const ch = s[i]!;
      if (q === "'") { cur += ch; if (ch === "'") q = ''; continue; }
      if (ch === '\\') { cur += ch + (s[i + 1] ?? ''); i += 1; continue; }
      if (ch === '$' && s[i + 1] === '(') {
        let depth = 1; let j = i + 2;
        while (j < s.length && depth) { if (s[j] === '(') depth += 1; else if (s[j] === ')') depth -= 1; j += 1; }
        walk(s.slice(i + 2, j - 1));
        cur += ' ';
        i = j - 1;
        continue;
      }
      if (ch === '`') { const j = s.indexOf('`', i + 1); if (j > i) { walk(s.slice(i + 1, j)); cur += ' '; i = j; continue; } }
      if (q === '"') { cur += ch; if (ch === '"') q = ''; continue; }
      if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
      if (ch === '&' && s[i + 1] === '&' || ch === '|' && s[i + 1] === '|') { push(); i += 1; continue; }
      if (ch === ';' || ch === '|' || ch === '\n' || (ch === '&' && s[i - 1] !== '>' && s[i + 1] !== '>')) { push(); continue; }
      cur += ch;
    }
    push();
  };
  walk(command);
  return out;
}

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite', 'Task', 'Skill', 'ExitPlanMode', 'BashOutput', 'KillShell', 'KillBash', 'ListAgents', 'ToolSearch', 'SendMessage', 'mcp__reactor__send_message']);
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** What a denial tells the agent to try instead; the first rule that matches decides. */
const TRY: [RegExp, string][] = [
  [/merge/i, 'asking the owner to merge in Reactor'],
  [/ready/i, 'asking the owner to mark it ready in Reactor'],
  [/label/i, 'leaving labels to Reactor'],
  [/push to main|default branch/i, 'pushing the branch of the PR'],
  [/force-push/i, '`git push --force-with-lease` on the branch of the PR'],
  [/secret/i, 'working without the secret'],
  [/outside/i, 'a file inside the working folder'],
  [/plan mode/i, 'turning plan mode off first'],
];
/** One plain sentence for the agent: Not allowed, the reason, and what to try. @req NFR:reactor/chat/no-prompt */
export function denial(why: string): string {
  const plain = why.replace(/^A (chat|run) MUST NOT /, 'a chat never ').replace(/ MUST /, ' must ').replace(/\.$/, '');
  const alt = TRY.find(([re]) => re.test(why))?.[1] ?? 'another way that stays inside the rules';
  return `Not allowed: ${plain}. Try ${alt}.`;
}

/**
 * The decision for one tool call, with no prompt and no wait: undefined to allow, or the reason to refuse.
 * Each subcommand of a shell command is checked against the deny rules of the sweep runs, then the writes of the command are checked against the working folder.
 * @req NFR:reactor/chat/no-prompt
 */
const ONLY_REPORTS = 'A chat on a PR the owner did not write only reads and reports.';

/** The tools that end or remove a session; messaging, starting, and handing off stay open. @req FR:reactor/chat/tori.persona.sessions */
const SESSION_END = /(?:^|__)(?:stop_session|delete_session|archive_session|clear_session)$/;
/** A tool that changes the settings of a session, such as its permission mode, its model, or its title: no chat does it to any session. @req FR:reactor/chat/tori.sessions */
const SESSION_SET = /(?:^|__)(?:set_session_[a-z_]+|set_remote_control|detach_session|move_sessions|set_setting)$/;
const SESSION_STOP = /(?:^|__)stop_session$/;
const SESSION_START = /(?:^|__)start_session$/;
const SESSION_ID = /\b(?:local_[\w-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/g;

/**
 * The ids of the sessions this chat started, read from the results of its start_session calls.
 * The transcript of the chat keeps those results, so the list survives a restart.
 * @req FR:reactor/chat/tori.persona.sessions
 */
export function startedSessions(messages: { tool?: { name: string }; result?: string }[]): Set<string> {
  const ids = new Set<string>();
  for (const m of messages) if (m.tool && SESSION_START.test(m.tool.name) && m.result) for (const id of m.result.match(SESSION_ID) ?? []) ids.add(id);
  return ids;
}

// @req FR:reactor/chat/guard.ordinary
// @req FR:reactor/chat/guard.push
export function decide(tool: string, input: Record<string, unknown>, o: { cwd?: string; plan?: boolean; scripts?: (name: string) => string | undefined; started?: Set<string>; owner?: string; ownPr?: boolean; /** The owner asked for an approval or a change request here. */ asked?: boolean; /** The PR is not of the owner. @req FR:reactor/chat/guard.untrusted */ untrusted?: boolean }): string | undefined {
  const scripts = o.scripts ?? (() => undefined);
  // The whole command, so a heredoc stays with the command that reads it. @req FR:reactor/sweep-driver/switch.publish
  if (tool === 'Bash' && typeof input.command === 'string') {
    const published = checkPublish(input.command, { ...(o.owner ? { owner: o.owner } : {}), ...(o.ownPr ? { ownPr: true } : {}), ...(o.asked ? { asked: true } : {}), script: scripts, read: (f) => { try { return readFileSync(resolve(o.cwd ?? '.', f), 'utf8'); } catch { return undefined; } } });
    if (published) return /approve a PR/.test(published) ? 'A chat MUST NOT approve a PR or request changes until the owner asks for it here.' : published.replace(/^A run MUST/, 'A chat MUST');
  }
  if (SESSION_STOP.test(tool) && Object.values(input).some((v) => typeof v === 'string' && !!o.started?.has(v))) return undefined;
  if (SESSION_SET.test(tool)) return 'A chat MUST NOT change the settings of a session, such as its permission mode.';
  if (SESSION_END.test(tool)) return 'A chat MUST NOT stop or remove a session it did not start.';
  if (o.plan && (WRITE_TOOLS.has(tool) || (tool === 'Bash' && typeof input.command === 'string' && changesPr(tool, input)))) return 'Plan mode is on, so a chat makes no change.';
  // @req FR:reactor/chat/guard.untrusted.tools
  if (o.untrusted && tool !== 'Bash' && tool !== 'AskUserQuestion' && tool !== 'mcp__reactor__read_web_page' && !READ_TOOLS.has(tool)) return ONLY_REPORTS;
  if (tool === 'Bash' && typeof input.command === 'string') {
    // The one check of a PR of another: every command is on the list. @req FR:reactor/chat/guard.untrusted.tools
    if (o.untrusted) return checkCommand(input.command, scripts, 0, undefined, undefined, 'chat')?.replace(/^A run( MUST)?/, 'A chat$1') ?? secretCommand(input.command);
    // The data of Reactor stays as it is, whatever command writes. @req FR:reactor/sweep-driver/switch.never.hook.writes
    if (o.cwd) {
      const kept = checkWrites(input.command, o.cwd, { home: homedir(), data: reactorDir(), temp: [tmpdir(), '/tmp', '/private/tmp'], real: (p) => resolveReal(p, fs), inside: (f, root) => checkPath(f, root) });
      if (kept && /data folder/.test(kept)) return kept.replace(/^A run/, 'A chat');
    }
    // Catalyst enforces its own gates, so every `catalyst` command runs; the raw git and gh steps stay under the owner rules.
    // The whole command, because the split below hides a pipe and a catalyst command hides its line. @req FR:reactor/sweep-driver/switch.never.owner-only @req FR:reactor/chat/guard.untrusted
    const whole = checkCommand(input.command, scripts);
    if (whole && /pipe text into a shell|package manager/.test(whole)) return whole.replace(/^A run MUST/, 'A chat MUST');
    const subs = subcommands(input.command);
    const mine = (s: string) => /^(?:npx\s+(?:-y\s+)?|pnpm\s+(?:exec\s+)?|pnpx\s+)?(?:@xerilium\/)?catalyst(?:\s|$)/.test(s);
    for (const sub of subs.some(mine) ? subs.filter((s) => !mine(s)) : [dropHeredocs(input.command), ...subs]) {
      const why = hardRule('Bash', { command: sub }, scripts);
      if (why) return why;
      if (/(^|\s)sudo\b/.test(sub)) return 'A chat MUST NOT run a command as root.';
      if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh)\b/.test(sub)) return 'A chat MUST NOT run a script it downloads.';
      // A recursive delete stays inside the working folder.
      for (const m of sub.matchAll(/\brm\s+((?:-\w+\s+)+)((?:\S+\s*)+)/g)) {
        if (!/r/i.test(m[1]!)) continue;
        for (const w of m[2]!.split(/\s+/).filter(Boolean)) {
          const p = w.replace(/^['"]|['"]$/g, '').replace(/^\$HOME/, '~');
          if (/^(~|\/|\.\.)/.test(p) && (p === '/' || !o.cwd || checkPath(p.replace(/^~/, process.env.HOME ?? '~'), o.cwd))) return 'A chat MUST NOT delete outside its working folder.';
        }
      }
      if (o.cwd) for (const m of unquoted(sub).matchAll(/\btee\s+(?:-\w+\s+)*(['"]?)([^\s'"|;&]+)\1/g)) {
        const target = m[2]!;
        if (target.startsWith('/dev/')) continue;
        if (checkPath(target.replace(/^~/, process.env.HOME ?? '~'), o.cwd)) return 'A chat MUST NOT change a file outside its working folder.';
      }
      if (o.cwd) for (const m of unquoted(sub).matchAll(/(?:^|[^\w>&])\d?>>?\s*(?!&)(['"]?)([^\s'"|;&]+)\1/g)) {
        const target = m[2]!;
        if (target === '/dev/null' || target.startsWith('/dev/')) continue;
        const why = checkPath(target.replace(/^~/, process.env.HOME ?? '~'), o.cwd);
        if (why) return 'A chat MUST NOT change a file outside its working folder.';
      }
    }
    return undefined;
  }
  if (WRITE_TOOLS.has(tool)) {
    const why = hardRule(tool, input);
    if (why) return why;
    const f = input.file_path ?? input.notebook_path;
    if (typeof f === 'string' && o.cwd) return checkPath(f, o.cwd)?.replace(/^A run/, 'A chat');
    return undefined;
  }
  if (READ_TOOLS.has(tool)) return hardRule(tool, input);
  return hardRule(tool, input);
}
