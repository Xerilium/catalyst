import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDetector, type DetectInput } from '../src/host/tori/detect';
import { createTori, TOOL_NAMES, type ToriTools } from '../src/host/tori/tori';

const MIN = 60_000;
const T0 = Date.parse('2026-12-24T10:00:00Z');
const input = (o: Partial<DetectInput> = {}): DetectInput => ({ now: T0, items: [], runs: [], running: 0, worklist: 0, freeSlots: 3, ...o });

// @req FR:reactor/tori/detect.kinds
// @req FR:reactor/tori/detect.finding
// @req FR:reactor/tori/detect.close
describe('the detector', () => {
  it('flags a run past its limit, with a stable fingerprint, and closes the finding when the run ends', () => {
    const d = createDetector({ runMs: 45 * MIN });
    const run = { id: 'r1', key: 'o/r#1', startedAt: new Date(T0 - 50 * MIN).toISOString(), status: 'running' };
    const a = d.check(input({ runs: [run] }));
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: 'run-long', severity: 'warning', key: 'o/r#1', fingerprint: 'run-long:o/r#1' });
    expect(a[0]!.evidence.join(' ')).toMatch(/50 min/);
    expect(d.check(input({ runs: [run], now: T0 + MIN }))[0]!.fingerprint).toBe(a[0]!.fingerprint);
    expect(d.check(input({ runs: [] }))).toEqual([]);
  });
  it('flags a stalled queue only after the wait, with free sessions and nothing running', () => {
    const d = createDetector({ stallMs: 3 * MIN });
    const s = (now: number) => input({ now, worklist: 2, running: 0, freeSlots: 2, items: [{ key: 'o/r#2', state: 'waiting', sub: 'update' }] });
    expect(d.check(s(T0))).toEqual([]);
    const f = d.check(s(T0 + 4 * MIN));
    expect(f[0]).toMatchObject({ kind: 'queue-stalled', fingerprint: 'queue-stalled' });
    expect(d.check(input({ now: T0 + 5 * MIN, worklist: 2, running: 1, freeSlots: 2 }))).toEqual([]);
  });
  it('flags a parked PR at once, a long hold, and a resting PR with no closing evidence', () => {
    const d = createDetector({ holdMs: 10 * MIN, restMs: 5 * MIN });
    const items = [{ key: 'o/r#3', state: 'waiting', why: 'parked: the same failure 2 times' }, { key: 'o/r#4', state: 'waiting', why: 'waits for the next look in 9 min' }];
    const f0 = d.check(input({ items, hold: 'The AI is offline' }));
    expect(f0.map((f) => f.kind)).toEqual(['parked']);
    const f1 = d.check(input({ items, hold: 'The AI is offline', now: T0 + 11 * MIN }));
    expect(f1.map((f) => f.kind).sort()).toEqual(['hold-long', 'parked', 'resting']);
  });
});

const rig = (o: { max?: string; autoOn?: boolean; enable?: () => void; started?: () => void; active?: boolean; fix?: string; calls?: unknown[]; budget?: string; items?: DetectInput['items'] } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'tori-'));
  let now = T0;
  let active = o.active ?? true;
  const values: Record<string, string> = { 'tori.fix': o.fix ?? 'true', ...(o.max ? { 'tori.maxTurnsPerDay': o.max } : {}), 'tori.issues.confirm': 'false', ...(o.budget ? { 'tori.maxTurnsPerHour': o.budget } : {}) };
  const asked: { findings: string[]; model?: string }[] = [];
  const used: string[] = [];
  const notices: { fingerprint: string; text: string }[] = [];
  const issues: { title: string; body: string }[] = [];
  const state = { items: o.items ?? [{ key: 'o/r#3', state: 'waiting', why: 'parked: the same failure 2 times' }] as DetectInput['items'] };
  let answers: { tool: string; args?: Record<string, string> }[][] = [[{ tool: 'unpark', args: { key: 'o/r#3' } }]];
  const tools = Object.fromEntries(TOOL_NAMES.map((n) => [n, async (a: Record<string, string>) => { if (n === 'file-issue') { issues.push({ title: a.title ?? '', body: a.body ?? '' }); return { ok: true, message: 'filed' }; } used.push(`${n}:${a?.key ?? a?.id ?? ''}`); return { ok: true, message: `${n} done` }; }])) as ToriTools;
  const tori = createTori({
    file: join(dir, 'tori.json'), now: () => now, values: () => values, active: () => active,
    snapshot: () => input({ now, items: state.items, ...(o.autoOn === undefined ? {} : { autoOn: o.autoOn }), ...(o.autoOn === false ? { worklist: 3 } : {}) }),
    enable: () => { values['tori.fix'] = 'true'; o.enable?.(); }, startAuto: () => o.started?.(),
    ask: async (bundle) => { asked.push({ findings: bundle.findings.map((f) => f.fingerprint), model: bundle.model }); return answers.shift() ?? []; },
    tools, notify: (n) => { notices.push(n); }, log: () => undefined,
  });
  return { tori, asked, used, notices, issues, values, dir, advance: (ms: number) => { now += ms; }, setActive: (on: boolean) => { active = on; }, state, answers: (a: typeof answers) => { answers = a; }, remake: () => createTori({ file: join(dir, 'tori.json'), now: () => now, values: () => values, active: () => active, snapshot: () => input({ now, items: state.items }), ask: async () => [], tools, notify: () => undefined, log: () => undefined }) };
};

