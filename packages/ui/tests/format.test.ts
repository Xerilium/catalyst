import { describe, expect, it } from 'vitest';
import { codeParts, compactCount, fieldLines } from '../src/format';
import { etaText, shownText, sinceText, snoozedTitle } from '../src/strings';
import { keyAction } from '../src/keys';

const k = (key: string, over: Partial<{ meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }> = {}) => ({ key, meta: false, ctrl: false, alt: false, shift: false, ...over });

describe('field text', () => {
  // @req FR:reactor/board-page/details.format
  it('puts each option, each A: B: C: label, and the text after Options: on its own line', () => {
    expect(fieldLines('Pick one (a) keep it (b) drop it').map((l) => l.text)).toEqual(['Pick one', '(a) keep it', '(b) drop it']);
    expect(fieldLines('A: merge now B: wait C: close').map((l) => l.text)).toEqual(['A: merge now', 'B: wait', 'C: close']);
    expect(fieldLines('Context here. Options: keep or drop').map((l) => l.text)).toEqual(['Context here.', 'Options:', 'keep or drop']);
    expect(fieldLines('One plain sentence.').map((l) => l.text)).toEqual(['One plain sentence.']);
  });
  // @req FR:reactor/board-page/details.recommend
  it('puts a sentence that starts with Recommend on its own line and marks it', () => {
    const lines = fieldLines('A: merge. B: wait. Recommend A. It is simpler.');
    expect(lines.map((l) => [l.text, l.rec])).toEqual([['A: merge.', false], ['B: wait.', false], ['Recommend A. It is simpler.', true]]);
  });
  // @req FR:reactor/board-page/details.code
  it('splits text in backticks into inline code', () => {
    expect(codeParts('Keep `actions.json` as is')).toEqual([{ text: 'Keep ', code: false }, { text: 'actions.json', code: true }, { text: ' as is', code: false }]);
    expect(codeParts('no code')).toEqual([{ text: 'no code', code: false }]);
  });
});

describe('words', () => {
  // @req FR:reactor/board-page/open.rows.extras.age
  it('rounds the time since an update to the nearest minute, hour, or day', () => {
    expect(sinceText(29.6 * 60_000)).toBe('30m');
    expect(sinceText(89 * 60_000)).toBe('1h');
    expect(sinceText(21 * 3600_000)).toBe('21h');
    expect(sinceText(40 * 3600_000)).toBe('2d');
  });
  // @req FR:reactor/board-page/open.rows.extras.eta
  it('writes the ETA as Mmm d hh:mm and leaves other text as it is', () => {
    expect(etaText(new Date(2026, 11, 6, 14, 30).toISOString())).toBe('Dec 6 14:30');
    expect(etaText('Dec 6 14:30')).toBe('Dec 6 14:30');
  });
  // @req FR:reactor/board-page/open.shown
  it('reads the shown line without a period', () => {
    expect(shownText(3, 9)).toBe('3 of 9 open');
  });
  // @req FR:reactor/board-page/open.groups.snoozed
  it('titles Snoozed by its soonest end', () => {
    expect(snoozedTitle(['2026-12-21T08:00:00Z', '2026-12-14T08:00:00Z', undefined])).toMatch(/^Snoozed until Dec 1[34](, 2026)?$/);
    expect(snoozedTitle([undefined])).toBe('Snoozed');
  });
});

describe('key map', () => {
  // @req FR:reactor/board-page/keys.mod
  it('reads no single letter, and only Cmd+/ or Ctrl+/ from a modified key', () => {
    for (const x of ['j', 'k', 'o', 'a', 'c', 's', 'g', 'f', '?', '/', '3']) expect(keyAction(k(x))).toBeNull();
    expect(keyAction(k('ArrowDown', { meta: true }))).toBeNull();
    expect(keyAction(k('/', { meta: true }))).toEqual({ type: 'help' });
    expect(keyAction(k('/', { ctrl: true }))).toEqual({ type: 'help' });
  });
  /**
   * @req FR:reactor/board-page/keys.rows.arrows
   * @req FR:reactor/board-page/keys.open
   * @req FR:reactor/board-page/keys.details
   * @req FR:reactor/board-page/keys.details.close
   * @req FR:reactor/board-page/keys.details.toggle
   */
  it('maps the keys of a focused row', () => {
    const t = (key: string) => keyAction(k(key))?.type;
    expect([t('ArrowDown'), t('ArrowUp'), t('Enter'), t(' '), t('ArrowRight'), t('ArrowLeft')]).toEqual(['move', 'move', 'open', 'toggle', 'expand', 'collapse']);
  });
});

describe("compact line count", () => {
  // @req FR:reactor/board-page/open.rows.lines.format
  it("shows under 1000 as is, and nothing for a missing count", () => {
    expect([0, 1, 999].map(compactCount)).toEqual(["0", "1", "999"]);
    expect(compactCount(undefined)).toBe("");
  });
  // @req FR:reactor/board-page/open.rows.lines.format
  it("shows 1,000 to 9,999 as #.#K and drops a zero decimal", () => {
    expect([1000, 1049, 1050, 1234, 9949].map(compactCount)).toEqual(["1K", "1K", "1.1K", "1.2K", "9.9K"]);
  });
  // @req FR:reactor/board-page/open.rows.lines.format
  it("shows 10,000 to 999,499 as whole K, and carries the rounding", () => {
    expect([9950, 9999, 10000, 12499, 12500, 999499].map(compactCount)).toEqual(["10K", "10K", "10K", "12K", "13K", "999K"]);
    expect([999500, 999950, 999999].map(compactCount)).toEqual(["1M", "1M", "1M"]);
  });
  // @req FR:reactor/board-page/open.rows.lines.format
  it("shows millions as #.#M, then whole M", () => {
    expect([1000000, 1250000, 9949999, 9950000, 10000000, 123456789].map(compactCount)).toEqual(["1M", "1.3M", "9.9M", "10M", "10M", "123M"]);
  });
});
