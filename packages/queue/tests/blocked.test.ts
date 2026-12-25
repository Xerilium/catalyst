import { describe, expect, it } from 'vitest';
import { bodyBlockers, nativeBlockers } from '../src/blocked';

// @req FR:reactor/queue/rows.blocked-by
describe('the PRs a PR waits on', () => {
  it('reads Depends on and Blocked by lines, same repo and owner/repo, and links', () => {
    const body = 'Fixes things.\n\nDepends on #57\n- Blocked by: allytehq/allyte-web#12, #58\nblocked by https://github.com/o/r/pull/9\nThis mentions #99 in a sentence.';
    expect(bodyBlockers(body, 'allytehq/allyte-api', 32)).toEqual([
      { repo: 'allytehq/allyte-api', number: 57, source: 'body' },
      { repo: 'allytehq/allyte-web', number: 12, source: 'body' },
      { repo: 'allytehq/allyte-api', number: 58, source: 'body' },
      { repo: 'o/r', number: 9, source: 'body' },
    ]);
  });
  it('ignores a ref to itself, free text, and an empty body', () => {
    expect(bodyBlockers('Depends on #32', 'o/r', 32)).toEqual([]);
    expect(bodyBlockers('This waits until PR 57 lands.', 'o/r', 32)).toEqual([]);
    expect(bodyBlockers(undefined, 'o/r', 1)).toEqual([]);
  });
  it('reads the native list as GitHub sends it, and tolerates anything else', () => {
    expect(nativeBlockers([{ number: 57, repository: { full_name: 'O/R' } }, { number: 3, repository_url: 'https://api.github.com/repos/o/x' }, { number: 'z' }])).toEqual([
      { repo: 'o/r', number: 57, source: 'github' }, { repo: 'o/x', number: 3, source: 'github' },
    ]);
    expect(nativeBlockers({})).toEqual([]);
  });
});
