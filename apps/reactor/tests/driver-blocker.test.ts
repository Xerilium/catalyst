import { describe, expect, it } from 'vitest';
import { ctaAction, createDecisions } from '../src/host/decisions';
import { BLOCKER_MARKER, BLOCKER_NOTE, cloudBlockerNote, parseBlocker } from '../src/host/driver/blocker';
import { GUARD_NOTE } from '../src/host/driver/guard';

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

describe('a wait for another', () => {
  // @req FR:reactor/sweep-driver/run.wait
  it.each([
    ['its own type', { type: 'waiting', steps: ['the CI checks'] }],
    ['an owner step that is only a wait', { type: 'needs-owner', steps: ['Wait for the CI checks on ac68197 to finish and for a reviewer to re-review.'] }],
    ['an unknown with only waits', { type: 'unknown', steps: ['Wait for CI', 'Await the review of another agent'] }],
  ])('is no blocker: %s', (_n, v) => {
    expect(parseBlocker(line(v), BLOCKER_MARKER)).toMatchObject({ type: 'waiting', steps: expect.any(Array) });
  });
  // @req FR:reactor/sweep-driver/run.wait
  it.each([
    ['another step of the owner', ['Wait for CI', 'Sign in to the portal']],
    ['a wait then an act of the owner', ['Wait for CI, then approve the PR']],
    ['a wait for the owner', ['Wait for your approval']],
  ])('stays a blocker with %s', (_n, steps) => {
    expect(parseBlocker(line({ type: 'needs-owner', steps }), BLOCKER_MARKER)!.type).toBe('needs-owner');
  });
  // @req FR:reactor/sweep-driver/run.wait
  it('is told to each run', () => { expect(BLOCKER_NOTE).toContain('"waiting"'); });
});

// @req FR:reactor/sweep-driver/run.wait.wip
describe('a wait for the WIP label', () => {
  it('holds no PR: Reactor removes the label itself', () => {
    expect(parseBlocker(`Done.\n${BLOCKER_MARKER} {"type":"waiting","steps":["Wait for the WIP label to be removed"]}`, BLOCKER_MARKER)).toBeUndefined();
    expect(parseBlocker(`Done.\n${BLOCKER_MARKER} {"type":"waiting","steps":["Wait for the WIP label","Wait for CI"]}`, BLOCKER_MARKER)).toEqual({ type: 'waiting', steps: ['Wait for CI'] });
  });
  it('is told to no run: A run does not run `catalyst pr`', () => {
    expect(GUARD_NOTE).toContain('Do not run `catalyst pr`: Reactor merges after it removes the WIP label.');
  });
});
