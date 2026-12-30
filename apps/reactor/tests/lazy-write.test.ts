import { mkdtempSync, readFileSync, existsSync, promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushLazy, pendingText, setLazyRetry, setLazyWrites, watchWrites, writeJsonLazy, type WriteEvent } from '../src/host/atomic';
import { createDispatcher } from '../src/host/dispatch';

// The write runs on the real disk, so a busy machine needs longer than the 1 s default.
const WAIT = { timeout: 15_000, interval: 5 };
beforeEach(() => setLazyWrites(true));
afterEach(() => { flushLazy(); setLazyWrites(false); setLazyRetry(1000, 30_000); vi.restoreAllMocks(); });

describe('a lazy write on a disk that is full', () => {
  // @req FR:reactor/queue-feed/fresh.userdir.atomic.lazy.fail
  it('tells the watcher, keeps the text, tries again with a wait, and tells it when a write works', async () => {
    setLazyRetry(5, 20);
    const dir = mkdtempSync(join(tmpdir(), 'reactor-lazy-'));
    const file = join(dir, 'state.json');
    const events: string[] = [];
    const off = watchWrites((e: WriteEvent) => events.push(e.ok ? 'ok' : `fail ${e.code}`));
    let full = true;
    const real = fsp.open.bind(fsp);
    vi.spyOn(fsp, 'open').mockImplementation(((...a: Parameters<typeof fsp.open>) => (full ? Promise.reject(Object.assign(new Error('ENOSPC: no space left on device, open'), { code: 'ENOSPC' })) : real(...a))) as never);
    writeJsonLazy(file, { a: 1 });
    await vi.waitFor(() => expect(events).toContain('fail ENOSPC'), WAIT);
    // The text is kept for a read, and a newer text replaces it.
    expect(pendingText(file)).toBe('{"a":1}');
    writeJsonLazy(file, { a: 2 });
    expect(pendingText(file)).toBe('{"a":2}');
    await vi.waitFor(() => expect(events.length).toBeGreaterThan(2), WAIT);
    expect(existsSync(file)).toBe(false);
    expect(events.every((e) => e === 'fail ENOSPC')).toBe(true);
    // The disk has room again: the next try writes the newest text and tells the watcher once.
    full = false;
    // The file lands before the watcher hears of it, so the wait is for the watcher.
    await vi.waitFor(() => expect(events).toContain('ok'), WAIT);
    expect(readFileSync(file, 'utf8')).toBe('{"a":2}');
    expect(events.filter((e) => e === 'ok')).toEqual(['ok']);
    off();
  });
});

describe('the requests of the owner and the claims', () => {
  const rig = () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-dispatch-'));
    const file = join(dir, 'dispatch.json');
    let n = 0;
    return { file, d: createDispatcher({ file, id: () => `r${++n}` }) };
  };
  const onDisk = (file: string) => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { requests: { id: string; status: string }[] }).requests : []);
  // @req FR:reactor/actions/dispatch.record.through
  it('has a request of the owner on the disk when dispatch returns, so a kill at once loses nothing', () => {
    const { file, d } = rig();
    const r = d.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'other', command: 'x', origin: 'run-now' });
    // No flush and no timer: this is the file as a SIGKILL would leave it.
    expect(onDisk(file).map((x) => x.id)).toEqual([r.id]);
    expect(d.claim(r.id)).toBe(true);
    expect(onDisk(file).find((x) => x.id === r.id)!.status).toBe('claimed');
  });
  // @req FR:reactor/actions/dispatch.record.through
  it('keeps a request of Auto-sweep lazy', () => {
    const { file, d } = rig();
    d.dispatch({ key: 'o/r#2', kind: 'sweep', repoClass: 'other', command: 'x', origin: 'brief' });
    expect(onDisk(file)).toEqual([]);
  });
});
