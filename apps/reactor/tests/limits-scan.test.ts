import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
const files = [...walk(join(root, 'src', 'host')), ...walk(join(root, 'electron'))].filter((f) => !/[\\/]limits\.ts$/.test(f));

/** A number of 100 or more, or a product of such numbers, that is not a name: the shape of a bare time limit. */
const NUM = String.raw`\d[\d_]*(?:\s*\*\s*\d[\d_]*)*`;
const BARE = [
  new RegExp(String.raw`\b(?:timeout|timeoutMs|ttlMs|waitMs|refreshCapMs)\??:\s*(${NUM})\b`, 'g'),
  new RegExp(String.raw`\b(?:setTimeout|setInterval)\([^;]*,\s*(${NUM})\s*\)`, 'g'),
  new RegExp(String.raw`\bclock\.(?:after|every)\([^;]*,\s*(${NUM})\s*\)`, 'g'),
];
const value = (expr: string) => expr.split('*').reduce((n, x) => n * Number(x.replace(/_/g, '')), 1);

/**
 * Files that still hold bare time limits, with the most each may hold. A name in `limits.ts` replaces a bare number; this list only shrinks.
 * The numbers here are short render and pane timers of the window and the mock feed.
 */
const ALLOWED: Record<string, number> = {
  'electron/paneview.ts': 4,
  'src/host/driver/mock.ts': 1,
};

describe('the time limits of the host', () => {
  // @req NFR:reactor/sweep-driver/perf.limits
  it('names every limit of 100 ms or more in limits.ts, and a new bare number fails', () => {
    const found: Record<string, number> = {};
    for (const f of files) {
      const text = readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      for (const rx of BARE) for (const m of text.matchAll(rx)) if (value(m[1]!) >= 100) { const k = relative(root, f).replace(/\\/g, '/'); found[k] = (found[k] ?? 0) + 1; }
    }
    const over = Object.entries(found).filter(([f, n]) => n > (ALLOWED[f] ?? 0)).map(([f, n]) => `${f}: ${n} bare, ${ALLOWED[f] ?? 0} allowed`);
    expect(over).toEqual([]);
  });

  // @req NFR:reactor/sweep-driver/perf.limits
  it('gives every limit a unit in its name and keeps the owner-facing limits in limiters.ts', () => {
    const text = readFileSync(join(root, 'src', 'host', 'limits.ts'), 'utf8');
    const names = [...text.matchAll(/^export const ([A-Z0-9_]+) =/gm)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(80);
    expect(names.filter((n) => !/_(MS|MIN|DAYS)$/.test(n))).toEqual([]);
    expect(new Set(names).size).toBe(names.length);
  });
});
