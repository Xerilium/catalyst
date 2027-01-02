import { describe, expect, it } from 'vitest';
import { t, WORD_KEYS } from '../src/strings';

const NOUNS = '(PRs|files|lines|tests|questions|repos|concerns|actions|sessions|servers|retries|tools|commands|threads|labels|days|seconds|processes|entries|folders|branches|tries|runs|decisions|tasks|times|checks)';
const BAD = new RegExp(`(^|[^0-9.])1 (((new|open|more|other|suggested|failed|spec|still|working) )*${NOUNS}\\b|((still|more) )?(need|are|were|wait)\\b)|\\bThese 1\\b`);
const one = Object.fromEntries(['n', 'm', 'need', 'ai', 'count', 'total', 'files', 'left', 'max', 'limit'].map((k) => [k, 1]));

// @req FR:reactor/board-page/look.words.plural
describe('counted words', () => {
  it('reads correctly for a count of one, in every string', () => {
    expect(WORD_KEYS.map((k) => `${k}: ${t(k, one)}`).filter((s) => BAD.test(s)).join(" | ")).toBe("");
  });

  it('keeps the plural for other counts', () => {
    expect(t('focusStill', { n: 2 })).toBe('2 still need you');
    expect(t('focusStill', { n: 1 })).toBe('1 still needs you');
  });
});
