import { describe, expect, it } from 'vitest';
import { apiBaseOf, withApiBase } from '../src/host/api-base';

describe('the base of the GitHub API', () => {
  // @req FR:reactor/github-connection/read.base
  it('points the calls at a fake on this machine and at no other host', async () => {
    expect(apiBaseOf({ REACTOR_GITHUB_API: 'http://127.0.0.1:5123/' })).toBe('http://127.0.0.1:5123');
    expect(apiBaseOf({ REACTOR_GITHUB_API: 'http://localhost:80' })).toBe('http://localhost:80');
    for (const v of ['https://evil.example.com', 'http://evil.example.com:80', 'http://127.0.0.1.evil.com:80', 'http://127.0.0.1', 'ftp://127.0.0.1:9', '']) expect(apiBaseOf({ REACTOR_GITHUB_API: v }), v).toBeUndefined();
    const seen: string[] = [];
    const f = withApiBase(async (url: string, _init?: unknown) => { seen.push(url); return 1; }, { REACTOR_GITHUB_API: 'http://127.0.0.1:9000' });
    await f('https://api.github.com/graphql', {});
    await f('https://registry.npmjs.org/x', {});
    expect(seen).toEqual(['http://127.0.0.1:9000/graphql', 'https://registry.npmjs.org/x']);
    const real = async (_url: string, _init?: unknown) => 1;
    expect(withApiBase(real, {})).toBe(real);
  });
});