// @req FR:reactor/tori/ask.none
// @req FR:reactor/tori/run.sweep
// @req FR:reactor/tori/run.fix
describe('Tori with Auto-sweep off, and with fixing off', () => {
  it('does nothing while Auto-sweep is off or paused', async () => {
    const r = rig({ active: false });
    await r.tori.tick();
    expect(r.asked).toHaveLength(0);
    expect(r.tori.activity()).toEqual([]);
  });
  // @req FR:reactor/tori/activity.log
  it('is off by default: it finds and logs, and asks and acts for nothing', async () => {
    const r = rig({ fix: '' });
    await r.tori.tick();
    expect(r.asked).toHaveLength(0);
    expect(r.tori.status()).toMatchObject({ fixing: false, offer: { text: expect.stringMatching(/Uses AI, only while a sweep runs\. At most 4 checks per hour/) }, copy: 'Uses AI, only while a sweep runs. At most 4 checks per hour.' });
  });
  // @req FR:reactor/tori/run.offer
  it('remembers Not now, and turns the setting on for Turn on', async () => {
    let on = 0;
    const r = rig({ fix: '', enable: () => { on++; } });
    r.tori.answerOffer('not-now');
    expect(r.remake().status().offer).toBeUndefined();
    r.tori.answerOffer('on');
    expect(on).toBe(1);
    expect(r.tori.status().fixing).toBe(true);
  });
  // @req FR:reactor/tori/run.autooff
  it('offers Start Auto-sweep as one finding, and never asks the AI about it', async () => {
    let started = 0;
    const r = rig({ autoOn: false, items: [], started: () => { started++; } });
    await r.tori.tick();
    expect(r.tori.status().findings[0]).toMatchObject({ kind: 'auto-off', evidence: ['Auto-sweep is off with 3 actionable PRs.'] });
    expect(r.tori.status().offers).toHaveLength(1);
    expect(r.asked).toHaveLength(0);
    r.tori.startAuto();
    expect(started).toBe(1);
  });
  // @req FR:reactor/tori/activity.off
  it('logs the finding with Let Tori fix problems off, and acts and asks for nothing', async () => {
    const r = rig({ fix: 'false' });
    await r.tori.tick();
    expect(r.asked).toHaveLength(0);
    expect(r.used).toEqual([]);
    expect(r.tori.activity()[0]).toMatchObject({ what: expect.stringMatching(/parked/), result: 'not done' });
  });
  it('asks no AI call when nothing is stuck', async () => {
    const r = rig({ items: [] });
    await r.tori.tick();
    expect(r.asked).toHaveLength(0);
  });
});

