import { describe, expect, it } from 'vitest';
import { ageText } from '../src/strings';

/** @req FR:reactor/board-page/look.time */
describe('how old a reading is, in words', () => {
  it.each([[0, '0 s ago'], [59_000, '59 s ago'], [60_000, '1 min ago'], [3_599_000, '59 min ago'], [3_600_000, '1 h ago'], [47 * 3_600_000, '47 h ago'], [48 * 3_600_000, '2 d ago'], [10 * 24 * 3_600_000, '10 d ago'], [-5000, '0 s ago']])('says %i ms as %s', (ms, text) => {
    expect(ageText(ms)).toBe(text);
  });
});
