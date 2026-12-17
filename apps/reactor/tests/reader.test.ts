import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createReader } from '../src/host/queue';

describe('createReader', () => {
  // @req FR:reactor/actions/refresh.one.fallback
  it('has no list to patch before a full read, so the host reads the whole list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-rd-'));
    const reader = createReader(dir, { HOME: dir, REACTOR_POLICY: join(dir, 'none.json') } as NodeJS.ProcessEnv);
    expect(await reader.readOne('o/r#1')).toBeUndefined();
    expect(reader.relist()).toBeUndefined();
  });
});
