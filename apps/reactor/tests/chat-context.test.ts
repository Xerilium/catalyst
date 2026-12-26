import { describe, expect, it } from 'vitest';
import { CONTEXT_CHARS, contextBlock, contextRefusal, summaryOf } from '../src/host/chat/context';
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
  it('refuses every tool that could reach a session, by its id or not', () => {
    for (const tool of ['mcp__ccd_session_mgmt__send_message', 'SendMessage', 'Bash', 'Task', 'Skill', 'Edit', 'Write', 'WebFetch', 'mcp__reactor__spawn_session', 'mcp__ccd_session__start_session', 'mcp__some__unknown_tool']) {
      expect(contextRefusal(tool, { to: 'local_abc-123' }, a), tool).toMatch(/reads and answers only/);
      expect(contextRefusal(tool, { to: 'someone-else' }, a), tool).toMatch(/reads and answers only/);
    }
  });
  it('allows the read tools and the page and issue tools, and nothing is refused with no PR attached', () => {
    for (const tool of ['Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'AskUserQuestion', 'mcp__reactor__read_web_page', 'mcp__reactor__file_catalyst_issue']) expect(contextRefusal(tool, {}, a), tool).toBeUndefined();
    expect(contextRefusal('Bash', { command: 'ls' }, undefined)).toBeUndefined();
  });
});

// @req FR:reactor/chat/tori.context.block
describe('the block of a turn', () => {
  it('names the PR key and the session id, holds the summary, and says it is read only', () => {
    const b = contextBlock({ repo: 'o/r', number: 7, sessionId: 'sess-1', summary: 'Agent: done' });
    expect(b).toContain('o/r#7');
    expect(b).toContain('sess-1');
    expect(b).toContain('Agent: done');
    expect(b).toMatch(/read-only/);
    expect(b).toMatch(/Never send a message into that agent session/);
  });
  it('says there are no messages yet when the summary is empty', () => {
    expect(contextBlock({ repo: 'o/r', number: 7, summary: '' })).toContain('(no messages yet)');
  });
});
