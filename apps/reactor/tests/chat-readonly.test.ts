import { describe, expect, it } from 'vitest';
import { readOnlyShell } from '../src/host/chat/context';

describe('the reads of Tori with a PR attached', () => {
  // A change of folder writes nothing, so a read after it stays a read. @req FR:reactor/chat/tori.context.investigate
  it('passes a read that changes folder first', () => {
    expect(readOnlyShell("cd /tmp && gh pr view 1 -R o/r --json state,labels --jq '{state,labels:[.labels[].name]}'")).toBe(true);
  });

  // @req FR:reactor/chat/tori.context.investigate
  it.each(['cd /tmp && gh pr merge 1', 'cd /tmp; git push', 'cd /tmp && echo x > a', 'cd $(rm -rf x) && ls'])('still refuses %s', (c) => {
    expect(readOnlyShell(c)).toBe(false);
  });
});
