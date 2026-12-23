import { describe, expect, it } from 'vitest';
import { permSet, permAnswer } from '../src/actionSets';

// @req FR:reactor/decisions/structured.actions.chat
describe('chat permission as a set', () => {
  it('has Allow, Allow always for this session, and Deny, and maps the answer to the decision of the chat', () => {
    const s = permSet({ id: 'p1', tool: 'Bash', target: 'ls' });
    expect(s.action).toBe('chat');
    expect(s.questions[0]!.options.map((o) => o.label)).toEqual(['Allow', 'Allow always for this session', 'Deny']);
    expect(permAnswer(s, [{ question: 'q1', options: ['Allow always for this session'] }])).toBe('always');
    expect(permAnswer(s, [{ question: 'q1', options: ['Deny'] }])).toBe('deny');
    expect(permAnswer(s, [{ question: 'q1', options: ['Allow'] }])).toBe('allow');
  });
});
