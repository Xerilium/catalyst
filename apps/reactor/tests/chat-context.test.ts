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
    for (const tool of ['mcp__ccd_session_mgmt__send_message', 'SendMessage', 'Task', 'Skill', 'Edit', 'Write', 'WebFetch', 'mcp__reactor__spawn_session', 'mcp__ccd_session__start_session', 'mcp__some__unknown_tool']) {
      expect(contextRefusal(tool, { to: 'local_abc-123' }, a), tool).toMatch(/cannot do that/);
      expect(contextRefusal(tool, { to: 'someone-else' }, a), tool).toMatch(/cannot do that/);
    }
  });
  it('allows the read tools and the page and issue tools, and nothing is refused with no PR attached', () => {
    // ToolSearch only loads a tool: without it Tori cannot reach message_agent, the handoff.
    for (const tool of ['ToolSearch', 'Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'AskUserQuestion', 'mcp__reactor__read_web_page', 'mcp__reactor__file_catalyst_issue']) expect(contextRefusal(tool, {}, a), tool).toBeUndefined();
    expect(contextRefusal('Bash', { command: 'ls' }, undefined)).toBeUndefined();
  });
});

// @req FR:reactor/chat/tori.context.investigate
describe('read-only investigation with a PR attached', () => {
  const a = { repo: 'o/r', number: 7, sessionId: 'local_abc-123', summary: '' };
  const ok = [
    'gh pr view 36 -R allytehq/allyte-api', 'gh pr checks 36', 'gh pr diff 36 | head -50', 'gh pr list -R o/r --state open', 'gh run list -R o/r --limit 5', 'gh run view 123 --log',
    'gh api repos/o/r/pulls/36', "gh api graphql -f query='query { viewer { login } }'", 'gh api repos/o/r/pulls/36 --method GET',
    "gh api graphql -f query='mutation { resolveReviewThread(input:{threadId:\"x\"}){thread{id}} }'",
    'git log --oneline -5', 'git diff main...HEAD', 'git show HEAD', 'git status', 'git branch -a',
    'tail -n 200 ~/.xe/reactor/logs/reactor.log | grep refused', 'cat ~/.xe/reactor/runs.json | jq .', 'ls -la && git status 2>&1',
  ];
  const no = [
    'gh pr merge 36', 'gh pr edit 36 --add-label x', 'gh pr view 1; gh pr merge 1', 'gh api -X POST repos/o/r/issues', 'gh api repos/o/r/issues -f title=x',
    "gh api graphql -f query='mutation { mergePullRequest(input:{pullRequestId:\"x\"}){clientMutationId} }'",
    'git push', 'git commit -m x', 'git checkout main', 'git reset --hard', 'rm -rf x', 'gh pr view 36 > /tmp/x', 'echo hi >> f', 'claude --resume abc -p hi', 'gh pr view $(rm x)', 'sed -i s/a/b/ f', 'find . -delete', 'gh label create x',
  ];
  it('allows read-only shell commands of gh and git and the reads of Reactor logs', () => {
    for (const command of ok) expect(contextRefusal('Bash', { command }, a), command).toBeUndefined();
  });
  it('refuses writes, merges, labels, pushes, redirects and chained or nested writes, and says what to do instead', () => {
    for (const command of no) expect(contextRefusal('Bash', { command }, a), command).toMatch(/cannot do that.*message_agent/);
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
