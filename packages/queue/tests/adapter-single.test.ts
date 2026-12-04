import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

describe('Genesis imports', () => {
  const src = files(join(__dirname, '..', 'src')).filter((f) => f.endsWith('.ts'));
  // @req FR:reactor/app/arch.adapter
  it('only the adapter imports @xerilium/genesis-core', () => {
    const offenders = src.filter((f) => !f.endsWith('genesis.ts') && /@xerilium\/genesis-core/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  // @req FR:reactor/app/arch.adapter.ui
  it('no source imports genesis-ui', () => {
    expect(src.filter((f) => /genesis-ui/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});
