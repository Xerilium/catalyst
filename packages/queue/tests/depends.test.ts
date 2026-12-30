import { describe, expect, it, vi } from 'vitest';
import { addDependsOn, removeDependsOn } from '../src/blocked';
import { GitHubWriter } from '../src/write';

const R = 'o/r';

describe('the Depends on line', () => {
  // @req FR:reactor/actions/blocks.line
  // @req FR:reactor/actions/blocks.line.safe
  it('adds one line after the text, in the line style of the body, and only once', () => {
    expect(addDependsOn('', R, 2, 7)).toBe('Depends on #7');
    expect(addDependsOn('Text', R, 2, 7)).toBe('Text\n\nDepends on #7');
    expect(addDependsOn('Text\n', R, 2, 7)).toBe('Text\n\nDepends on #7');
    expect(addDependsOn('a\r\nb', R, 2, 7)).toBe('a\r\nb\r\n\r\nDepends on #7');
    expect(addDependsOn('Blocked by: o/r#7 first', R, 2, 7)).toBe('Blocked by: o/r#7 first');
  });
  // @req FR:reactor/actions/blocks.line.safe
  it('removes only its line, and keeps all other text', () => {
    const body = '## Why\r\nSee #7.\r\n\r\n- [ ] Depends on #7\r\n\r\n## Test\r\n- run\r\n';
    expect(removeDependsOn(body, R, 2, 7)).toEqual({ body: '## Why\r\nSee #7.\r\n\r\n\r\n## Test\r\n- run\r\n', locked: false });
    expect(removeDependsOn('Text\n\nDepends on #7', R, 2, 7).body).toBe('Text\n');
    expect(removeDependsOn('Depends on #5, #7 and #9', R, 2, 7).body).toBe('Depends on #5, #9');
    expect(removeDependsOn('Depends on #71', R, 2, 7).body).toBe('Depends on #71');
    expect(removeDependsOn('Depends on other/x#7', R, 2, 7).body).toBe('Depends on other/x#7');
  });
  // @req FR:reactor/actions/blocks.line.text
  it('does not change a line that has other text', () => {
    const body = 'Depends on #7 for the new API';
    expect(removeDependsOn(body, R, 2, 7)).toEqual({ body, locked: true });
  });
});

type Call = { method: string; path: string; body?: unknown };
const writer = (answer: (c: Call) => { status?: number; json?: unknown }) => {
  const calls: Call[] = [];
  const audit = vi.fn();
  const w = new GitHubWriter('t', async (url, init) => {
    const c: Call = { method: init.method, path: url.replace('https://api.github.com', ''), ...(init.body ? { body: JSON.parse(init.body) as unknown } : {}) };
    calls.push(c);
    const a = answer(c);
    return { ok: (a.status ?? 200) < 300, status: a.status ?? 200, json: async () => a.json ?? {} };
  }, { audit });
  return { w, calls, audit };
};

describe('milestone and dependency writes', () => {
  // @req FR:reactor/actions/milestone.list
  it('sorts milestones by due date, then by version', async () => {
    const { w } = writer(() => ({ json: [{ number: 1, title: 'v10' }, { number: 2, title: 'v2' }, { number: 3, title: 'late', due_on: '2027-03-01T08:00:00Z' }, { number: 4, title: 'soon', due_on: '2027-01-01T08:00:00Z' }] }));
    expect((await w.openMilestones(R)).map((m) => m.title)).toEqual(['soon', 'late', 'v2', 'v10']);
  });
  // @req FR:reactor/actions/milestone.set
  // @req FR:reactor/actions/milestone.create
  it('creates, sets, and removes a milestone', async () => {
    const { w, calls, audit } = writer(() => ({ json: { number: 5, title: 'v3', due_on: '2027-02-01T12:00:00Z' } }));
    expect(await w.createMilestone(R, 'v3', '2027-02-01')).toMatchObject({ number: 5, title: 'v3' });
    await w.setMilestone(R, 2, 5);
    await w.setMilestone(R, 2, null);
    expect(calls).toEqual([
      { method: 'POST', path: '/repos/o/r/milestones', body: { title: 'v3', due_on: '2027-02-01T12:00:00Z' } },
      { method: 'PATCH', path: '/repos/o/r/issues/2', body: { milestone: 5 } },
      { method: 'PATCH', path: '/repos/o/r/issues/2', body: { milestone: null } },
    ]);
    expect(audit).toHaveBeenCalledTimes(3);
  });
  // @req FR:reactor/actions/milestone.create.exists
  it('refuses a taken title in plain words', async () => {
    const { w } = writer(() => ({ status: 422, json: { message: 'Validation Failed' } }));
    await expect(w.createMilestone(R, 'v3')).rejects.toThrow('A milestone named "v3" exists already, or GitHub does not accept the name.');
  });
  // @req FR:reactor/actions/blocks.line.fresh
  it('reads the body again, then writes it once, and writes nothing when there is no change', async () => {
    const { w, calls } = writer((c) => ({ json: c.method === 'GET' ? { body: 'Text' } : {} }));
    expect(await w.editDependsOn(R, 2, [7], [])).toBe(true);
    expect(await w.editDependsOn(R, 2, [], [7])).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PATCH', 'GET']);
    expect(calls[1]).toEqual({ method: 'PATCH', path: '/repos/o/r/pulls/2', body: { body: 'Text\n\nDepends on #7' } });
  });
  // @req FR:reactor/actions/blocks.line
  it('writes every change of one body at once', async () => {
    const { w, calls } = writer((c) => ({ json: c.method === 'GET' ? { body: 'Depends on #5' } : {} }));
    await w.editDependsOn(R, 2, [7, 8], [5]);
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([{ method: 'PATCH', path: '/repos/o/r/pulls/2', body: { body: 'Depends on #7\n\nDepends on #8' } }]);
  });
  // @req FR:reactor/actions/blocks.list
  it('reads every page of the open PRs', async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ number: from + i, title: `t${from + i}`, body: null, head: { ref: 'h', repo: { full_name: R } }, base: { ref: 'main' } }));
    const { w } = writer((c) => ({ json: c.path.endsWith('page=1') ? page(1, 100) : page(101, 1) }));
    expect(await w.openPrs(R)).toHaveLength(101);
  });
});
