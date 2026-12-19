import { describe, expect, it } from 'vitest';
import { main, type CliIo } from '../src/cli';
import type { Fetch } from '../src/github';
import { parseReports } from '../src/reports';

const pr = {
  url: 'https://github.com/o/r/pull/1', number: 1, title: 'Add thing', isDraft: false, createdAt: '2026-11-10T00:00:00Z', updatedAt: 'u', body: '', headRefOid: 'abc1234def', mergeable: 'MERGEABLE',
  repository: { nameWithOwner: 'o/r' }, author: { login: 'me' }, labels: { nodes: [] }, assignees: { nodes: [] }, reviewRequests: { nodes: [] },
  reviews: { nodes: [{ state: 'COMMENTED', body: '🤖 [AI] clean', author: { login: 'me' }, commit: { oid: 'abc1234def' } }] },
  comments: { nodes: [] }, reviewThreads: { nodes: [] }, files: { nodes: [] },
};
const rest = (url: string): unknown => {
  if (url.includes('/search/issues')) return { total_count: 1, items: [{ node_id: 'N1', html_url: pr.url, repository_url: 'https://api.github.com/repos/o/r', number: 1, title: 'Add thing', user: { login: 'me' }, created_at: pr.createdAt, updated_at: 'u', body: '', labels: [], assignees: [], pull_request: {} }] };
  if (url.endsWith('/pulls/1/reviews?per_page=100')) return [{ state: 'COMMENTED', body: '🤖 [AI] clean', user: { login: 'me' }, commit_id: 'abc1234def' }];
  if (url.endsWith('/pulls/1')) return { draft: false, head: { sha: 'abc1234def' }, requested_reviewers: [], mergeable: true };
  if (url.endsWith('/graphql')) return { data: { nodes: [pr] } };
  return url.includes('check-runs') ? { check_runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }] } : url.endsWith('/user') ? { login: 'me' } : {};
};
const fetchOk: Fetch = async (url) => ({ ok: true, status: 200, json: async () => rest(url) });
const io = (o: Partial<CliIo> = {}) => {
  const out: string[] = [], err: string[] = [];
  const base: CliIo = { out: (s) => out.push(s), err: (s) => err.push(s), fetch: fetchOk, env: { GITHUB_TOKEN: 't' }, now: () => new Date('2026-11-12T12:00:00Z'), readFile: () => '{}', searchGapMs: 0, ...o };
  return { io: base, out, err };
};

describe('catalyst-queue queue', () => {
  // @req FR:reactor/queue/list.@cli
  // @req FR:reactor/queue/list.json
  it('prints the list as JSON', async () => {
    const t = io();
    expect(await main(['queue', '--json'], t.io)).toBe(0);
    const list = JSON.parse(t.out.join(''));
    expect(list).toMatchObject({ v: 1, user: 'me' });
    expect(list.rows[0]).toMatchObject({ number: 1, action: 'autopilot' });
  });
  // @req FR:reactor/queue/list.md
  it('prints markdown by default and with --md', async () => {
    const a = io(), b = io();
    await main(['queue'], a.io);
    await main(['queue', '--md'], b.io);
    expect(a.out.join('')).toBe(b.out.join(''));
    expect(a.out.join('')).toContain('[1](https://github.com/o/r/pull/1)');
  });
  // @req FR:reactor/queue/policy.@config
  it('reads policy from --config', async () => {
    const t = io({ readFile: () => JSON.stringify({ 'queue.exclude': 'o/r#1' }) });
    await main(['queue', '--json', '--config', 'p.json'], t.io);
    expect(JSON.parse(t.out.join('')).rows).toEqual([]);
  });
  // @req FR:reactor/queue/list.@cli.config
  it('exits 2 with usage when --config has no file', async () => {
    for (const argv of [['queue', '--config'], ['queue', '--config', '--json']]) {
      const t = io();
      expect(await main(argv, t.io)).toBe(2);
      expect(t.err.join('')).toContain('Usage');
    }
  });
  // @req FR:reactor/queue/list.exit
  it('exits non-zero with a message and no token text when the read fails', async () => {
    const t = io({ fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }), env: { GITHUB_TOKEN: 'SECRET' } });
    expect(await main(['queue'], t.io)).toBe(1);
    expect(t.err.join('')).toContain('GitHub request failed (500).');
    expect(t.err.join('')).not.toContain('SECRET');
  });
  it('exits 2 with usage for anything else', async () => {
    const t = io();
    expect(await main(['merge'], t.io)).toBe(2);
    expect(t.err.join('')).toContain('Usage');
  });
});

describe('parseReports steps', () => {
  // @req FR:reactor/queue/groups.live.steps
  it('keeps a long step whole, with its sub-bullets', () => {
    const steps = [
      'FTK hub, last month: Coverage is 2.5% with the new commitment rules applied to every account in the hub, and the gauge shows the same value as the table below it',
      'FTK hub: 1 billing profile, 5 invoice sections, 28 cost centers appear in the picker, in the order the billing account lists them\n- context: the picker sorts by name',
      '`?app.mode=test`: Both pages and the templates render.',
      'Lint (eslint), typecheck, and affected tests pass (1,581). Traceability links resolve and the check reports no errors for the changed files.',
    ];
    const got = parseReports({ records: { 'o/r#1': { state: 's', owner: 'me', steps } } }).get('https://github.com/o/r/pull/1');
    expect(got?.steps).toEqual(steps);
    expect(got?.steps?.join('')).not.toContain('…');
  });
});

describe('parseReports', () => {
  // @req FR:reactor/queue/mine.state.report
  it('reads records, drops bad ones', () => {
    const m = parseReports({ records: { 'o/r#1': { state: 's', owner: 'me', blocker: { text: 'Pick', threadUrl: 'https://github.com/o/r/pull/1#x' }, headSha: 'ABC1234' }, 'o/r#2': { state: 's', headSha: 'zzz' }, bad: {} } });
    expect([...m.keys()]).toEqual(['https://github.com/o/r/pull/1']);
    expect(m.get('https://github.com/o/r/pull/1')).toMatchObject({ owner: 'me', blocker: 'Pick', headSha: 'abc1234' });
  });
  // @req FR:reactor/queue/rows.agent.source
  it('keeps session links that are https and drops the rest', () => {
    const m = parseReports({ records: { 'o/r#1': { state: 's', sessions: [{ url: 'https://claude.ai/s/1', archived: true }, { url: 'javascript:x' }, { url: 5 }, 'x'] } } });
    expect(m.get('https://github.com/o/r/pull/1')?.sessions).toEqual([{ url: 'https://claude.ai/s/1', archived: true }]);
  });
  it('reads nothing from garbage', () => expect(parseReports('x').size).toBe(0));
});
