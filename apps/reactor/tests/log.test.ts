import { atDefaultHome } from './home';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { homedir } from 'node:os';
import { createLog, fileCommand, logFile } from '../src/host/log';
import { withLog, type Actions } from '../src/host/actions';

const dir = () => mkdtempSync(join(tmpdir(), 'reactor-log-'));

describe('log', () => {
  // @req FR:reactor/queue-feed/fresh.log
  it('defaults to ~/.xe/reactor/logs, never ~/.catalyst', () => {
    expect(atDefaultHome(() => logFile({}))).toBe(join(homedir(), '.xe', 'reactor', 'logs', 'reactor.log'));
    expect(logFile({ REACTOR_LOG_FILE: '/x/y.log' })).toBe('/x/y.log');
  });
  // @req FR:reactor/queue-feed/fresh.log
  it('writes one JSON line per event', () => {
    const file = join(dir(), 'logs', 'reactor.log');
    const log = createLog({ file, now: () => new Date('2026-12-17T10:00:00Z') });
    log.write('read', { rows: 3 }); log.write('refresh', { outcome: 'capped' });
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toEqual([{ at: '2026-12-17T10:00:00.000Z', event: 'read', rows: 3 }, { at: '2026-12-17T10:00:00.000Z', event: 'refresh', outcome: 'capped' }]);
    expect(log.path).toBe(file);
  });
  // @req FR:reactor/queue-feed/fresh.log.private
  it('never writes a token, a credential field, or a header', () => {
    const file = join(dir(), 'a.log');
    const log = createLog({ file });
    log.write('read.failed', { error: 'bad Bearer ghp_abcdefghijklmnop1234 and github_pat_abcdefghijk123456', token: 'ghp_zzzzzzzzzzzz', headers: { Authorization: 'x' }, ok: 1 });
    const text = readFileSync(file, 'utf8');
    expect(text).not.toMatch(/ghp_|github_pat_|Bearer|zzzz|Authorization/);
    expect(text).toContain('"ok":1');
  });
  // @req FR:reactor/queue-feed/fresh.log.rotate
  // @req NFR:reactor/queue-feed/perf.log
  it('keeps at most five files of the size cap, dropping the oldest', () => {
    const file = join(dir(), 'r.log');
    const log = createLog({ file, maxBytes: 100 });
    for (let i = 0; i < 80; i++) log.write('read', { i });
    for (const n of [1, 2, 3, 4]) expect(existsSync(`${file}.${n}`)).toBe(true);
    expect(existsSync(`${file}.5`)).toBe(false);
    expect(readFileSync(file, 'utf8').length).toBeLessThan(300);
    expect(readFileSync(`${file}.1`, 'utf8')).toContain('"i":');
  });
  // @req FR:reactor/queue-feed/fresh.log.@http
  it('opens and reveals the file through the system commands, and never throws on a bad path', () => {
    const open = vi.fn(); const reveal = vi.fn();
    const file = join(dir(), 'x.log');
    const log = createLog({ file, open, reveal });
    log.open(); log.reveal();
    expect(open).toHaveBeenCalledWith(file);
    expect(reveal).toHaveBeenCalledWith(file);
    expect(fileCommand('open', '/a/b.log', 'darwin')).toEqual(['open', ['/a/b.log']]);
    expect(fileCommand('reveal', '/a/b.log', 'darwin')).toEqual(['open', ['-R', '/a/b.log']]);
    expect(fileCommand('reveal', 'C:\\a\\b.log', 'win32')[0]).toBe('explorer.exe');
    expect(fileCommand('open', 'C:\\a\\b.log', 'win32')[0]).toBe('cmd.exe');
    expect(fileCommand('reveal', '/a/b.log', 'linux')).toEqual(['xdg-open', ['/a']]);
    expect(() => createLog({ file: '/dev/null/x/y.log', open, reveal }).write('read')).not.toThrow();
  });
  // @req FR:reactor/queue-feed/fresh.log.events
  it('logs a PR action, a failed one, and a dispatch record', async () => {
    const log = { write: vi.fn(), path: '', reveal: () => undefined, open: () => undefined };
    const base = { act: vi.fn(async (_k: string, b: unknown) => { if ((b as { kind: string }).kind === 'approve') throw new Error('nope'); return { key: 'o/r#1', kind: 'review', message: 'Queued', request: { id: 'd1' } }; }) } as unknown as Actions;
    const a = withLog(base, log);
    await a.act('o/r#1', { kind: 'review' });
    await expect(a.act('o/r#1', { kind: 'approve' })).rejects.toThrow('nope');
    expect(log.write).toHaveBeenCalledWith('action', expect.objectContaining({ ok: true, kind: 'review' }));
    expect(log.write).toHaveBeenCalledWith('dispatch', expect.objectContaining({ key: 'o/r#1' }));
    expect(log.write).toHaveBeenCalledWith('action', expect.objectContaining({ ok: false, error: 'nope' }));
  });
});
