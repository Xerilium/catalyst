import { describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { loopEnd, loopInstruction, openItems, parseLoop } from '../src/host/driver/loop';
import { buildPrompt } from '../src/host/driver/safety';

const row = (detail: Record<string, unknown> = {}) => ({ repo: 'o/r', number: 1, detail: { subject: 'T', ...detail } }) as unknown as QueueRow;

// @req FR:reactor/actions/loop.noask
describe('the prompt of a Loop', () => {
  it('sends the command, the owner comment, and the line that sends every question to the owner', () => {
    const p = buildPrompt({ id: 'a', key: 'o/r#1', kind: 'loop', repoClass: 'catalyst', command: '/catalyst:pr-loop 1', comment: 'Be careful.', at: '' });
    expect(p.split('\n')[0]).toBe('/catalyst:pr-loop 1');
    expect(p).toContain('Be careful.');
    expect(p).toContain(loopInstruction());
    expect(p).toMatch(/Do not use AskUserQuestion/);
    expect(p).toMatch(/REACTOR-QUESTION/);
    expect(p).not.toMatch(/REACTOR-VERDICT/);
  });
  it('adds the loop line to no other kind of run', () => {
    expect(buildPrompt({ id: 'a', key: 'o/r#1', kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 1', at: '' })).not.toContain('REACTOR-LOOP');
  });
});

// @req FR:reactor/actions/loop.autopilot.clean
describe('whether a loop ended clean', () => {
  it('reads the last result line of the report', () => {
    expect(parseLoop('x\nREACTOR-LOOP: clean')).toBe('clean');
    expect(parseLoop('REACTOR-LOOP: `dirty`\n')).toBe('dirty');
    expect(parseLoop('REACTOR-LOOP: nonsense')).toBeUndefined();
    expect(parseLoop(undefined)).toBeUndefined();
  });
  it('names what GitHub still shows open', () => {
    expect(openItems(row({ blockers: { threads: { count: 1 }, checks: [{ name: 'build', state: 'fail' }], conflict: true, changes: ['Ana'] } }))).toEqual(['1 unresolved thread', 'Failing check: build', 'A merge conflict', 'Changes requested by Ana']);
    expect(openItems(row({ ci: 'failing' }))).toEqual(['A check fails']);
    expect(openItems(undefined)).toEqual([]);
  });
  it('is clean only for a done run that says clean, asks nothing, and leaves nothing open', () => {
    expect(loopEnd({ status: 'done', report: 'REACTOR-LOOP: clean', row: row() })).toEqual({ clean: true });
    expect(loopEnd({ status: 'done', report: 'REACTOR-LOOP: clean', row: row({ blockers: { threads: { count: 3 } } }) })).toMatchObject({ clean: false, items: ['3 unresolved threads'] });
    expect(loopEnd({ status: 'done', report: 'REACTOR-QUESTION: Which?\nREACTOR-LOOP: clean', row: row() })).toMatchObject({ clean: false, question: 'Which?' });
    expect(loopEnd({ status: 'done', report: 'Done.', row: row() })).toMatchObject({ clean: false });
    expect(loopEnd({ status: 'failed', error: 'It broke.' })).toMatchObject({ clean: false, why: 'The loop failed: It broke.' });
    expect(loopEnd({ status: 'cancelled', cancelledBy: 'owner' })).toMatchObject({ clean: false, why: 'You stopped the loop.' });
    expect(loopEnd({ status: 'timeout' })).toMatchObject({ clean: false });
  });
});

// @req FR:reactor/actions/loop.timeout
describe('the time limit of a Loop', () => {
  it('is its own setting, longer than the standard limit by default, and reads only a whole number of 5 to 1440', async () => {
    const { loopTimeoutMs } = await import('../src/host/driver/config');
    expect(loopTimeoutMs({})).toBe(120 * 60_000);
    expect(loopTimeoutMs({ 'queue.loop.timeoutMin': '45' })).toBe(45 * 60_000);
    expect(loopTimeoutMs({ 'queue.loop.timeoutMin': '4' })).toBe(120 * 60_000);
    expect(loopTimeoutMs({ 'queue.loop.timeoutMin': '1441' })).toBe(120 * 60_000);
  });
  it('says Timed out after N min as the reason', () => {
    expect(loopEnd({ status: 'timeout', minutes: 45 })).toMatchObject({ clean: false, why: 'Timed out after 45 min.' });
  });
});
