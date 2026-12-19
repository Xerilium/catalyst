import { mkdtempSync, readdirSync } from 'node:fs';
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
    expect(readdirSync(dir)).toHaveLength(1);
    expect(c.get('a')).toEqual({ etag: 'e1', json: { big: 'x'.repeat(1000) }, bytes: 1000 });
    // The index in memory holds no body.
    expect([...c.values()][0]!.json).toBeUndefined();
    expect(c.size).toBe(1);
    expect(c.delete('a')).toBe(true);
    expect(readdirSync(dir)).toHaveLength(0);
    expect(c.get('a')).toBeUndefined();
  });
  it('starts empty: answers of an earlier run are removed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-etag-'));
    diskEtags(dir).set('a', { etag: 'e', json: 1, bytes: 1 });
    const again = diskEtags(dir);
    expect(readdirSync(dir)).toHaveLength(0);
    expect(again.size).toBe(0);
  });
});
