import { describe, expect, it } from 'vitest';
import { timeLeft } from '../src/focus/timeLeft';

describe('the time left in Focus', () => {
  /** @req FR:reactor/focus/view.header.time */
  it('says minutes up to 90 and hours after, never a long count of minutes', () => {
    expect(timeLeft(6)).toBe('~6 min left');
    expect(timeLeft(90)).toBe('~90 min left');
    expect(timeLeft(150)).toBe('~2.5 h left');
    expect(timeLeft(1690)).toBe('~28 h left');
    expect(timeLeft(120)).toBe('~2 h left');
  });
});
