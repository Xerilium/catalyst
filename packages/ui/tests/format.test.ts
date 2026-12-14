import { describe, expect, it } from 'vitest';
import { codeParts, fieldLines } from '../src/format';
import { etaText, shownText, sinceText } from '../src/strings';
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
  // @req FR:reactor/board-page/open.shown.snoozed
  it('ends the shown line with a period, after the snoozed count when there is one', () => {
    expect(shownText(3, 9)).toBe('3 of 9 open PRs shown.');
    expect(shownText(3, 9, 2)).toBe('3 of 9 open PRs shown · 2 snoozed till Monday.');
  });
});

describe('key map', () => {
  // @req FR:reactor/board-page/keys.@keys
  it('reads single keys only: a held modifier does nothing, except Shift on ?', () => {
    expect(keyAction(k('j', { meta: true }), false)).toBeNull();
    expect(keyAction(k('j', { ctrl: true }), false)).toBeNull();
    expect(keyAction(k('J', { shift: true }), false)).toBeNull();
    expect(keyAction(k('?', { shift: true }), false)).toEqual({ type: 'help' });
  });
  // @req FR:reactor/board-page/keys.rows.move
  it('moves with j and k or Down and Up', () => {
    expect([keyAction(k('j'), false), keyAction(k('ArrowDown'), false)]).toEqual([{ type: 'move', by: 1 }, { type: 'move', by: 1 }]);
    expect([keyAction(k('k'), false), keyAction(k('ArrowUp'), false)]).toEqual([{ type: 'move', by: -1 }, { type: 'move', by: -1 }]);
  });
  /**
   * @req FR:reactor/board-page/keys.open
   * @req FR:reactor/board-page/keys.open.external
   * @req FR:reactor/board-page/keys.details
   * @req FR:reactor/board-page/keys.details.close
   * @req FR:reactor/board-page/keys.details.toggle
   * @req FR:reactor/board-page/keys.action
   * @req FR:reactor/board-page/keys.comment
   * @req FR:reactor/board-page/keys.search
   */
  it('maps each triage key to its action', () => {
    const t = (key: string) => keyAction(k(key), false)?.type;
    expect([t('Enter'), t('o'), t(' '), t('ArrowRight'), t('ArrowLeft'), t('a'), t('c'), t('/')]).toEqual(['open', 'external', 'toggle', 'expand', 'collapse', 'action', 'comment', 'search']);
  });
  // @req FR:reactor/board-page/keys.group
  it('jumps to a group on g then a digit from 1 to 6 only', () => {
    expect(keyAction(k('g'), false)).toEqual({ type: 'chord' });
    expect(keyAction(k('3'), true)).toEqual({ type: 'group', n: 3 });
    expect(keyAction(k('7'), true)).toBeNull();
    expect(keyAction(k('3'), false)).toBeNull();
  });
});
