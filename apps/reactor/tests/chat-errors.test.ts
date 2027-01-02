import { describe, expect, it } from 'vitest';
import { plainError } from '../src/host/chat/errors';

// @req FR:reactor/chat/errors.plain
// @req FR:reactor/chat/errors.next
describe('the chat error, in what happened, why, and what next', () => {
  it('sends a missing sign-in to the sign-in', () => {
    expect(plainError(new Error('Not logged in · Please run /login'))).toEqual({ text: 'Claude Code is not signed in.', next: 'Sign in to Claude Code' });
  });
  it('says Claude Code is missing and sends the owner back to try again after the install, not to Monitoring', () => {
    expect(plainError(Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }))).toEqual({ text: 'Claude Code is not installed. Install it, then try again.', next: 'Try again' });
  });
  it('does not call a missing folder a missing install', () => {
    expect(plainError(new Error('binary exists but failed to launch. The spawn failed (ENOENT) because its working directory does not exist: /x'))).toEqual({ text: 'The working folder of this chat is missing. Try again.', next: 'Try again' });
  });
  it('names a usage limit alone', () => {
    expect(plainError(new Error('Claude AI usage limit reached'))).toEqual({ text: 'Your Claude usage limit is reached. It resets later.', next: 'Try again' });
  });
  it.each(['overloaded_error', 'HTTP 529', 'rate limit exceeded', 'no capacity'])('names a busy Claude alone: %s', (m) => {
    expect(plainError(new Error(m))).toEqual({ text: 'Claude is busy. Give it a minute.', next: 'Try again' });
  });
  it('says it does not know the cause when it does not, and never says agent', () => {
    const e = plainError(new Error('boom'));
    expect(e).toEqual({ text: 'The AI stopped, and Reactor does not know why. Try again.', next: 'Try again' });
    expect(e.text).not.toMatch(/agent/i);
  });
  // @req FR:reactor/chat/read.retry
  it('names a network failure', () => {
    expect(plainError(new Error("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"))).toEqual({ text: 'Claude could not be reached. Check your network.', next: 'Try again' });
  });
});
