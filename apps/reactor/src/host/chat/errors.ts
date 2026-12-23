import type { ChatError } from './types';

/**
 * One plain sentence and one next action for a failure of the agent. A stack or a raw SDK message never reaches the page.
 * @req FR:reactor/chat/errors.plain
 * @req FR:reactor/chat/errors.next
 * @req FR:reactor/chat/parity.auth.signedout
 */
export function plainError(e: unknown): ChatError {
  const s = e instanceof Error ? `${e.message} ${(e as { code?: string }).code ?? ''}` : String(e);
  if (/not logged in|\/login|invalid api key|authentication|unauthorized|\b401\b/i.test(s)) return { text: 'Claude Code is not signed in.', next: 'Sign in to Claude Code' };
  if (/ENOENT|not installed|executable not found/i.test(s)) return { text: 'Claude Code is not installed.', next: 'Open monitoring' };
  if (/usage limit|rate.?limit|overloaded|\b529\b|no capacity/i.test(s)) return { text: 'Claude cannot take this message right now.', next: 'Try again' };
  return { text: 'The agent stopped before it finished.', next: 'Try again' };
}
