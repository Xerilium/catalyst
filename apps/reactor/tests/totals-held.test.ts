import { describe, expect, it } from 'vitest';
import { heldOf } from '../src/host/driver/totals';

describe('where a PR that no run acts on belongs', () => {
  // Reactor's own wait is no wait on another person, so it never files the PR under Waiting on others. @req FR:reactor/sweep-driver/queue.held.own-wait
  it.each(['cooldown for another 38 min', 'waiting after a failed run'])('leaves a PR in its own group for %s', (why) => {
    expect(heldOf(why)).toEqual({});
  });

  // @req FR:reactor/sweep-driver/queue.held.own-wait
  it('still files a wait on CI under Waiting on others', () => {
    expect(heldOf('Waiting on CI: build')?.place?.group).toBe('waiting-review');
  });
});
