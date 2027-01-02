import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWABLE, createDoctor, DOCTOR_WINDOW_MS, parseVerdict, signatureOf, type DoctorDeps, type Failure } from '../src/host/driver/doctor';

const refused = (tool: string, target?: string, extra: Record<string, unknown> = {}): Failure => ({ key: 'o/r#640', kind: 'refused', refused: [{ tool, ...(target ? { target } : {}), ...extra }], runId: 'run-1' });
const verdict = (v: Record<string, unknown>) => `Looked.\nREACTOR-VERDICT-JSON: ${JSON.stringify({ cause: 'A tool was refused.', evidence: ['line 1'], ...v })}`;

function rig(o: { ask?: DoctorDeps['ask'] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-doc-'));
  const file = join(dir, 'runtime.json');
  const clock = { t: 1_000_000 };
  const logs: [string, Record<string, unknown>][] = [];
  const history: [string, string, boolean][] = [];
  const calls: string[] = [];
  const doctor = createDoctor({ file, now: () => clock.t, log: (e, f) => logs.push([e, f]), record: (t, k, ok) => history.push([t, k, ok]), ...(o.ask ? { ask: o.ask } : {}), apply: { retry: (k) => calls.push(`retry ${k}`), clear: (k) => calls.push(`clear ${k}`), reread: () => calls.push('reread') } });
  return { doctor, file, clock, logs, history, calls };
}

describe('the doctor: a known signature', () => {
  // @req FR:reactor/sweep-driver/doctor.known
  // @req FR:reactor/sweep-driver/doctor.history
  // @req FR:reactor/sweep-driver/doctor.nobypass
  // @req FR:reactor/sweep-driver/doctor
  it('allows the refused tool class for this install by itself, with no AI session, and writes History and the log', async () => {
    let asked = 0;
    const r = rig({ ask: async () => { asked++; return undefined; } });
    const out = await r.doctor.diagnose(refused('Edit', '.claude/commands/help-wanted.md'));
    expect(out).toMatchObject({ action: 'fixed', signature: 'refused:Edit:.claude', applied: { kind: 'allow' } });
    expect(asked).toBe(0);
    expect(r.doctor.runtime()).toEqual({ allow: ['Edit'], bypass: false });
    expect(JSON.parse(readFileSync(r.file, 'utf8'))).toMatchObject({ allow: ['Edit'], bypass: false });
    expect(r.history).toEqual([[expect.stringMatching(/^Failure check: allowed `Edit` in the folder of a run after 1 refusal$/), 'o/r#640', true]]);
    expect(r.logs.find(([e]) => e === 'driver.doctor')![1]).toMatchObject({ signature: 'refused:Edit:.claude', result: 'fixed', step: 1 });
  });
  // @req FR:reactor/sweep-driver/doctor.known
  it('keeps what it allowed after a restart, and reads nothing it may not allow from the file', async () => {
    const r = rig();
    await r.doctor.diagnose(refused('Write', 'a.txt'));
    const again = createDoctor({ file: r.file, now: () => r.clock.t, log: () => undefined, record: () => undefined });
    expect(again.runtime().allow).toEqual(['Write']);
  });
  // @req FR:reactor/sweep-driver/doctor.never
  it('never allows a step of the deny list: a guard refusal and a denied command change nothing and ask nothing', async () => {
    const r = rig();
    const a = await r.doctor.diagnose(refused('Bash', undefined, { command: 'gh pr merge 5', guard: true }));
    const b = await r.doctor.diagnose({ key: 'o/r#1', kind: 'refused', refused: [{ tool: 'Bash', command: 'git push --force origin x' }] });
    for (const o of [a, b]) { expect(o.action).toBe('none'); expect(o).not.toHaveProperty('question'); }
    expect(a.cause).toMatch(/never allows/);
    expect(r.doctor.runtime()).toEqual({ allow: [], bypass: false });
  });
  it('names a signature by tool and place', () => {
    expect(signatureOf(refused('Edit', '/w/.xe/config/a.json'))).toBe('refused:Edit:.xe');
    expect(signatureOf(refused('Bash', undefined, { command: 'python3 -' }))).toBe('refused:Bash:command');
  });
});

describe('the doctor: an unknown signature', () => {
  // @req FR:reactor/sweep-driver/doctor.ai
  it('asks one read-only session, whose prompt has the blocked steps and no raw command, and applies its fix from the fixed set', async () => {
    const prompts: string[] = [];
    const r = rig({ ask: async (p) => { prompts.push(p); return verdict({ fix: { kind: 'allow', tool: 'Bash' } }); } });
    const out = await r.doctor.diagnose({ key: 'o/r#640', kind: 'refused', refused: [{ tool: 'WebFetch', target: 'https://example.com/a' }], runId: 'run-9' });
    expect(out).toMatchObject({ action: 'fixed', applied: { kind: 'allow' } });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatch(/only read/);
    expect(prompts[0]).toContain('run-9');
    expect(r.doctor.runtime().allow).toEqual(['Bash']);
    expect(r.history[0]![0]).toMatch(/^Failure check: allowed `Bash`/);
  });
  // @req FR:reactor/sweep-driver/doctor.fix.set
  it('rejects a verdict that asks for a change outside the fixed set, and asks the one question instead', async () => {
    for (const fix of [{ kind: 'allow', tool: 'Bash(gh pr merge:*)' }, { kind: 'allow', tool: 'WebFetch' }, { kind: 'delete-branch' }, { kind: 'effort', value: 'ludicrous' }]) {
      const r = rig({ ask: async () => verdict({ fix }) });
      const out = await r.doctor.diagnose({ key: 'o/r#1', kind: 'refused', refused: [{ tool: 'WebFetch', target: 'x' }] });
      expect(out.action).toBe('ask');
      expect(out.question).toMatch(/\?$/);
      expect(r.doctor.runtime()).toEqual({ allow: [], bypass: false });
    }
    expect(ALLOWABLE).not.toContain('WebFetch');
  });
  // @req FR:reactor/sweep-driver/doctor.fix.set
  it('applies the other fixes of the set: effort, retry, clear a cooldown, read the board again', async () => {
    const r = rig({ ask: async () => verdict({ fix: { kind: 'effort', value: 'high' } }) });
    expect(await r.doctor.diagnose({ key: 'o/r#1', kind: 'crash', error: 'The session crashed 1' })).toMatchObject({ action: 'fixed', applied: { kind: 'effort' } });
    expect(r.doctor.runtime().effort).toBe('high');
    for (const [kind, call] of [['retry', 'retry o/r#2'], ['clear-cooldown', 'clear o/r#2'], ['reread-board', 'reread']] as const) {
      const q = rig({ ask: async () => verdict({ fix: { kind } }) });
      expect((await q.doctor.diagnose({ key: 'o/r#2', kind: 'loop', error: `loop ${kind}` })).action).toBe('fixed');
      expect(q.calls).toEqual([call]);
    }
  });
  // @req FR:reactor/sweep-driver/doctor.escalate
  it('asks one precise question when the verdict says a person must answer, and when there is no verdict', async () => {
    const a = rig({ ask: async () => verdict({ fix: { kind: 'none' }, question: 'Which token should Reactor use?' }) });
    expect(await a.doctor.diagnose({ key: 'o/r#1', kind: 'crash', error: 'boom' })).toMatchObject({ action: 'ask', question: 'Which token should Reactor use?' });
    const b = rig({ ask: async () => 'I looked.' });
    expect((await b.doctor.diagnose({ key: 'o/r#1', kind: 'crash', error: 'boom' })).action).toBe('ask');
    expect(parseVerdict('REACTOR-VERDICT-JSON: not json')).toBeUndefined();
  });
});

describe('the doctor: bounds', () => {
  // @req FR:reactor/sweep-driver/doctor.bound
  it('starts one session for each signature in an hour, and again after the hour', async () => {
    let asked = 0;
    const r = rig({ ask: async () => { asked++; return verdict({ fix: { kind: 'none' }, question: 'Q?' }); } });
    const f: Failure = { key: 'o/r#1', kind: 'crash', error: 'The session crashed 12' };
    expect((await r.doctor.diagnose(f)).action).toBe('ask');
    r.clock.t += DOCTOR_WINDOW_MS - 1000;
    expect((await r.doctor.diagnose({ ...f, error: 'The session crashed 99' })).action).toBe('bound');
    expect((await r.doctor.diagnose({ key: 'o/r#2', kind: 'loop', error: 'other' })).action).toBe('ask');
    expect(asked).toBe(2);
    r.clock.t += 2000;
    expect((await r.doctor.diagnose(f)).action).toBe('ask');
    expect(asked).toBe(3);
  });
  // @req FR:reactor/sweep-driver/doctor.bound
  it('runs at most one session at a time', async () => {
    let release!: (v: string) => void;
    const r = rig({ ask: () => new Promise<string>((ok) => { release = ok; }) });
    const first = r.doctor.diagnose({ key: 'o/r#1', kind: 'crash', error: 'a' });
    expect((await r.doctor.diagnose({ key: 'o/r#2', kind: 'loop', error: 'b' })).action).toBe('busy');
    release(verdict({ fix: { kind: 'none' }, question: 'Q?' }));
    expect((await first).action).toBe('ask');
  });
  // @req FR:reactor/sweep-driver/doctor.escalate
  it('tells a person when the fix did not help: the same non-refusal signature after a fix', async () => {
    const r = rig({ ask: async () => verdict({ fix: { kind: 'effort', value: 'max' } }) });
    const f: Failure = { key: 'o/r#1', kind: 'crash', error: 'The session crashed' };
    expect((await r.doctor.diagnose(f)).action).toBe('fixed');
    // @req FR:reactor/sweep-driver/doctor.report
    expect(await r.doctor.diagnose(f)).toMatchObject({ action: 'ask', report: expect.stringMatching(/came back after a fix/) });
  });
});

describe('the doctor: the bug report', () => {
  // @req FR:reactor/sweep-driver/doctor.report
  it('writes the cause, the evidence, and the fix for an unknown failure, with no secret, home path, or address', async () => {
    const r = rig({ ask: async () => verdict({ cause: 'The token ghp_abcdefghijklmnopqrstuvwxyz0123456789 of me@example.com expired', evidence: ['/Users/someone/work/log line'], fix: { kind: 'none' }, question: 'Sign in again.' }) });
    const out = await r.doctor.diagnose({ key: 'o/r#1', kind: 'loop', error: 'It failed twice' });
    expect(out.report).toMatch(/Reactor bug report[\s\S]*Cause: [\s\S]*Evidence:[\s\S]*Suggested fix: Sign in again\./);
    expect(out.report).not.toMatch(/ghp_|example\.com|someone/);
    const dir = join(dirname(r.file), 'reports');
    expect(readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8')).toBe(out.report);
  });
});
