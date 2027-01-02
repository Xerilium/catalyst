import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ActResult } from '@xerilium/catalyst-queue/schema';
import { ActionError, type Actions } from '../src/host/actions';
import { withIntents } from '../src/host/intents';

const KEY = 'o/r#7';
function inner(o: { fail?: string; gate?: Promise<void> } = {}) {
  const calls: string[] = [];
  const a = {
    get: () => ({ actions: [], comments: [] }),
    act: async (key: string, body: unknown): Promise<ActResult> => {
      if (!key.includes('#')) throw new ActionError(400, 'That is not a PR.');
      calls.push(`${key} ${(body as { kind: string }).kind}`);
      await o.gate;
      if (o.fail) throw new ActionError(409, o.fail);
      return { key, kind: (body as { kind: ActResult['kind'] }).kind, message: 'Did it.' };
    },
    clearAction: () => undefined, dropLabel: async () => true, setComment: () => ({ key: KEY, text: '', at: '' }), clearComment: () => undefined, subscribe: () => () => undefined, bind: () => undefined,
  } as unknown as Actions;
  return { a, calls };
}
const file = () => join(mkdtempSync(join(tmpdir(), 'reactor-intents-')), 'intents.json');

describe('intent journal', () => {
  // @req FR:reactor/actions/intent.context
  it('says what it works on: the action, and the PR by its friendly name', async () => {
    const { a } = inner({});
    const j = withIntents(a, { file: file(), label: (k) => (k === KEY ? 'Premiere 5' : k) });
    const msg = async (body: object) => (await j.act(KEY, body) as { message: string }).message;
    expect(await msg({ kind: 'approve' })).toBe('Approving Premiere 5.');
    expect(await msg({ kind: 'review' })).toBe('Asking for a review of Premiere 5.');
    expect(await msg({ kind: 'sweep' })).toBe('Asking for a sweep of Premiere 5.');
    expect(await msg({ kind: 'assist' })).toBe('Asking for help with Premiere 5.');
    expect(await msg({ kind: 'live', op: 'add' })).toBe('Adding the Needs live test label to Premiere 5.');
    expect(await msg({ kind: 'priority', op: 'remove' })).toBe('Removing the Priority label from Premiere 5.');
    expect(await msg({ kind: 'blocker', op: 'add', replaces: 'priority' })).toBe('Adding the Blocker label to Premiere 5.');
    expect(await msg({ kind: 'autopilot' })).toBe('Turning on Autopilot for Premiere 5.');
    expect(await msg({ kind: 'refresh' })).toBe('Reading Premiere 5 again.');
    expect(await msg({ kind: 'run-now' })).toBe('Starting the next AI action on Premiere 5.');
    expect(await j.act(KEY, { kind: 'sweep' })).toMatchObject({ pr: KEY, action: 'sweep', state: 'requested', pending: true });
    expect(await msg({ kind: 'mystery' })).toBe('Updating Premiere 5.');
    await j.idle();
  });
  // @req FR:reactor/actions/intent.journal
  // @req FR:reactor/actions/intent
  it('writes the intent to the journal before it does anything, answers at once, and runs from the journal', async () => {
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    const f = file();
    const { a, calls } = inner({ gate });
    let changed = 0;
    const j = withIntents(a, { file: f, id: () => 'i1', onChange: () => { changed++; } });
    const r = await j.act(KEY, { kind: 'approve' });
    expect(r).toMatchObject({ key: KEY, kind: 'approve', pending: true, intent: 'i1' });
    // The journal holds the intent, and the page sees it as pending after a reload.
    expect(JSON.parse(readFileSync(f, 'utf8')).intents).toMatchObject([{ id: 'i1', key: KEY, kind: 'approve', status: expect.stringMatching(/pending|running/) }]);
    expect(j.get().pending).toMatchObject([{ id: 'i1', key: KEY, kind: 'approve' }]);
    release();
    await j.idle();
    expect(calls).toEqual([`${KEY} approve`]);
    expect(j.pending()).toEqual([]);
    expect(changed).toBeGreaterThan(1);
  });
  // @req FR:reactor/actions/intent.pending
  it('keeps a failed intent with its plain cause for the page, and drops it when the owner dismisses it', async () => {
    const { a } = inner({ fail: 'GitHub refused it.' });
    const j = withIntents(a, { file: file(), id: () => 'i2' });
    await j.act(KEY, { kind: 'priority', op: 'add' });
    await j.idle();
    expect(j.pending()).toMatchObject([{ id: 'i2', kind: 'priority', op: 'add', status: 'failed', error: 'GitHub refused it.' }]);
    j.dismiss('i2');
    expect(j.pending()).toEqual([]);
  });
  // @req FR:reactor/actions/intent.journal
  it('runs a local snooze before the answer, so the row changes at once, and refuses a bad request as before', async () => {
    const { a, calls } = inner();
    const j = withIntents(a, { file: file() });
    expect(await j.act(KEY, { kind: 'snooze' })).toMatchObject({ message: 'Did it.' });
    expect(calls).toEqual([`${KEY} snooze`]);
    await expect(j.act('nope', { kind: 'approve' })).rejects.toBeInstanceOf(ActionError);
  });
  // @req FR:reactor/actions/intent.resume
  it('resumes the intents a restart left, skips one that is already done, and runs the rest once', async () => {
    const f = file();
    const first = inner({ gate: new Promise<void>(() => undefined) });
    const j1 = withIntents(first.a, { file: f, id: (() => { let n = 0; return () => `i${++n}`; })() });
    await j1.act(KEY, { kind: 'approve' });
    await j1.act('o/r#8', { kind: 'review' });
    // The host dies here. The new host reads the same journal.
    const second = inner();
    const j2 = withIntents(second.a, { file: f, has: (i) => i.kind === 'review' });
    expect(j2.pending()).toHaveLength(2);
    j2.resume();
    await j2.idle();
    expect(second.calls).toEqual([`${KEY} approve`]);
    expect(j2.pending()).toEqual([]);
  });
});

