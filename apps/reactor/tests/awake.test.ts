import { describe, expect, it } from 'vitest';
import { createAwake } from '../electron/awake';

const rig = () => {
  const calls: string[] = [];
  const s = { want: false };
  const awake = createAwake({
    blocker: { start: (t) => { calls.push(`start ${t}`); return 7; }, stop: (id) => { calls.push(`stop ${id}`); } },
    want: () => s.want, log: (e) => { calls.push(e); },
  });
  return { calls, s, awake };
};

describe('keep awake', () => {
  // @req FR:reactor/app/host.awake
  it('holds one system sleep block while Auto-sweep is on, and never a display block', () => {
    const { calls, s, awake } = rig();
    awake.update();
    expect(calls).toEqual([]);
    s.want = true;
    awake.update();
    awake.update();
    expect(calls).toEqual(['start prevent-app-suspension', 'app.awake.on']);
  });

  // @req FR:reactor/app/host.awake.release
  it('lets the computer sleep when Auto-sweep goes off', () => {
    const { calls, s, awake } = rig();
    s.want = true;
    awake.update();
    s.want = false;
    awake.update();
    awake.update();
    expect(calls.slice(2)).toEqual(['stop 7', 'app.awake.off']);
  });
});
