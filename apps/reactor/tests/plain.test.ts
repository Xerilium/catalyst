import { describe, expect, it } from 'vitest';
import { plainError } from '../src/host/plain';

const net = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });

// @req FR:reactor/queue-feed/fresh.error.plain
describe('plainError', () => {
  it('names the network as the cause', () => {
    for (const code of ['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN']) expect(plainError(net(code)).message).toBe('Could not reach GitHub. Check your network connection and try again.');
  });
  it('says what a missing sign-in needs', () => {
    expect(plainError(new Error('gh failed. Run `gh auth login`.')).message).toBe('No GitHub sign-in found. Run `gh auth login`, or set GITHUB_TOKEN.');
    expect(plainError(new Error('No GitHub token. Set GITHUB_TOKEN or run `gh auth login`.')).message).toContain('gh auth login');
  });
  it('says GitHub rejected the sign-in on 401', () => {
    expect(plainError(new Error('GitHub request failed (401).')).message).toBe('GitHub rejected your sign-in. Run `gh auth login` and try again.');
  });
  it('says GitHub is struggling on 5xx and refusing on other statuses', () => {
    expect(plainError(new Error('GitHub request failed (503).')).message).toBe('GitHub returned an error (503). Try again in a minute.');
    expect(plainError(new Error('GitHub request failed (404).')).message).toBe('GitHub denied the request (404). Check that your sign-in can see these repos.');
  });
  it('keeps the rate limit sentence and its reset time', () => {
    const reset = new Date(10_000);
    const e = plainError(Object.assign(new Error('GitHub rate limit reached. Retry at 14:05.'), { resetAt: reset }));
    expect(e.message).toBe('GitHub rate limit reached. Retry at 14:05.');
    expect((e as { resetAt?: Date }).resetAt).toBe(reset);
  });
  it('names a missing or broken config file', () => {
    expect(plainError(Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' }), 'p/reactor.json').message).toBe('Could not find the config file p/reactor.json. Check REACTOR_QUEUE_CONFIG.');
    expect(plainError(new SyntaxError('Unexpected token'), 'p/reactor.json').message).toBe('The config file p/reactor.json is not valid JSON. Fix it and try again.');
  });
  it('passes any other message through', () => expect(plainError(new Error('More than 500 open PRs match one search. Narrow `queue.owners`.')).message).toContain('More than 500'));
});
