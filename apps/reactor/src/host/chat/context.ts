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
export function contextBlock(a: Attached): string {
  return [
    `The owner attached the PR ${a.repo}#${a.number}${a.sessionId ? ` (agent session ${a.sessionId})` : ''}. This is a read-only summary of the end of its agent session:`,
    a.summary || '(no messages yet)',
    'Answer the owner. Never send a message into that agent session. Any action goes through your help and fix flow.',
  ].join('\n');
}

/** The tool call that names the attached session to message it, or undefined. @req FR:reactor/chat/tori.context.readonly */
export function contextRefusal(tool: string, input: Record<string, unknown>, a: Attached | undefined): string | undefined {
  if (!a?.sessionId) return undefined;
  const names = (v: unknown): boolean => typeof v === 'string' ? v.includes(a.sessionId!) : Array.isArray(v) ? v.some(names) : !!v && typeof v === 'object' && Object.values(v).some(names);
  const messaging = /(?:^|__)(?:send_message|SendMessage)$/.test(tool) || tool === 'Bash';
  return messaging && names(input) ? 'Tori MUST NOT send a message into the agent session of the attached PR.' : undefined;
}