// @req FR:reactor/tori/ask.new
// @req FR:reactor/tori/ask.budget
// @req FR:reactor/tori/activity.log
describe('Tori fixing', () => {
  it('asks once for a new fingerprint on the lean model, runs the tools of the answer, and logs what, why, evidence, and result', async () => {
    const r = rig();
    await r.tori.tick();
    await r.tori.tick();
    expect(r.asked).toHaveLength(1);
    expect(r.asked[0]).toMatchObject({ findings: ['parked:o/r#3'], model: 'haiku' });
    expect(r.used).toEqual(['unpark:o/r#3']);
    expect(r.tori.activity().find((a) => a.kind === 'action')).toMatchObject({ what: 'unpark o/r#3', result: 'unpark done', why: expect.any(String), evidence: expect.any(Array) });
  });
  // @req FR:reactor/tori/tools.never
  // @req FR:reactor/tori/tools.set
  it('refuses a tool outside the set, and logs the refusal', async () => {
    const r = rig();
    r.answers([[{ tool: 'merge', args: { key: 'o/r#3' } }, { tool: 'add-autopilot', args: { key: 'o/r#3' } }]]);
    await r.tori.tick();
    expect(r.used).toEqual([]);
    expect(r.tori.activity().filter((a) => a.result.startsWith('refused'))).toHaveLength(2);
  });
  it('asks at most the budget of turns an hour, and asks again for a new finding when the hour has passed', async () => {
    const r = rig({ budget: '1' });
    r.answers([[{ tool: 'unpark', args: { key: 'o/r#3' } }], []]);
    await r.tori.tick();
    expect(r.asked).toHaveLength(1);
    expect(r.tori.status().budget).toMatchObject({ max: 1, left: 0 });
    r.state.items = [...r.state.items, { key: 'o/r#4', state: 'waiting', why: 'parked: y' }];
    r.advance(MIN);
    await r.tori.tick();
    expect(r.asked).toHaveLength(1);
    r.advance(61 * MIN);
    await r.tori.tick();
    expect(r.asked).toHaveLength(2);
    expect(r.asked[1]!.findings).toEqual(['parked:o/r#4']);
  });
  // @req FR:reactor/tori/tools.ladder
  // @req FR:reactor/tori/activity.notice
  // @req FR:reactor/tori/tools.issue
  it('climbs the ladder for a finding that stays: the same action once, a different one, an anonymized issue, then one notice to the owner', async () => {
    const r = rig();
    r.answers([[{ tool: 'unpark', args: { key: 'o/r#3' } }], [{ tool: 'requeue', args: { key: 'o/r#3' } }]]);
    await r.tori.tick();
    r.advance(11 * MIN); await r.tori.tick();
    expect(r.used).toEqual(['unpark:o/r#3', 'unpark:o/r#3']);
    r.advance(25 * MIN); await r.tori.tick();
    expect(r.used.at(-1)).toBe('requeue:o/r#3');
    r.advance(50 * MIN); await r.tori.tick();
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]!.title + r.issues[0]!.body).not.toMatch(/o\/r|#3/);
    expect(r.notices).toHaveLength(0);
    r.advance(100 * MIN); await r.tori.tick();
    r.advance(100 * MIN); await r.tori.tick();
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0]).toMatchObject({ fingerprint: 'parked:o/r#3' });
    expect(r.notices[0]!.text.split(/[.!?]/).every((s) => s.trim().split(/\s+/).length <= 20)).toBe(true);
  });
  // @req FR:reactor/tori/run.sweep
  it('stops when the sweep pauses, starts again when it resumes, and keeps the log after a restart', async () => {
    const r = rig();
    r.setActive(false);
    await r.tori.tick();
    expect(r.asked).toHaveLength(0);
    r.setActive(true);
    await r.tori.tick();
    expect(r.asked).toHaveLength(1);
    expect(r.remake().activity().length).toBeGreaterThan(0);
  });
});

// @req FR:reactor/tori/rows.cause
// @req FR:reactor/tori/run.status
// @req FR:reactor/tori/ask.cap
describe('The caps', () => {
  it('stops acting at the daily cap, says so once, and shows the turns of 24 hours', async () => {
    const r = rig({ max: '1', budget: '5' });
    await r.tori.tick();
    r.state.items = [...r.state.items, { key: 'o/r#4', state: 'waiting', why: 'parked: y' }];
    r.advance(5 * MIN);
    await r.tori.tick();
    expect(r.asked).toHaveLength(1);
    expect(r.tori.status()).toMatchObject({ turns24h: 1, capped: 'day' });
    expect(r.notices.filter((n) => n.fingerprint === 'cap-day')).toHaveLength(1);
    expect(r.tori.activity().some((a) => a.kind === 'budget' && /daily cap/.test(a.what))).toBe(true);
    r.advance(25 * 60 * MIN);
    await r.tori.tick();
    expect(r.asked).toHaveLength(2);
  });
});

describe('Tori on the rows and the routes', () => {
  it('lists the PR that Tori works on with what she did, and drops it when the cause is gone', async () => {
    const r = rig();
    await r.tori.tick();
    expect(r.tori.status().working['o/r#3']).toMatchObject({ state: 'fixing', what: 'tried unpark' });
    r.state.items = [];
    await r.tori.tick();
    expect(r.tori.status().working).toEqual({});
  });
  it('reports watching when fixing is off', async () => {
    const r = rig({ fix: 'false' });
    await r.tori.tick();
    expect(r.tori.status().working['o/r#3']).toMatchObject({ state: 'watching' });
  });
  it('reads the calls from the text of an answer and ignores the rest', async () => {
    const { callsOf } = await import('../src/host/tori/host');
    expect(callsOf('Sure: [{"tool":"unpark","args":{"key":"o/r#3"}}] done')).toEqual([{ tool: 'unpark', args: { key: 'o/r#3' } }]);
    expect(callsOf('no json')).toEqual([]);
    expect(callsOf('[not json]')).toEqual([]);
  });
});

