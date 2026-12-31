import { describe, expect, it } from 'vitest';
import { GitHub, type Fetch } from '../src/github';
import { GitHubWriter } from '../src/write';

const seen = () => {
  const signals: unknown[] = [];
  const f: Fetch = async (_url, init) => { signals.push(init.signal); return { ok: true, status: 200, json: async () => ({ items: [], data: {} }) }; };
  return { signals, f };
};

describe('a request to GitHub', () => {
  // @req FR:reactor/github-connection/read.timeout
  it('ends by itself, on a read and on a write', async () => {
    const x = seen();
    await new GitHub('t', x.f, 0, new Map(), 0).searchRepos('a');
    await new GitHubWriter('t', x.f).repoInfo('o/r');
    expect(x.signals.length).toBeGreaterThanOrEqual(2);
    for (const s of x.signals) expect(s).toBeInstanceOf(AbortSignal);
  });
});
