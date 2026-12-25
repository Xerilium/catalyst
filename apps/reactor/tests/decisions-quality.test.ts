import { describe, expect, it } from 'vitest';
import { auditDecisions, createDecisions, decisionGate, mend } from '../src/host/decisions';

const bad = { key: 'allytehq/allyte-api#32', kind: 'no-change', tag: 'Nothing changed', ask: 'Decide what API 32 needs', problem: 'Autopilot ran and changed nothing: the label says Attention but nothing blocks it.' };

// @req FR:reactor/decisions/quality
describe('the decision quality gate', () => {
  it('fails a bare token, a state button, no question, and fewer than two verb actions', () => {
    expect(decisionGate({ ...bad, ask: 'escalate', problem: 'escalate', tag: 'escalate' })).toEqual(expect.arrayContaining(['no concrete question', 'no cause with evidence', 'the button text is a state']));
    expect(decisionGate(bad)).toEqual(expect.arrayContaining(['no concrete question', 'the button text is a state', 'fewer than two actions that start with a verb']));
  });
  it('passes a question with evidence and two verb actions', () => {
    expect(decisionGate({ key: 'o/r#1', ask: 'What should happen with API 32, since 2 open threads hold it?', problem: 'Autopilot ran and changed nothing: 2 open threads hold it.', tag: 'Open the 2 open threads', actions: ['Open the 2 open threads', 'Run Assist on it'] })).toEqual([]);
  });
});

// @req FR:reactor/decisions/quality.repair
describe('the repair from facts', () => {
  it('turns the ask into a question, gives two verb actions, and makes the button an action', () => {
    const m = mend({ ...bad } as typeof bad & { actions?: string[] });
    expect(m.ask).toMatch(/^What should happen with API 32, since .*\?$/);
    expect(m.actions).toEqual(['Open the PR', 'Run Assist on it']);
    expect(m.tag).toBe('Open the PR');
    expect(decisionGate(m)).toEqual([]);
  });
  it('mends at raise and keeps the answered state at load', () => {
    const s = createDecisions();
    s.raise({ ...bad, kind: 'no-change', proposal: 'x' } as never);
    expect(decisionGate(s.open('allytehq/allyte-api#32')!)).toEqual([]);
    s.answer('allytehq/allyte-api#32');
    expect(s.list()[0]!.answered).toBe(true);
  });
});

// @req FR:reactor/decisions/quality.audit
describe('the audit', () => {
  it('counts the decisions by kind and lists those that fail', () => {
    const a = auditDecisions([bad as never, { key: 'o/r#2', kind: 'credential', ask: 'Give Reactor access to the package registry?', problem: 'The registry denied access to the package for three installs.', tag: 'Sign in', actions: ['Sign in to GitHub', 'Run Assist on it'] }]);
    expect(a.total).toBe(2);
    expect(a.byKind['no-change']).toEqual({ total: 1, failing: 1 });
    expect(a.byKind.credential).toEqual({ total: 1, failing: 0 });
    expect(a.failing.map((f) => f.key)).toEqual(['allytehq/allyte-api#32']);
  });
});
