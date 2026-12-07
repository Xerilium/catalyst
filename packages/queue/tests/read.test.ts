import { describe, expect, it } from 'vitest';
import { loadPolicy, readQueue } from '../src/read';
import type { Fetch } from '../src/github';
import type { ReadStep } from '../src/schema';

describe('readQueue', () => {
  // @req FR:reactor/github-connection/step.report
  // @req FR:reactor/github-connection/step.report.order
  it('reports signing in first, then the list steps', async () => {
    const f: Fetch = async (url) => ({ ok: true, status: 200, json: async () => (url.endsWith('/user') ? { login: 'me' } : url.includes('/search/issues') ? { total_count: 0, items: [] } : { data: { nodes: [] } }) });
    const io = { fetch: f, env: { GITHUB_TOKEN: 'x' }, now: () => new Date(), readFile: () => '{}' };
    const steps: ReadStep[] = [];
    await readQueue(io, loadPolicy(undefined, io), (s) => steps.push(s));
    expect(steps[0]).toEqual({ step: 'signin' });
    expect(steps[1]).toEqual({ step: 'list', owner: 'me', n: 1, of: 3 });
  });
});
