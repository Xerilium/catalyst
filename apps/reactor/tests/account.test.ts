import { describe, expect, it, vi } from 'vitest';
import { createAccount } from '../src/host/account';

const make = (env: NodeJS.ProcessEnv, gh: boolean) => {
  const store = { refresh: vi.fn(async () => undefined) };
  return { env, store, account: createAccount({ env, store, hasGh: async () => gh }) };
};

describe('account', () => {
  // @req FR:reactor/github-connection/auth.account
  it('reports GITHUB_TOKEN first, then the GitHub CLI, with which hold a token', async () => {
    const { account } = make({ GITHUB_TOKEN: 'secret' }, true);
    const v = await account.get();
    expect(v.source).toBe('env');
    expect(v.order).toEqual(['env', 'gh']);
    expect(v.sources.map((s) => [s.id, s.has])).toEqual([['env', true], ['gh', true]]);
  });
  // @req FR:reactor/github-connection/auth.account
  it('reports the GitHub CLI when no env token is set, and none when neither is', async () => {
    expect((await make({}, true).account.get()).source).toBe('gh');
    expect((await make({}, false).account.get()).source).toBeNull();
  });
  // @req FR:reactor/github-connection/auth.account.private
  it('never carries the token', async () => {
    const { account } = make({ GITHUB_TOKEN: 'secret' }, true);
    expect(JSON.stringify(await account.get())).not.toContain('secret');
  });
  // @req FR:reactor/github-connection/auth.account.source
  it('reads with the picked source and restores the env token on auto', async () => {
    const { env, store, account } = make({ GITHUB_TOKEN: 'secret' }, true);
    expect((await account.pick('gh')).source).toBe('gh');
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(store.refresh).toHaveBeenCalled();
    expect((await account.pick('auto')).source).toBe('env');
    expect(env.GITHUB_TOKEN).toBe('secret');
  });
  // @req FR:reactor/github-connection/auth.account.source
  it('refuses a source that holds no token', async () => {
    await expect(make({}, true).account.pick('env')).rejects.toThrow(/GITHUB_TOKEN is empty/);
  });
  // @req FR:reactor/github-connection/auth.account
  it('reads the GitHub CLI with the same lookup as the board, so Settings and the board agree', async () => {
    const asked: string[][] = [];
    const store = { refresh: vi.fn(async () => undefined) };
    const signed = createAccount({ env: {}, store, ghRun: async (a) => { asked.push(a); return 'tok\n'; } });
    expect((await signed.get()).source).toBe('gh');
    expect(asked).toEqual([['auth', 'token']]);
    const out = createAccount({ env: {}, store, ghRun: async () => { throw new Error('gh failed'); } });
    expect((await out.get()).source).toBeNull();
    const empty = createAccount({ env: {}, store, ghRun: async () => '  ' });
    expect((await empty.get()).source).toBeNull();
  });
});
