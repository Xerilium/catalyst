import { describe, expect, it } from 'vitest';
import { parsePrLink, prAddress, reactorLinkOf } from '../src/prLink';
import { TERSE_PROMPT } from '../src/terse';

describe('the Reactor link of a PR', () => {
  // @req FR:reactor/app/link.@url
  it.each(['reactor://acme/app/12', 'reactor://acme/app/pull/12', 'reactor://acme/app/12/', 'Reactor://acme/app/12'])('reads %s', (url) => {
    expect(parsePrLink(url)).toEqual({ owner: 'acme', repo: 'app', number: 12 });
  });

  // @req FR:reactor/app/link.@url
  it('reads the names GitHub allows', () => {
    expect(parsePrLink('reactor://mona_co/.github.io-x/7')).toEqual({ owner: 'mona_co', repo: '.github.io-x', number: 7 });
  });

  // @req FR:reactor/app/link.parse
  it.each([
    'reactor://acme/app/0', 'reactor://acme/app/012', 'reactor://acme/app/-1', 'reactor://acme/app/1.5', 'reactor://acme/app/abc', 'reactor://acme/app/12345678901',
    'reactor://acme/app', 'reactor://acme/12', 'reactor://acme/app/issues/12', 'reactor://acme/app/12/files', 'reactor://acme/app/pull/12/x', 'reactor://acme/app//12',
    'reactor://acme/app/12?merge=1', 'reactor://acme/app/12#x', 'reactor://acme/../12', 'reactor://../app/12', 'reactor://acme/./12', 'reactor://acme/a..b/12', 'reactor://acme/%2e%2e/12',
    'reactor://user@acme/app/12', 'reactor://acme:80/app/12', 'reactor://-acme/app/12', 'reactor://acme/a pp/12', 'reactor:acme/app/12', ' reactor://acme/app/12', 'reactor://acme/app/12\n',
    'reactor://acme\\app\\12', 'catalyst://acme/app/12', 'https://github.com/acme/app/pull/12', 'reactor://https://evil.example/12', `reactor://acme/${'a'.repeat(101)}/1`, `reactor://acme/app/1${'/'.repeat(300)}`,
  ])('refuses %j', (url) => expect(parsePrLink(url)).toBeNull());

  // @req FR:reactor/app/link.parse
  it('refuses what is not text', () => {
    for (const v of [undefined, null, 12, {}, ['reactor://acme/app/1']]) expect(parsePrLink(v)).toBeNull();
  });

  // @req FR:reactor/app/link.parse.address
  it('builds the GitHub address from the parts', () => {
    expect(prAddress({ owner: 'acme', repo: 'app', number: 12 })).toBe('https://github.com/acme/app/pull/12');
  });

  // @req FR:reactor/app/link.copy
  it('makes the link of a github.com PR address, and of no other address', () => {
    expect(reactorLinkOf('https://github.com/acme/app/pull/12')).toBe('reactor://acme/app/12');
    expect(reactorLinkOf('https://github.com/acme/app/pull/12/files?x=1#y')).toBe('reactor://acme/app/12');
    for (const url of ['https://github.com/acme/app/issues/3', 'https://ghe.example.com/acme/app/pull/1', 'http://localhost:3000/', 'https://github.com/a/../pull/1', '']) expect(reactorLinkOf(url)).toBeNull();
  });

  // @req FR:reactor/app/link.agent
  it('tells the agents the link form, and not to post it on GitHub', () => {
    expect(TERSE_PROMPT).toContain('reactor://owner/repo/123');
    expect(TERSE_PROMPT).toContain('Never post it on GitHub.');
  });
});
