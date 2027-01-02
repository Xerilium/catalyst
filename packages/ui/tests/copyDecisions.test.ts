import { describe, expect, it } from 'vitest';
import { EN as S } from '../src/strings';

// @req FR:reactor/decisions/panel.content
describe('copy of the decision panel', () => {
  const keys = Object.keys(S).filter((k) => /^(dq|iv)/.test(k) || /^chat(Allow|Always|Deny)Note$/.test(k) || /^fu(Start|Dismiss)Note$/.test(k));
  it('has short sentences, and none of the words the copy research retires', () => {
    expect(keys.length).toBeGreaterThan(30);
    for (const k of keys) {
      const text = String((S as Record<string, string>)[k]);
      for (const sentence of text.split(/(?<=[.?!])\s+/)) expect(sentence.split(/\s+/).length, `${k}: ${sentence}`).toBeLessThanOrEqual(20);
      expect(text, k).not.toMatch(/\b(doctor|parked|head of|by hand|the agent)\b/i);
    }
  });
});
