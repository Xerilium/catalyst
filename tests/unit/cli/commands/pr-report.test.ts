/**
 * Unit tests for `catalyst pr report`
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { prReportCommand, validateReport } from '../../../../src/cli/commands/pr-report';
import { createProgram } from '../../../../src/cli/index';
import type { PrActDeps } from '../../../../src/cli/commands/pr';

jest.mock('fs', () => {
  const actual = jest.requireActual('fs');
  return { ...actual, renameSync: jest.fn(actual.renameSync) };
});

const HEAD = 'abc1234def5678';
const VIEW = JSON.stringify({ headRefOid: HEAD, url: 'https://github.com/o/r/pull/7' });

function setup(opts: { stored?: Record<string, unknown>; view?: string; fail?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-report-'));
  const reports = path.join(dir, 'sub', 'reports.json');
  if (opts.stored) {
    fs.mkdirSync(path.dirname(reports), { recursive: true });
    fs.writeFileSync(reports, JSON.stringify({ records: opts.stored }));
  }
  const out: string[] = [];
  const calls: string[] = [];
  const deps: PrActDeps = {
    exec: async (file, args) => {
      calls.push([file, ...args].join(' '));
      if (opts.fail) {throw new Error('no such PR');}
      return opts.view ?? VIEW;
    },
    policy: { 'queue.reports-file': reports },
    home: dir,
    print: (l) => out.push(l),
  };
  const input = (rec: unknown): string => {
    const f = path.join(dir, 'in.json');
    fs.writeFileSync(f, typeof rec === 'string' ? rec : JSON.stringify(rec));
    return f;
  };
  const saved = () => JSON.parse(fs.readFileSync(reports, 'utf8')).records as Record<string, Record<string, unknown>>;
  return { deps, out, calls, input, saved, reports, dir };
}

describe('pr report', () => {
  // @req FR:cli-pr-report/report.store.corrupt
  it('does not overwrite a corrupt reports file', async () => {
    const s = setup({ stored: {} });
    fs.writeFileSync(s.reports, '{ not json');
    await expect(prReportCommand('7', { set: s.input({ verdict: 'approve' }) }, s.deps)).rejects.toMatchObject({ code: 'ReportsFileUnreadable' });
    expect(fs.readFileSync(s.reports, 'utf8')).toBe('{ not json');
  });

  // @req FR:cli-pr-report/report.input
  // @req FR:cli-pr-report/report.input.record
  it('saves the record from the --set file under owner/repo#n', async () => {
    const s = setup();
    await prReportCommand('7', { set: s.input({ verdict: 'approve', why: 'Tests pass' }) }, s.deps);
    expect(s.saved()['o/r#7']).toMatchObject({ verdict: 'approve', why: 'Tests pass' });
  });

  // @req FR:cli-pr-report/report.head
  it('binds the record to the current head, not the head in the file', async () => {
    const s = setup();
    await prReportCommand('7', { set: s.input({ verdict: 'changes', headSha: 'deadbee' }) }, s.deps);
    expect(s.saved()['o/r#7']!.headSha).toBe(HEAD);
  });

  // @req FR:cli-pr-report/report.stale
  it('flags a record whose head differs as stale', async () => {
    const s = setup({ stored: { 'o/r#7': { verdict: 'approve', headSha: 'ffffff0' } } });
    await prReportCommand('7', {}, s.deps);
    expect(JSON.parse(s.out[0]!)).toMatchObject({ stale: true });
  });

  // @req FR:cli-pr-report/report.stale
  it('does not flag a record at the current head', async () => {
    const s = setup({ stored: { 'o/r#7': { verdict: 'approve', headSha: HEAD } } });
    await prReportCommand('7', {}, s.deps);
    expect(JSON.parse(s.out[0]!).stale).toBeUndefined();
  });

  // @req FR:cli-pr-report/report.store
  it('creates the file in the policy path, with the queue state field', async () => {
    const s = setup();
    await prReportCommand('7', { set: s.input({ verdict: 'approve' }) }, s.deps);
    expect(fs.existsSync(s.reports)).toBe(true);
    expect(typeof s.saved()['o/r#7']!.state).toBe('string');
  });

  // @req FR:cli-pr-report/report.store
  it('uses ~/.catalyst/pr-reports.json when the policy sets no file', async () => {
    const s = setup();
    s.deps.policy = {};
    await prReportCommand('7', { set: s.input({ verdict: 'approve' }) }, s.deps);
    expect(fs.existsSync(path.join(s.dir, '.catalyst', 'pr-reports.json'))).toBe(true);
  });

  // @req FR:cli-pr-report/report.store.atomic
  it('writes through a temp file and leaves none behind', async () => {
    const s = setup();
    const rename = fs.renameSync as jest.Mock;
    rename.mockClear();
    await prReportCommand('7', { set: s.input({ verdict: 'approve' }) }, s.deps);
    expect(rename).toHaveBeenCalledWith(expect.stringMatching(/\.tmp$/), s.reports);
    expect(fs.readdirSync(path.dirname(s.reports))).toEqual(['reports.json']);
  });

  // @req FR:cli-pr-report/report.store.other
  it('leaves the records of other PRs unchanged', async () => {
    const other = { verdict: 'changes', headSha: '1234567', state: 'x' };
    const s = setup({ stored: { 'o/r#8': other } });
    await prReportCommand('7', { set: s.input({ verdict: 'approve' }) }, s.deps);
    expect(s.saved()['o/r#8']).toEqual(other);
  });

  // @req FR:cli-pr-report/$pr-report
  // @req FR:cli-pr-report/report.words
  it('rejects a field over its word limit', () => {
    const w = (n: number) => Array(n).fill('w').join(' ');
    expect(() => validateReport({ verdict: 'approve', why: w(20) })).toThrow(/why/);
    expect(() => validateReport({ verdict: 'approve', context: w(20) })).toThrow(/context/);
    expect(() => validateReport({ verdict: 'approve', problem: w(20) })).toThrow(/problem/);
    expect(() => validateReport({ verdict: 'approve', proposal: w(20) })).toThrow(/proposal/);
    expect(() => validateReport({ verdict: 'approve', items: ['ok', w(10)] })).toThrow(/items/);
    expect(() => validateReport({ verdict: 'approve', steps: [w(10)] })).toThrow(/steps/);
    expect(() => validateReport({ verdict: 'approve', why: w(19), items: [w(9)], steps: [w(9)] })).not.toThrow();
  });

  // @req FR:cli-pr-report/report.words
  it('does not save a record that exceeds a limit', async () => {
    const s = setup();
    await expect(prReportCommand('7', { set: s.input({ verdict: 'approve', why: Array(25).fill('w').join(' ') }) }, s.deps)).rejects.toMatchObject({ code: 'InvalidInput' });
    expect(fs.existsSync(s.reports)).toBe(false);
  });

  // @req FR:cli-pr-report/report.print
  it('prints the record when --set is absent', async () => {
    const s = setup({ stored: { 'o/r#7': { verdict: 'approve', headSha: HEAD } } });
    await prReportCommand('7', { json: true }, s.deps);
    expect(JSON.parse(s.out[0]!)).toMatchObject({ verdict: 'approve' });
    expect(s.out[0]).not.toContain('\n');
  });

  // @req FR:cli-pr-report/report.print
  it('prints {} when no record exists', async () => {
    const s = setup();
    await prReportCommand('7', {}, s.deps);
    expect(s.out).toEqual(['{}']);
  });

  // @req FR:cli-pr-report/report.exit
  it('fails on a bad number, a bad verdict, bad JSON, a missing file, and an unreadable PR', async () => {
    const s = setup();
    await expect(prReportCommand('x', {}, s.deps)).rejects.toMatchObject({ code: 'InvalidInput' });
    await expect(prReportCommand('7', { set: s.input({ verdict: 'maybe' }) }, s.deps)).rejects.toThrow(/verdict/);
    await expect(prReportCommand('7', { set: s.input('{nope') }, s.deps)).rejects.toMatchObject({ code: 'InvalidInput' });
    await expect(prReportCommand('7', { set: path.join(s.dir, 'missing.json') }, s.deps)).rejects.toMatchObject({ code: 'InvalidInput' });
    const f = setup({ fail: true });
    await expect(prReportCommand('7', {}, f.deps)).rejects.toMatchObject({ code: 'PrReportFailed' });
  });

  // @req FR:cli-pr-report/report.@cli
  it('registers `pr report` and `pr act` as subcommands of the dynamic pr command', () => {
    const pr = createProgram().commands.find((c) => c.name() === 'pr')!;
    expect(pr.commands.map((c) => c.name())).toEqual(expect.arrayContaining(['report', 'act']));
    // The dynamic command keeps its optional PR number.
    expect(pr.registeredArguments.map((a) => a.name())).toContain('pr-number');
    const report = pr.commands.find((c) => c.name() === 'report')!;
    expect(report.options.map((o) => o.long)).toEqual(expect.arrayContaining(['--set', '--json']));
  });
});
