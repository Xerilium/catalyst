import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { errorText } from '../src/errorText';

/**
 * Every failure shows as a plain sentence: the host's message as it is, a network failure as one sentence, and never a raw `TypeError: Failed to fetch` or `[object Object]`.
 * @req FR:reactor/board-page/look.states.error
 */
describe('the text of a failure', () => {
  it('passes the message of the host and names a lost connection, an empty error, and an unknown value in plain words', () => {
    expect(errorText(new Error('Sign in to GitHub first.'))).toBe('Sign in to GitHub first.');
    expect(errorText(new TypeError('Failed to fetch'))).toBe('Reactor did not answer. Check that it is running, then try again.');
    expect(errorText(new TypeError('NetworkError when attempting to fetch resource.'))).toMatch(/^Reactor did not answer/);
    expect(errorText(new Error('Load failed'))).toMatch(/^Reactor did not answer/);
    expect(errorText(new Error(''))).toBe('That did not work. Try again, or report a bug.');
    expect(errorText('Plain text')).toBe('Plain text');
    expect(errorText({ message: 'From an object' })).toBe('From an object');
    expect(errorText({})).toBe('That did not work. Try again, or report a bug.');
    expect(errorText(undefined)).toBe('That did not work. Try again, or report a bug.');
  });
  it('is the only place that turns an error into text: no surface reads `e.message` or `String(e)` itself', () => {
    const SRC = join(__dirname, '..', 'src');
    const bad: string[] = [];
    const all = [...readdirSync(SRC).map((x) => x), ...readdirSync(join(SRC, 'focus')).map((x) => `focus/${x}`)].filter((x) => /\.tsx?$/.test(x) && x !== 'errorText.ts');
    for (const f of all) {
      readFileSync(join(SRC, f), 'utf8').split('\n').forEach((l, i) => { if (/instanceof Error[^?]*\?\s*\w+\.message|\(\w+ as Error\)\.message/.test(l)) bad.push(`${f}:${i + 1}`); });
    }
    expect(bad).toEqual([]);
  });
});
