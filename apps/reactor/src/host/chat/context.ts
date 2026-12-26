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
    'Answer the owner. Never send a message into that agent session. Any action goes through your help and fix flow.',
  ].join('\n');
}

/**
 * The tools of a turn with a PR attached: read tools and the two tools of Tori that act on nothing of the PR. Any other tool is refused, so no tool, shell, or
 * session tool can reach the agent session of the PR, by its id or by any other way.
 * @req FR:reactor/chat/tori.context.readonly
 */
const CONTEXT_TOOLS = /^(?:Read|Glob|Grep|LS|TodoWrite|AskUserQuestion)$|(?:^|__)(?:read_web_page|file_catalyst_issue)$/;

/** Why a tool call is refused in a turn with a PR attached, or undefined. */
export function contextRefusal(tool: string, input: Record<string, unknown>, a: Attached | undefined): string | undefined {
  void input;
  if (!a) return undefined;
  return CONTEXT_TOOLS.test(tool) ? undefined : 'With a PR attached, Tori reads and answers only. Any action goes through her help and fix flow.';
}
