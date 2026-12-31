/**
 * Unit tests for `catalyst pr act`
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { prActCommand, type PrActDeps } from '../../../../src/cli/commands/pr';
import { CatalystError } from '../../../../src/core/errors';

const HEAD = 'abc1234def5678';
const VIEW = JSON.stringify({ headRefOid: HEAD, url: 'https://github.com/o/r/pull/7', labels: [] });

interface Setup { calls: string[]; deps: PrActDeps; dir: string; out: string[] }

function setup(opts: { view?: string; report?: unknown; policy?: Record<string, string>; fail?: (cmd: string) => boolean; checks?: string } = {}): Setup {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-act-'));
  const reports = path.join(dir, 'reports.json');
  if (opts.report !== undefined) fs.writeFileSync(reports, JSON.stringify({ records: { 'o/r#7': opts.report } }));
  const calls: string[] = [];
  const out: string[] = [];
  const deps: PrActDeps = {
    exec: async (file, args) => {
      const cmd = [file, ...args].join(' ');
      calls.push(cmd);
      if (opts.fail?.(cmd)) throw new Error(`failed: ${cmd}`);
      if (cmd.startsWith('gh pr view')) return opts.view ?? VIEW;
      if (cmd.startsWith('gh pr checks')) return opts.checks ?? '[]';
      return '';
    },
    policy: { 'queue.reports-file': reports, ...opts.policy },
    home: dir,
    print: (l) => out.push(l),
  };
  return { calls, deps, dir, out };
}

const report = (o: Record<string, unknown> = {}) => ({ state: 's', verdict: 'approve', headSha: HEAD, ...o });

describe('pr act', () => {
  // @req FR:cli-pr-actions/run.input
  it('rejects an unknown action and a bad number', async () => {
    const s = setup();
    await expect(prActCommand('7', 'merge', {}, s.deps)).rejects.toMatchObject({ code: 'InvalidInput' });
    await expect(prActCommand('x', 'done', {}, s.deps)).rejects.toMatchObject({ code: 'InvalidInput' });
  });

  // @req FR:cli-pr-actions/run.approve
  // @req FR:cli-pr-actions/run.output
  it('approves after the gates and prints one line', async () => {
    const s = setup({ report: report() });
    await prActCommand('7', 'approve', {}, s.deps);
    expect(s.calls).toContain('gh pr review 7 --approve');
    expect(s.out).toEqual(['o/r#7 approve: ok']);
  });

  // @req FR:cli-pr-actions/run.output
  it('prints JSON with --json', async () => {
    const s = setup({ report: report() });
    await prActCommand('7', 'approve', { json: true }, s.deps);
    expect(JSON.parse(s.out[0]!)).toEqual({ pr: 'o/r#7', action: 'approve', ok: true });
  });

  // @req FR:cli-pr-actions/run.gate.head
  it('stops when the report head is not the PR head', async () => {
    const s = setup({ report: report({ headSha: 'ffffff0' }) });
    await expect(prActCommand('7', 'approve', {}, s.deps)).rejects.toThrow(/stale/i);
    expect(s.calls.some((c) => c.includes('--approve'))).toBe(false);
  });

  // @req FR:cli-pr-actions/run.gate.report
  it('stops an approve with no report', async () => {
    const s = setup();
    await expect(prActCommand('7', 'approve', {}, s.deps)).rejects.toThrow(/report/i);
  });

  // @req FR:cli-pr-actions/run.gate.verdict
  it('stops an approve unless the verdict is approve', async () => {
    const s = setup({ report: report({ verdict: 'changes' }) });
    await expect(prActCommand('7', 'approve', {}, s.deps)).rejects.toThrow(/verdict/i);
  });

  // @req FR:cli-pr-actions/run.gate.checks
  it('stops an approve when a required check fails', async () => {
    const s = setup({ report: report(), checks: JSON.stringify([{ name: 'ci', bucket: 'fail' }]) });
    await expect(prActCommand('7', 'approve', {}, s.deps)).rejects.toThrow(/check/i);
    expect(s.calls.some((c) => c.includes('--approve'))).toBe(false);
  });

  // @req FR:cli-pr-actions/run.gate.checks
  it('treats no required checks as passing', async () => {
    const s = setup({ report: report() });
    await prActCommand('7', 'approve', {}, s.deps);
    expect(s.calls).toContain('gh pr review 7 --approve');
  });

  // @req FR:cli-pr-actions/run.gate.focus
  it('refuses autopilot in a focus repo', async () => {
    const s = setup({ report: report(), policy: { 'queue.focus': 'x/y, O/R' } });
    await expect(prActCommand('7', 'autopilot', {}, s.deps)).rejects.toThrow(/focus/i);
    expect(s.calls.some((c) => c.includes('--add-label'))).toBe(false);
  });

  // @req FR:cli-pr-actions/run.autopilot
  // @req FR:cli-pr-actions/run.sweep
  // @req FR:cli-pr-actions/run.review
  // @req FR:cli-pr-actions/run.agent
  it.each([
    ['autopilot', '/catalyst:pr-sweep 7'],
    ['sweep', '/catalyst:pr-sweep 7'],
    ['review', '/catalyst:pr-review 7'],
  ])('fails %s before any change and names the agent command', async (action, command) => {
    const s = setup({ report: report() });
    const e = await prActCommand('7', action, {}, s.deps).catch((x) => x);
    expect(e).toBeInstanceOf(CatalystError);
    expect(e.guidance).toContain(command);
    expect(s.calls.every((c) => c.startsWith('gh pr view'))).toBe(true);
    expect(s.out).toEqual([]);
  });

  // @req FR:cli-pr-actions/run.gate.checks
  it.each([
    "no required checks reported on the 'x' branch",
    "no checks reported on the 'x' branch",
  ])('approves when gh says: %s', async (message) => {
    const s = setup({ report: report() });
    const exec = s.deps.exec;
    s.deps.exec = async (f, a) => { if (a[1] === 'checks') throw new Error(message); return exec(f, a); };
    await prActCommand('7', 'approve', {}, s.deps);
    expect(s.calls).toContain('gh pr review 7 --approve');
  });

  // @req FR:cli-pr-actions/run.gate.checks
  it('stops an approve when the checks cannot be read', async () => {
    const s = setup({ report: report(), fail: (c) => c.startsWith('gh pr checks') });
    await expect(prActCommand('7', 'approve', {}, s.deps)).rejects.toMatchObject({ code: 'PrActionFailed' });
    expect(s.calls.some((c) => c.includes('--approve'))).toBe(false);
  });

  // @req FR:cli-pr-report/report.store.corrupt
  it('stops on a corrupt reports file and leaves it as it is', async () => {
    const s = setup();
    const file = s.deps.policy['queue.reports-file']!;
    fs.writeFileSync(file, '{ not json');
    await expect(prActCommand('7', 'done', {}, s.deps)).rejects.toMatchObject({ code: 'ReportsFileUnreadable' });
    expect(fs.readFileSync(file, 'utf8')).toBe('{ not json');
  });

  // @req FR:cli-pr-actions/run.done
  it('drops a stale report on done', async () => {
    const s = setup({ report: report({ headSha: 'ffffff0' }) });
    await prActCommand('7', 'done', {}, s.deps);
    expect(JSON.parse(fs.readFileSync(s.deps.policy['queue.reports-file']!, 'utf8')).records).toEqual({});
  });

  // @req FR:cli-pr-actions/run.done
  it('keeps a current report on done', async () => {
    const s = setup({ report: report() });
    await prActCommand('7', 'done', {}, s.deps);
    expect(Object.keys(JSON.parse(fs.readFileSync(s.deps.policy['queue.reports-file']!, 'utf8')).records)).toEqual(['o/r#7']);
  });

  // @req FR:cli-pr-actions/run.merge
  it('never merges', async () => {
    for (const a of ['done', 'review', 'approve', 'autopilot', 'sweep']) {
      const s = setup({ report: report() });
      await prActCommand('7', a, {}, s.deps).catch(() => undefined);
      expect(s.calls.some((c) => /merge/.test(c.replace('merge-pull-request', '')))).toBe(false);
    }
  });

  // @req FR:cli-pr-actions/run.exit
  it('throws a CatalystError when a step fails', async () => {
    const s = setup({ report: report(), fail: (c) => c.includes('--approve') });
    const e = await prActCommand('7', 'approve', {}, s.deps).catch((x) => x);
    expect(e).toBeInstanceOf(CatalystError);
    expect(e.code).toBe('PrActionFailed');
  });

  // @req FR:cli-pr-actions/run.exit
  it('throws when the PR cannot be read', async () => {
    const s = setup({ fail: (c) => c.startsWith('gh pr view') });
    await expect(prActCommand('7', 'sweep', {}, s.deps)).rejects.toMatchObject({ code: 'PrActionFailed' });
  });
});
