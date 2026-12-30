import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { portOptions, readPort, savePort } from '../electron/port';
import { startHost } from '../src/host/serve';

const file = () => join(mkdtempSync(join(tmpdir(), 'reactor-port-')), 'port.json');
const store = {} as never;

describe('the port of the last start', () => {
  // @req FR:reactor/app/host.port
  it('is saved from the address and read back; a missing or bad file answers nothing', () => {
    const f = file();
    expect(readPort(f)).toBeUndefined();
    savePort(f, 'http://127.0.0.1:51234');
    expect(readPort(f)).toBe(51234);
    for (const bad of ['not json', '{"port":"80"}', '{"port":0}', '{"port":70000}', '{"port":1.5}']) { writeFileSync(f, bad); expect(readPort(f)).toBeUndefined(); }
  });

  // @req FR:reactor/app/host.port
  it('is used again, and while it is taken the host uses a free one', async () => {
    const first = await startHost({ store });
    const port = first.port;
    await first.close();
    const again = await startHost({ store, port, reuse: true });
    expect(again.port).toBe(port);
    await again.close();
    const other = createServer();
    await new Promise<void>((ok) => other.listen(port, '127.0.0.1', ok));
    try {
      const moved = await startHost({ store, port, reuse: true });
      expect(moved.port).not.toBe(port);
      expect(moved.origin).toBe(`http://127.0.0.1:${moved.port}`);
      await moved.close();
      // A port the caller named, with no reuse, fails as before and never moves.
      await expect(startHost({ store, port })).rejects.toThrow(/EADDRINUSE/);
    } finally { await new Promise((ok) => other.close(ok)); }
  });
});

describe('a restart of the isolated host', () => {
  // @req FR:reactor/app/host.port
  // @req FR:reactor/app/host.isolated
  it('keeps the address of the open window, or fails; a first start may move', () => {
    expect(portOptions(51234, false)).toEqual({ port: 51234, reuse: true });
    expect(portOptions(51234, true)).toEqual({ port: 51234, reuse: false });
    expect(portOptions(undefined, false)).toEqual({});
  });
});
