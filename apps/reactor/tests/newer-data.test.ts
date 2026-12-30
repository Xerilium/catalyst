import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { guardNewerData } from '../electron/newer';
import { claimSchema, SCHEMA } from '../src/host/userdir';

const dir = () => mkdtempSync(join(tmpdir(), 'reactor-schema-'));
const read = (d: string) => JSON.parse(readFileSync(join(d, 'version.json'), 'utf8'));

describe('the schema number of the settings folder', () => {
  // @req FR:reactor/release/keep.version
  // @req FR:reactor/release/$schema
  it('is written once, to a new or an unversioned folder', () => {
    const d = join(dir(), 'reactor');
    expect(claimSchema({ dir: d, app: '0.1.0', now: () => new Date('2027-01-02T03:04:05Z') })).toBe(true);
    expect(read(d)).toEqual({ schema: SCHEMA, app: '0.1.0', at: '2027-01-02T03:04:05.000Z' });
    expect(claimSchema({ dir: d, app: '0.2.0' })).toBe(true);
    expect(read(d).app).toBe('0.1.0');
  });

  // @req FR:reactor/release/keep.newer
  it('answers false for newer data and writes nothing', () => {
    const d = dir();
    const text = JSON.stringify({ schema: SCHEMA + 1, app: '9.0.0', at: 'x', more: true });
    writeFileSync(join(d, 'version.json'), text);
    expect(claimSchema({ dir: d, app: '0.1.0' })).toBe(false);
    expect(readdirSync(d)).toEqual(['version.json']);
    expect(readFileSync(join(d, 'version.json'), 'utf8')).toBe(text);
  });

  // @req FR:reactor/release/keep.version
  it('replaces a version file that cannot be read', () => {
    const d = dir();
    writeFileSync(join(d, 'version.json'), 'not json');
    expect(claimSchema({ dir: d, app: '0.1.0' })).toBe(true);
    expect(read(d).schema).toBe(SCHEMA);
    expect(existsSync(join(d, 'version.json'))).toBe(true);
  });

  // @req FR:reactor/release/keep.newer
  it('tells the owner, opens the latest release when asked, and stops the start', async () => {
    for (const [response, opened] of [[0, 1], [1, 0]] as const) {
      const ask = vi.fn(async () => ({ response }));
      const open = vi.fn(async () => undefined);
      expect(await guardNewerData({ claim: () => false, ask, open })).toBe(false);
      expect(ask).toHaveBeenCalledWith(expect.objectContaining({ message: 'This data is from a newer Reactor. Get the latest Reactor to open it.', buttons: ['Get the latest Reactor', 'Quit'] }));
      expect(open).toHaveBeenCalledTimes(opened);
    }
    const ask = vi.fn();
    expect(await guardNewerData({ claim: () => true, ask, open: vi.fn() })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
