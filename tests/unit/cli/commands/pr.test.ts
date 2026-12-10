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
    env: { CATALYST_PR_REPORTS: reports },
    policy: opts.policy ?? {},
    home: dir,
    print: (l) => out.push(l),
    self: ['node', 'catalyst'],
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
  it('adds the Autopilot label and then sweeps', async () => {
    const s = setup({ report: report() });
    await prActCommand('7', 'autopilot', {}, s.deps);
    const label = s.calls.findIndex((c) => c.startsWith('gh pr edit 7 --add-label'));
    const sweep = s.calls.findIndex((c) => c.includes('run sweep-pull-requests'));
    expect(label).toBeGreaterThanOrEqual(0);
    expect(sweep).toBeGreaterThan(label);
    expect(s.calls[label]).toContain('Status: 🤖 Autopilot');
  });

  // @req FR:cli-pr-actions/run.autopilot
  it('takes the Autopilot label from the policy', async () => {
    const s = setup({ report: report(), policy: { 'queue.label.autopilot': 'Auto' } });
    await prActCommand('7', 'autopilot', {}, s.deps);
    expect(s.calls).toContain('gh pr edit 7 --add-label Auto');
  });

  // @req FR:cli-pr-actions/run.sweep
  it('runs the sweep for one PR', async () => {
    const s = setup();
    await prActCommand('7', 'sweep', {}, s.deps);
    expect(s.calls).toContain('node catalyst run sweep-pull-requests --input pr-numbers=7');
  });

  // @req FR:cli-pr-actions/run.review
  it('runs the PR review', async () => {
    const s = setup();
    await prActCommand('7', 'review', {}, s.deps);
    expect(s.calls).toContain('node catalyst run review-pull-request --input pr-number=7');
  });

  // @req FR:cli-pr-actions/run.done
  it('drops a stale report on done', async () => {
    const s = setup({ report: report({ headSha: 'ffffff0' }) });
    await prActCommand('7', 'done', {}, s.deps);
    expect(JSON.parse(fs.readFileSync(s.deps.env.CATALYST_PR_REPORTS!, 'utf8')).records).toEqual({});
  });

  // @req FR:cli-pr-actions/run.done
  it('keeps a current report on done', async () => {
    const s = setup({ report: report() });
    await prActCommand('7', 'done', {}, s.deps);
    expect(Object.keys(JSON.parse(fs.readFileSync(s.deps.env.CATALYST_PR_REPORTS!, 'utf8')).records)).toEqual(['o/r#7']);
  });

  // @req FR:cli-pr-actions/run.merge
  it('never merges', async () => {
    for (const a of ['done', 'review', 'approve', 'autopilot', 'sweep']) {
      const s = setup({ report: report() });
      await prActCommand('7', a, {}, s.deps);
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
