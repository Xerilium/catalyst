import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { guardProcess } from '../src/host/process-guard';

// @req FR:reactor/sweep-driver/failure.survive
describe('the process guard', () => {
  it('logs a stray error and a rejected promise, with the code of a full disk, and keeps listening', () => {
    const p = new EventEmitter();
    const out: [string, Record<string, unknown>][] = [];
    guardProcess(p, (e, f) => out.push([e, f]));
    p.emit('uncaughtException', Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }));
    p.emit('unhandledRejection', 'plain text');
    expect(out).toEqual([
      ['host.error', { kind: 'exception', error: 'ENOSPC: no space left on device, write', code: 'ENOSPC' }],
      ['host.error', { kind: 'rejection', error: 'plain text' }],
    ]);
  });
  it('logs at most 10 errors a minute, and starts again after it', () => {
    const p = new EventEmitter();
    let t = 0;
    const out: unknown[] = [];
    guardProcess(p, (_e, f) => out.push(f), () => t);
    for (let i = 0; i < 50; i++) p.emit('unhandledRejection', new Error(`e${i}`));
    expect(out).toHaveLength(10);
    t = 61_000;
    p.emit('unhandledRejection', new Error('later'));
    expect(out).toHaveLength(11);
  });
});