// @req FR:reactor/tori/run.launch
describe('the launch overrides', () => {
  it('sit over the saved settings, write nothing, and end when the owner changes the setting', async () => {
    const { createLaunch } = await import('../src/host/launch');
    const l = createLaunch({ REACTOR_TORI: 'on', REACTOR_AUTO_SWEEP: 'on' });
    const saved = { 'tori.fix': 'false', 'queue.agent.auto': 'false', 'queue.names': 'x' };
    expect(l.apply(saved)).toMatchObject({ 'tori.fix': 'true', 'queue.agent.auto': 'true', 'queue.names': 'x' });
    expect(saved['tori.fix']).toBe('false');
    expect(l.autoOn()).toBe(true);
    l.changed(['tori.fix']);
    expect(l.apply(saved)['tori.fix']).toBe('false');
    expect(createLaunch({ REACTOR_TORI: 'off' }).apply({ 'tori.fix': 'true' })['tori.fix']).toBe('false');
    expect(createLaunch({}).apply(saved)).toBe(saved);
  });
});

// @req FR:reactor/releases/attention.badge.one
describe('the unread messages of Tori', () => {
  it('counts the notices and issues she left after the last read, and zeroes them on read', () => {
    const r = rig();
    const a = (id: number, kind: string, at: string) => ({ id, at, kind, what: 'x', why: 'y', evidence: [], result: 'z' });
    writeFileSync(join(r.dir, 'tori.json'), JSON.stringify({ activity: [a(1, 'notice', '2026-12-24T09:00:00Z'), a(2, 'issue', '2026-12-24T09:05:00Z'), a(3, 'closed', '2026-12-24T09:06:00Z')], heal: {}, drafts: [], asks: [], seq: 3 }));
    const t = r.remake();
    expect(t.status().unread).toBe(2);
    t.read();
    expect(t.status().unread).toBe(0);
    expect(r.remake().status().unread).toBe(0);
  });
});

// @req FR:reactor/tori/help
describe('help asked by a PR agent', () => {
  it('shows as an FYI in her chat, rejects a bad call, and is the first finding she takes up when she may fix', async () => {
    const r = rig({ items: [] });
    expect(r.tori.help({ pr: 'bad', need: 'x', why: '' }).ok).toBe(false);
    expect(r.tori.help({ pr: 'o/r#32', need: 'Land PR 57 first', why: 'The thread is held until it lands.' }).ok).toBe(true);
    expect(r.tori.help({ pr: 'o/r#32', need: 'Land PR 57 first', why: '' }).message).toBe('Tori has it already.');
    expect(r.tori.status().unread).toBe(1);
    expect(r.tori.activity()[0]).toMatchObject({ kind: 'notice', what: 'Help asked on o/r#32', key: 'o/r#32' });
    r.values['tori.fix'] = 'true';
    await r.tori.tick();
    expect(r.asked[0]!.findings[0]).toBe('help:o/r#32:Land PR 57 first');
    r.tori.helpDone('o/r#32');
    await r.tori.tick();
    expect(r.tori.status().findings.some((f) => f.kind === 'help')).toBe(false);
  });
});

// @req FR:reactor/tori/heal.digest
// @req FR:reactor/tori/heal.issue
describe('a self-run pass end to end', () => {
  // @req FR:reactor/tori/heal.log
  it('finds the stuck PR, asks the AI first, heals it, logs the cause in the catalog, and registers a fix candidate when it comes back three times', async () => {
    const r = rig();
    r.values['tori.issues.confirm'] = 'true';
    const stuck = [{ key: 'o/r#3', state: 'waiting', why: 'parked: the same failure 2 times' }] as DetectInput['items'];
    for (let round = 0; round < 3; round++) {
      r.state.items = stuck;
      r.answers([[{ tool: 'unpark', args: { key: 'o/r#3' } }]]);
      await r.tori.tick();
      // The AI acts before anyone is told: no notice, no issue.
      expect(r.notices).toEqual([]);
      r.state.items = [];
      await r.tori.tick();
      r.advance(61 * MIN);
    }
    expect(r.used).toEqual(['unpark:o/r#3', 'unpark:o/r#3', 'unpark:o/r#3']);
    const catalog = r.tori.healing();
    expect(catalog).toHaveLength(1);
    expect(catalog[0]).toMatchObject({ cause: 'parked', outcome: 'healed', count: 3, remedy: ['unpark'] });
    // A recurring cause becomes one registered fix candidate that waits for the owner, never filed on its own.
    expect(r.tori.drafts()).toHaveLength(1);
    expect(r.tori.drafts()[0]).toMatchObject({ cause: 'parked', status: 'draft' });
    expect(r.issues).toEqual([]);
    expect(r.notices).toEqual([]);
  });
  it('asks nothing and acts for nothing when fixing is off, whatever is stuck', async () => {
    const r = rig({ fix: 'false' });
    await r.tori.tick();
    await r.tori.tick();
    expect(r.asked).toEqual([]);
    expect(r.used).toEqual([]);
    expect(r.tori.status()).toMatchObject({ fixing: false });
  });
});
