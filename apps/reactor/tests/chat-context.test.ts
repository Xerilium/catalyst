import { describe, expect, it } from 'vitest';
import { CONTEXT_CHARS, contextRefusal, summaryOf } from '../src/host/chat/context';
import type { ChatMessage } from '../src/host/chat/types';

const m = (role: ChatMessage['role'], text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: `${Math.random()}`, role, text, ...extra });

// @req FR:reactor/chat/tori.context.summary
describe('the summary of the agent session', () => {
  it('keeps text only, folds tool steps into one counted line, and keeps the last 20 messages', () => {
    const list = [m('owner', 'Why did CI fail?'), m('tool', 'Read a.log', { tool: { name: 'Read' }, result: 'RAW FILE BODY' }), m('tool', 'Bash', { tool: { name: 'Bash' } }), m('agent', 'A flaky test.')];
    const s = summaryOf(list);
    expect(s).toBe('Owner: Why did CI fail?\n(2 tool steps)\nAgent: A flaky test.');
    expect(s).not.toContain('RAW FILE BODY');
    const many = Array.from({ length: 30 }, (_, i) => m('agent', `line ${i}`));
    const t = summaryOf(many);
    expect(t).toContain('line 29');
    expect(t).toContain('line 10');
    expect(t).not.toContain('line 9\n');
  });
  it('removes secrets and caps the text at the newest lines', () => {
    expect(summaryOf([m('agent', 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789 here')])).not.toMatch(/ghp_/);
    const big = summaryOf(Array.from({ length: 20 }, (_, i) => m('agent', `${i} ${'x'.repeat(900)}`)));
    expect(big.length).toBeLessThanOrEqual(CONTEXT_CHARS + 1);
    expect(big).toContain('19 xxx');
  });
});

// @req FR:reactor/chat/tori.context.readonly
describe('the read-only rule', () => {
  const a = { repo: 'o/r', number: 7, sessionId: 'local_abc-123', summary: '' };
  it('refuses a message into the attached session, in a tool or in a shell', () => {
    expect(contextRefusal('mcp__ccd_session_mgmt__send_message', { to: 'local_abc-123', message: 'hi' }, a)).toMatch(/MUST NOT/);
    expect(contextRefusal('SendMessage', { to: 'local_abc-123' }, a)).toMatch(/MUST NOT/);
    expect(contextRefusal('Bash', { command: 'claude --resume local_abc-123 -p "hi"' }, a)).toMatch(/MUST NOT/);
  });
  it('allows other sessions and nothing when no PR is attached', () => {
    expect(contextRefusal('SendMessage', { to: 'local_other' }, a)).toBeUndefined();
    expect(contextRefusal('SendMessage', { to: 'local_abc-123' }, undefined)).toBeUndefined();
    expect(contextRefusal('Read', { file_path: '/x' }, a)).toBeUndefined();
  });
});
