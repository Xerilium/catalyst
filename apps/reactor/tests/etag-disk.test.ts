import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diskEtags } from '../src/host/etag-disk';

describe('GitHub answers on disk', () => {
  // @req FR:reactor/sweep-driver/memory.disk
  it('keeps each answer as a file and only the ETag and size in memory, reads it on demand, and removes the file with the entry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-etag-'));
    const c = diskEtags(dir);
    c.set('a', { etag: 'e1', json: { big: 'x'.repeat(1000) }, bytes: 1000 });
    expect(readdirSync(dir).filter((f) => f.endsWith('.json'))).toHaveLength(1);
    expect(c.get('a')).toEqual({ etag: 'e1', json: { big: 'x'.repeat(1000) }, bytes: 1000 });
    // The index in memory holds no body.
    expect([...c.values()][0]!.json).toBeUndefined();
    expect(c.size).toBe(1);
    expect(c.delete('a')).toBe(true);
    expect(readdirSync(dir).filter((f) => f.endsWith('.json'))).toHaveLength(0);
    expect(c.get('a')).toBeUndefined();
  });
  // @req FR:reactor/github-connection/poll.start.etags
  it('keeps the ETags and answers across a restart, and removes files the index does not name', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-etag-'));
    const first = diskEtags(dir);
    first.set('a', { etag: 'e', json: { n: 1 }, bytes: 1 });
    first.flush();
    writeFileSync(join(dir, 'orphan.json'), '1');
    const again = diskEtags(dir);
    expect(again.size).toBe(1);
    expect(again.get('a')).toEqual({ etag: 'e', json: { n: 1 }, bytes: 1 });
    expect(readdirSync(dir).filter((f) => f === 'orphan.json')).toHaveLength(0);
  });
  it('starts empty when the index is missing or bad', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-etag-'));
    writeFileSync(join(dir, 'index.idx'), 'not json');
    expect(diskEtags(dir).size).toBe(0);
  });
});
