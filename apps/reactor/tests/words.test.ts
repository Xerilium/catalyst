import { describe, expect, it } from 'vitest';
import { mergeNote, sweepSaid } from '../src/host/driver/words';

// @req FR:reactor/chat/activity.voice
describe('the words of a chat note', () => {
  it.each([
    ["PR can't merge yet (merge state: blocked).", 'GitHub is blocking it, likely a missing required check or review.'],
    ["PR can't merge yet (merge state: dirty).", 'It has merge conflicts.'],
    ['PR has a failed or running check: PowerShell Tests / Pester (running).', 'Waiting for checks to finish: PowerShell Tests / Pester.'],
    ['PR has a failed or running check: build (3.x, linux) (failed), lint (running).', 'Checks failed: build (3.x, linux). Still running: lint.'],
    ['PR has 2 unresolved review threads.', '2 review threads are still open.'],
    ["PR needs Roland's approval for docs/a.md.", 'It needs approval from Roland for docs/a.md.'],
    ['Something new happened.', 'Something new happened.'],
  ])('says %s in plain words', (why, said) => {
    expect(mergeNote(why)).toBe(said);
  });
  it('says what a sweep came to', () => {
    expect(sweepSaid({ changed: 1, queued: 3, errors: 0 })).toBe('Sweep finished. Updated 1 PR, queued 3 PRs.');
    expect(sweepSaid({ changed: 0, queued: 0 })).toBe('Sweep finished. Nothing needed doing.');
  });
});
