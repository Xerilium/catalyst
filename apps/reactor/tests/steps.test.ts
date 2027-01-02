import { describe, expect, it } from 'vitest';
import { createSteps, parseSteps, stepsTask } from '../src/host/driver/steps';

describe('derived live test steps', () => {
  // @req FR:reactor/sweep-driver/live.steps.derive
  it('reads the last JSON line of the answer as steps or as the reason for none, and nothing else', () => {
    expect(parseSteps('Looked at it.\n{"steps":["Open the page"," Click Save ","",3]}')).toEqual({ steps: ['Open the page', 'Click Save'] });
    expect(parseSteps('{"none":"Only a test file changed."}')).toEqual({ none: 'Only a test file changed.' });
    expect(parseSteps('{"steps":[]}\nno json at the end')).toBeUndefined();
    expect(parseSteps('plain text')).toBeUndefined();
    expect(parseSteps(undefined)).toBeUndefined();
    expect(stepsTask()).toContain('Do not change the PR');
  });
  // @req FR:reactor/sweep-driver/live.steps.shape
  it('keeps each step whole as markdown with its sub-bullets, and reads a step given as an object with notes', () => {
    const long = 'Open the billing page and check that the total shows the new tax line for a US account';
    const r = parseSteps(`{"steps":["Open the page\\n- Use a US account\\n- Sign in first",{"step":"Check the total","notes":["Tax shows on its own line"]},"${long}"]}`);
    expect(r).toEqual({ steps: ['Open the page\n- Use a US account\n- Sign in first', 'Check the total\n- Tax shows on its own line', long] });
    expect(stepsTask()).toContain('sub-bullet');
  });
  it('keeps what it learned, asks once per PR, and tells the subscribers', () => {
    const s = createSteps();
    let n = 0;
    s.subscribe(() => { n++; });
    s.want('o/r#1'); s.want('O/R#1');
    expect(s.wanting()).toEqual(['o/r#1']);
    s.put('o/r#1', { steps: ['a'] });
    expect(s.wanting()).toEqual([]);
    expect(s.get('O/r#1')).toMatchObject({ steps: ['a'] });
    expect(n).toBe(1);
    s.want('o/r#1');
    expect(s.wanting()).toEqual([]);
  });
});
