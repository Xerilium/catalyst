import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.ts$/.test(e.name) ? [join(d, e.name)] : []));

// @req FR:reactor/sweep-driver/auto.resolve.pass
describe('code builds no question from comments, threads, or blockers', () => {
  it('has no builder of a question set from PR data in the host or the queue', () => {
    const src = [...walk(join(__dirname, '../src/host')), ...walk(join(__dirname, '../../../packages/queue/src'))].map((f) => [f, readFileSync(f, 'utf8')] as const);
    for (const [f, s] of src) {
      expect(s, f).not.toMatch(/\bnoEffectSet\b|\bblockedFacts\b|\bparkedQuestion\b/);
      expect(s, f).not.toMatch(/is still blocked:|The author replied and nobody answered|go on\?`/);
    }
  });
});
