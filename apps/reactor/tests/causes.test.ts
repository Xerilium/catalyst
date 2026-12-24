import { describe, expect, it } from 'vitest';
import { CAUSES, RECHECK_MS, causeCode, causeLook, causeReason, classify } from '../src/host/driver/causes';

// @req FR:reactor/sweep-driver/breaker.fatal
describe('the registry of systemic causes', () => {
  it('names each cause once, with a sentence, and finds it in an error', () => {
    expect(new Set(CAUSES.map((c) => c.code)).size).toBe(CAUSES.length);
    const cases: [string, string][] = [
      ['Not logged in · Please run /login', 'signin'], ['Claude Code is not installed.', 'not-installed'], ['No backend could start the run.', 'cannot-start'],
      ['ENOSPC: no space left on device', 'disk'], ['gh: API rate limit exceeded for user', 'github-limit'], ['getaddrinfo ENOTFOUND api.github.com', 'network'],
      ['You hit your usage limit. It resets at 3pm.', 'usage'], ['API Error: 529 overloaded_error', 'overloaded'],
    ];
    for (const [error, code] of cases) { expect(causeCode(error), error).toBe(code); expect(causeReason(error), error).toBeTruthy(); }
  });
  it('answers nothing for a failure of one PR, and for no error', () => {
    expect(classify('The page /login of the app renders a form')).toBeUndefined();
    expect(causeReason(undefined)).toBeUndefined();
    expect(causeCode('')).toBeUndefined();
  });
  it('says when a usage limit resets, and the retry time of the others', () => {
    expect(causeReason('usage limit reached, resets at 3pm.')).toBe(`Your Claude usage limit is reached. It resets 3pm. Reactor retries every ${RECHECK_MS / 60_000} min.`);
    expect(causeReason('overloaded')).toContain(`${RECHECK_MS / 60_000} min`);
  });
  it('is info for a cause Reactor retries by itself, an error for one the owner fixes, with the fix it offers', () => {
    expect(causeLook('usage').severity).toBe('info');
    expect(causeLook('github-limit').severity).toBe('info');
    expect(causeLook('overloaded').severity).toBe('info');
    expect(causeLook('not-installed')).toEqual({ severity: 'error', fix: { label: 'Open setup', open: 'auto-setup' } });
    expect(causeLook('disk').fix).toEqual({ label: 'Open storage', open: 'storage' });
    expect(causeLook('signin').fix).toEqual({ label: 'Open run log', open: 'details' });
    expect(causeLook(undefined).severity).toBe('error');
  });
});
