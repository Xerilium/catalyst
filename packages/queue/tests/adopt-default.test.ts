import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY } from '../src/policy';

// A bot PR is by someone else until the owner says otherwise: Approve, never Autopilot. @req FR:reactor/queue/rows.adopted
describe('bot adoption', () => {
  it('is off unless the owner turns it on', () => {
    expect(DEFAULT_POLICY.adoptBots).toBe(false);
  });
});
