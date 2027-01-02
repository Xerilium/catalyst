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
  // The SDK reports a missing folder as ENOENT too, which is not a missing install.
  if (/working directory does not exist/i.test(s)) return { text: 'The working folder of this chat is missing. Try again.', next: 'Try again' };
  if (/ENOENT|not installed|executable not found/i.test(s)) return { text: 'Claude Code is not installed. Install it, then try again.', next: 'Try again' };
  if (/usage limit/i.test(s)) return { text: 'Your Claude usage limit is reached. It resets later.', next: 'Try again' };
  if (/rate.?limit|overloaded|\b529\b|no capacity/i.test(s)) return { text: 'Claude is busy. Give it a minute.', next: 'Try again' };
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|reach the API|fetch failed/i.test(s)) return { text: 'Claude could not be reached. Check your network.', next: 'Try again' };
  return { text: 'The AI stopped, and Reactor does not know why. Try again.', next: 'Try again' };
}
