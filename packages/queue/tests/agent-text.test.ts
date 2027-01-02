import { describe, it, expect } from 'vitest';
import { DEFAULT_POLICY, isAgentText } from '../src/policy';

describe('text an agent wrote', () => {
  // @req FR:reactor/queue/mine.reviewed
  it('is read past hidden markers, and the context comment of Reactor is always one', () => {
    for (const body of ['<!-- reactor-context -->\nanything', '<!-- catalyst -->\n\n🤖 [AI] hi', '⚛️ [Catalyst][Reactor] hi']) expect(isAgentText(body, DEFAULT_POLICY), body).toBe(true);
    for (const body of ['please wait', '<!-- reactor-answer:q1 -->\nwait', 'see <!-- reactor-context -->']) expect(isAgentText(body, DEFAULT_POLICY), body).toBe(false);
  });
});