describe('effect of an intent on the board', () => {
  // @req FR:reactor/actions/label.replace
  it('swaps a flag at once: the replaced one goes with the new one', async () => {
    const { withPending } = await import('../src/host/intents');
    const row = { url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 't', action: 'sweep', reason: '', minutes: 1, collection: 'c', detail: { flags: ['blocker'] } };
    const out = withPending({ v: 1, at: '', user: 'u', rows: [row], stalled: 0, hidden: 0 } as never, [{ id: 'a', key: 'o/r#1', kind: 'priority', op: 'add', replaces: 'blocker', at: '', status: 'running' }]) as { rows: { detail: { flags?: string[] } }[] };
    expect(out.rows[0]!.detail.flags).toEqual(['priority']);
  });
  // @req FR:reactor/actions/intent.effect
  it('shows a flag at once, removes one at once, and marks the row as pending with the failure when it failed', async () => {
    const { withPending } = await import('../src/host/intents');
    const row = (n: number, flags?: string[]) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: 't', action: 'sweep', reason: '', minutes: 1, collection: 'c', detail: { ...(flags ? { flags } : {}) } });
    const list = { v: 1, at: '', user: 'u', rows: [row(1), row(2, ['priority']), row(3)], stalled: 0, hidden: 0 } as never;
    const out = withPending(list, [
      { id: 'a', key: 'o/r#1', kind: 'blocker', op: 'add', at: '', status: 'running' },
      { id: 'b', key: 'o/r#2', kind: 'priority', op: 'remove', at: '', status: 'pending' },
      { id: 'c', key: 'o/r#3', kind: 'stretch', op: 'add', at: '', status: 'failed', error: 'GitHub refused it.' },
    ]) as { rows: { detail: { flags?: string[] }; intents?: unknown[] }[] };
    expect(out.rows[0]).toMatchObject({ detail: { flags: ['blocker'] }, intents: [{ kind: 'blocker', op: 'add', status: 'running' }] });
    expect(out.rows[1]!.detail.flags).toBeUndefined();
    expect(out.rows[2]).toMatchObject({ intents: [{ status: 'failed', error: 'GitHub refused it.' }] });
    expect(out.rows[2]!.detail.flags).toBeUndefined();
    expect(withPending(list, [])).toBe(list);
  });
});
