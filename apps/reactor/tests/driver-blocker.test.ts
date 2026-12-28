import { describe, expect, it } from 'vitest';
import { ctaAction, createDecisions } from '../src/host/decisions';
import { BLOCKER_MARKER, BLOCKER_NOTE, cloudBlockerNote, parseBlocker } from '../src/host/driver/blocker';

const line = (o: unknown) => `${BLOCKER_MARKER} ${JSON.stringify(o)}`;

describe('the blocker a run reports', () => {
  // @req FR:reactor/sweep-driver/run.blocker
  it('reads only the fixed line, and never the free text', () => {
    expect(parseBlocker('I need you to sign in on this Mac.', BLOCKER_MARKER)).toBeUndefined();
    expect(parseBlocker(`Done.\n${line({ type: 'needs-local' })}`, BLOCKER_MARKER)).toEqual({ type: 'needs-local', steps: [] });
    expect(parseBlocker(line({ type: 'needs-owner', steps: ['Register the app', 'Sign in'], link: 'https://example.test/apps' }), BLOCKER_MARKER))
      .toEqual({ type: 'needs-owner', steps: ['Register the app', 'Sign in'], link: 'https://example.test/apps' });
    expect(parseBlocker(`Write ${line({ type: 'needs-local' })} at the end`, BLOCKER_MARKER)).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/run.blocker
  it.each([
    ['a bad shape', `${BLOCKER_MARKER} {type: needs-local}`],
    ['a type it does not know', line({ type: 'needs-cloud' })],
    ['an owner step with no step', line({ type: 'needs-owner', steps: [] })],
  ])('says unknown for %s', (_n, text) => {
    expect(parseBlocker(text, BLOCKER_MARKER)).toEqual({ type: 'unknown', steps: [] });
  });
  // @req FR:reactor/sweep-driver/run.blocker
  it('takes no link but https, and tells both kinds of run the line', () => {
    expect(parseBlocker(line({ type: 'needs-owner', steps: ['x'], link: 'javascript:alert(1)' }), BLOCKER_MARKER)).toEqual({ type: 'needs-owner', steps: ['x'] });
    expect(BLOCKER_NOTE).toContain(BLOCKER_MARKER);
    expect(cloudBlockerNote('r1')).toContain('reactor-blocker:r1');
  });
});

describe('the card of a blocked run', () => {
  const card = (blocker: { type: 'needs-local' | 'needs-owner' | 'unknown'; steps: string[] }, session?: string) => {
    const d = createDecisions();
    d.raise({ key: 'o/r#7', kind: 'run-blocked', tag: 'Run blocked', ask: 'a', problem: 'p', proposal: 'q', blocker, ...(session ? { session } : {}) });
    return [...d.reports().values()][0]!;
  };
  // @req FR:reactor/sweep-driver/decision.cloud
  it('has one action for each kind, and no question', () => {
    expect(card({ type: 'needs-local', steps: [] })).toMatchObject({ cta: 'Run on this Mac', ctaAction: { kind: 'run-local' } });
    expect(card({ type: 'needs-owner', steps: ['x'] })).toMatchObject({ cta: 'Retry', ctaAction: { kind: 'retry', route: { method: 'POST', path: '/api/driver/blocked/retry', body: { key: 'o/r#7' } } } });
    expect(card({ type: 'unknown', steps: [] }, 'https://claude.ai/code/s1')).toMatchObject({ cta: 'Open session', ctaAction: { kind: 'open-session', url: 'https://claude.ai/code/s1' } });
    expect(card({ type: 'unknown', steps: [] })).toMatchObject({ cta: 'Open PR', ctaAction: { kind: 'open-pr', link: 'pr' } });
    expect(card({ type: 'needs-owner', steps: ['x'] })).not.toHaveProperty('question');
    expect(ctaAction('run-blocked', 'o/r#7', { blocker: { type: 'needs-owner', steps: ['x'] } })!.label).toBe('Retry');
  });
});
