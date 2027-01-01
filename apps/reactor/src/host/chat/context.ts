/**
 * The PR that the owner attached to the chat of Tori: a read-only summary of its agent session.
 * @req FR:reactor/chat/tori.context
 */
import type { ChatMessage } from './types';
import { redact } from '../driver/errors';

export const CONTEXT_MESSAGES = 20;
export const CONTEXT_CHARS = 6000;
export interface ContextRef { repo: string; number: number; chatId?: string }
export interface Attached { repo: string; number: number; sessionId?: string; summary: string }

const SECRET = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{16,})\b/g;

/**
 * The last messages as plain text; a run of tool steps becomes one line with the count.
 * @req FR:reactor/chat/tori.context.summary
 */
export function summaryOf(messages: readonly ChatMessage[]): string {
  const tail = messages.slice(-CONTEXT_MESSAGES);
  const lines: string[] = [];
  let steps = 0;
  const flush = () => { if (steps) lines.push(`(${steps} tool step${steps === 1 ? '' : 's'})`); steps = 0; };
  for (const m of tail) {
    if (m.role === 'tool') { steps++; continue; }
    const text = m.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    flush();
    lines.push(`${m.role === 'owner' ? 'Owner' : 'Agent'}: ${text}`);
  }
  flush();
  const clean = (redact(lines.join('\n')) ?? '').replace(SECRET, '[removed]');
  // Keep the newest lines when the text is over the cap.
  return clean.length > CONTEXT_CHARS ? `…${clean.slice(clean.length - CONTEXT_CHARS)}` : clean;
}

/** The read-only block of one turn. */
// @req FR:reactor/chat/tori.context.block
export function contextBlock(a: Attached): string {
  return [
    `The owner attached the PR ${a.repo}#${a.number}${a.sessionId ? ` (agent session ${a.sessionId})` : ''}. This is a read-only summary of the end of its agent session:`,
    a.summary || '(no messages yet)',
    'Answer the owner. Never send a message into that agent session with any tool but message_agent. Act with your action tools instead of telling the owner to.',
  ].join('\n');
}

/**
 * The tools of a turn with a PR attached: read tools and the two tools of Tori that act on nothing of the PR. Any other tool is refused, so no tool, shell, or
 * session tool can reach the agent session of the PR, by its id or by any other way.
 * @req FR:reactor/chat/tori.context.readonly
 */
const CONTEXT_TOOLS = /^(?:Read|Glob|Grep|LS|TodoWrite|AskUserQuestion|ToolSearch)$|(?:^|__)(?:read_web_page|file_catalyst_issue|request_sweep|request_review|assign_to_ai|pin_or_snooze|refresh|message_agent|answer_decision|resolve_review_threads|start_anyway|propose_action)$/;

const READERS = new Set(['cd', 'cat', 'head', 'tail', 'ls', 'grep', 'rg', 'jq', 'wc', 'sort', 'uniq', 'cut', 'tr', 'echo', 'date', 'pwd', 'stat', 'file', 'basename', 'dirname', 'column', 'nl', 'tac', 'diff']);
const GH_READ = /^gh (?:pr (?:view|list|checks|diff|status)|issue (?:view|list|status)|run (?:view|list)|repo view|release (?:view|list)|workflow (?:view|list)|search )/;
const GIT_READ = /^git (?:-C \S+ )?(?:log|diff|show|status|blame|rev-parse|rev-list|ls-files|ls-tree|grep|shortlog|describe|cat-file|merge-base|remote -v|config --get\S*|branch(?: (?:-a|-r|-v|-vv|-l|--list|--show-current|--contains \S+))*|tag(?: (?:-l|--list))?|stash list|worktree list)(?: |$)/;

/** One command of a shell line is a read: gh or git reads, a plain reader, a GET of the GitHub API, or a query of its GraphQL. */
function readOnlySegment(seg: string): boolean {
  const c = seg.trim();
  if (!c) return true;
  if (GH_READ.test(c) || GIT_READ.test(c)) return true;
  if (/^gh api /.test(c)) {
    const method = /(?:-X|--method)[ =]+(\S+)/.exec(c)?.[1]?.toUpperCase();
    if (method && method !== 'GET') return false;
    if (/\bgraphql\b/.test(c)) {
      // A query reads; the one mutation allowed resolves a review thread. @req FR:reactor/chat/tori.context.investigate
      const muts = [...c.matchAll(/\bmutation\b[^{]*\{\s*(?:\w+\s*:\s*)?(\w+)/g)].map((m) => m[1]);
      return muts.every((m) => m === 'resolveReviewThread');
    }
    return !/(?:^| )(?:-f|-F|--field|--raw-field|--input)\b/.test(c);
  }
  const prog = c.split(/\s+/)[0]!;
  if (prog === 'sed') return !/(^| )-[a-zA-Z]*i/.test(c) && !/--in-place/.test(c);
  if (prog === 'awk') return !/system\s*\(|>\s*"|\|\s*"/.test(c);
  if (prog === 'find') return !/ -(?:exec|execdir|delete|ok)\b|-fprint/.test(c);
  return READERS.has(prog);
}

/** A shell line that only reads: every command of it is a read, and nothing redirects, expands, or runs a nested command. */
export function readOnlyShell(command: string): boolean {
  // Text in quotes is data: a `>` or a `;` inside it ends nothing.
  const bare = command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");
  if (/\$\(|`|<\(|>\(|<<|\n/.test(bare)) return false;
  if (/(?:^|[^&\d])>|\d>(?!&\d)/.test(bare.replace(/\d?>\s*\/dev\/null|2>&1|&>\s*\/dev\/null/g, ''))) return false;
  const parts = command.split(/(?<!\\)(?:&&|\|\||;|\|)(?=(?:[^'"]|'[^']*'|"[^"]*")*$)/);
  return parts.every((p) => readOnlySegment(p));
}

const BLOCKED = 'Tori cannot do that while a PR is attached. Reading is fine. To change anything, send the work to the PR agent with the message_agent tool.';

/** Why a tool call is refused in a turn with a PR attached, or undefined. Only a write is refused. */
export function contextRefusal(tool: string, input: Record<string, unknown>, a: Attached | undefined): string | undefined {
  if (!a) return undefined;
  if (CONTEXT_TOOLS.test(tool)) return undefined;
  // The shell reads: gh and git reads, and the logs and runs of Reactor. Any write, merge, label, push, or nested command is refused. @req FR:reactor/chat/tori.context.investigate
  if (tool === 'Bash' && typeof input.command === 'string' && readOnlyShell(input.command)) return undefined;
  return BLOCKED;
}

/**
 * A refusal as a notice the page renders: what was refused and what to do instead.
 * @req FR:reactor/chat/guard.notice
 */
export function blockedOf(why: string): { kind: 'blocked'; reason: string; hint: string } {
  if (why === BLOCKED) return { kind: 'blocked', reason: 'Tori cannot change anything while a PR is attached.', hint: 'Reading is fine. Tori can send the change to the PR agent.' };
  const reason = why.replace(/^A (chat|run) MUST NOT /, 'A chat never ').replace(/ MUST /, ' must ').replace(/\.?$/, '.');
  const hint = /outside its working folder/.test(why) ? 'Work inside the folder of this chat.' : /merge|label|ready|push|force/i.test(why) ? 'Ask the owner to do it, or leave it to Reactor.' : 'Use another way, or ask the owner.';
  return { kind: 'blocked', reason, hint };
}
