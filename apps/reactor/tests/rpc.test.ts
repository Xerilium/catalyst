import { describe, expect, it, vi } from 'vitest';
import { createRpc, pairPorts } from '../src/host/rpc';

describe('the line to the host process', () => {
  // @req FR:reactor/app/host.isolated
  it('answers a request, fails an unknown one with a plain message, and carries an error as text', async () => {
    const [a, b] = pairPorts();
    const shell = createRpc(a);
    const host = createRpc(b);
    host.handle('sum', (x) => (x as number[]).reduce((s, n) => s + n, 0));
    host.handle('boom', () => { throw new Error('Nothing to read.'); });
    expect(await shell.call('sum', [1, 2, 3])).toBe(6);
    await expect(shell.call('boom')).rejects.toThrow('Nothing to read.');
    await expect(shell.call('missing')).rejects.toThrow('does not know the request missing');
  });

  // @req FR:reactor/app/host.isolated
  it('delivers an event to each listener, and a listener that throws never stops the line', async () => {
    const [a, b] = pairPorts();
    const shell = createRpc(a);
    const host = createRpc(b);
    const seen: unknown[] = [];
    shell.on('state', () => { throw new Error('x'); });
    shell.on('state', (d) => seen.push(d));
    host.emit('state', { runs: 2 });
    await new Promise((ok) => setTimeout(ok, 5));
    expect(seen).toEqual([{ runs: 2 }]);
  });

  // @req FR:reactor/app/host.isolated
  it('fails a request that gets no answer in time, and every waiting one when the line closes', async () => {
    vi.useFakeTimers();
    const [a] = pairPorts();
    const shell = createRpc(a);
    const slow = shell.call('quiet', undefined, 5000);
    const caught = slow.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await caught).toContain('did not answer quiet');
    const gone = shell.call('later').catch((e: Error) => e.message);
    shell.close('The host stopped.');
    expect(await gone).toBe('The host stopped.');
    vi.useRealTimers();
  });
});
