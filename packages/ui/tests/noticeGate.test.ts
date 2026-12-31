import { describe, expect, it, vi } from 'vitest';
import { createNoticeGate } from '../src/noticeGate';
import { prNoticeKey } from '../src/actionNotice';
import type { NoticeInput } from '../src/notify';

/**
 * The one gate of the notices that follow an action: none for a success inside Focus, one grouped notice for a burst outside it, and every failure kept.
 * @req FR:reactor/board-page/notify.burst
 */
function rig(inFocus: boolean) {
  let t = 1_000_000;
  const shown = new Map<string, NoticeInput>();
  const notify = vi.fn((n: NoticeInput) => { shown.set(n.key ?? `anon${shown.size}`, n); });
  const clear = vi.fn((k: string) => { shown.delete(k); });
  const gate = createNoticeGate({ inFocus: () => inFocus, notify, clear, now: () => t });
  const say = (i: number, kind: NoticeInput['kind'], action = 'Autopilot', text = `FH ${i}: ${action} requested`) => gate.speak({ action, rowKey: `acme/app#${i}`, input: { text, kind, key: prNoticeKey(`acme/app#${i}`) } });
  return { shown, notify, say, tick: (ms: number) => { t += ms; } };
}

describe('the notices of a burst of actions', () => {
  // @req FR:reactor/board-page/notify.pr.replace.settle
  it('takes away the requested notice of a row when its action fails, outside Focus', () => {
    const r = rig(false);
    r.say(1, 'info');
    r.say(1, 'warning', 'Autopilot', 'FH 1: Autopilot did not start');
    expect([...r.shown.values()].map((n) => n.kind)).not.toContain('info');
  });
  // @req FR:reactor/board-page/notify.pr.replace.settle
  it('takes away a requested notice when its action ends inside Focus', () => {
    let focus = false;
    const shown = new Map<string, NoticeInput>();
    const gate = createNoticeGate({ inFocus: () => focus, notify: (n) => { shown.set(n.key!, n); }, clear: (k) => { shown.delete(k); } });
    gate.speak({ action: 'Sweep', rowKey: 'a/b#1', input: { text: 'requested', kind: 'info', key: prNoticeKey('a/b#1') } });
    focus = true;
    gate.speak({ action: 'Sweep', rowKey: 'a/b#1', input: { text: 'done', kind: 'done', key: prNoticeKey('a/b#1') } });
    expect(shown.size).toBe(0);
  });
  // @req FR:reactor/board-page/notify.pr.replace.settle
  it('takes away the requested notice of a burst when each of its rows has failed or ended', () => {
    const r = rig(false);
    r.say(1, 'info'); r.say(2, 'info');
    r.say(1, 'error', 'Autopilot', 'FH 1: failed'); r.say(2, 'error', 'Autopilot', 'FH 2: failed');
    expect([...r.shown.values()].map((n) => n.kind)).toEqual(['error', 'error']);
  });
  it('raises no notice for 50 successes inside Focus, whatever their state', () => {
    const r = rig(true);
    for (let i = 1; i <= 50; i++) { r.say(i, 'info'); r.say(i, 'done'); }
    expect(r.notify).not.toHaveBeenCalled();
  });
  it('keeps every failure inside Focus as a notice of its own, for the tray to group by cause', () => {
    const r = rig(true);
    for (let i = 1; i <= 5; i++) r.say(i, 'error', 'Autopilot', `FH ${i}: Autopilot failed`);
    expect(r.shown.size).toBe(5);
    expect([...r.shown.values()].every((n) => n.kind === 'error')).toBe(true);
  });
  it('joins 50 Autopilot requests outside Focus within 10 seconds into one notice with the count', () => {
    const r = rig(false);
    for (let i = 1; i <= 50; i++) { r.say(i, 'info'); r.tick(100); }
    expect(r.shown.size).toBe(1);
    expect([...r.shown.values()][0]!.text).toBe('Autopilot requested on 50 PRs.');
  });
  it('shows a single action as its own notice, and a second action kind apart from the first', () => {
    const r = rig(false);
    r.say(1, 'info');
    expect(r.shown.size).toBe(1);
    expect([...r.shown.values()][0]!.text).toBe('FH 1: Autopilot requested');
    r.say(2, 'info', 'Sweep', 'FH 2: Sweep requested');
    expect(r.shown.size).toBe(2);
  });
  it('starts a new notice when more than 10 seconds pass between two actions', () => {
    const r = rig(false);
    r.say(1, 'info'); r.say(2, 'info');
    expect([...r.shown.values()].map((n) => n.text)).toEqual(['Autopilot requested on 2 PRs.']);
    r.tick(10_500);
    r.say(3, 'info');
    expect([...r.shown.values()].map((n) => n.text)).toContain('FH 3: Autopilot requested');
  });
  it('replaces the requested notice with one done notice when the runs end, and never lists a PR twice', () => {
    const r = rig(false);
    for (let i = 1; i <= 12; i++) r.say(i, 'info');
    for (let i = 1; i <= 12; i++) r.say(i, 'done', 'Autopilot', `FH ${i}: Autopilot done`);
    const texts = [...r.shown.values()].map((n) => n.text);
    expect(texts).toEqual(['Autopilot done on 12 PRs.']);
  });
});
