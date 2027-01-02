import { describe, expect, it } from 'vitest';
import { claudeComplete } from '../src/host/tori/complete';

// @req FR:reactor/tori/run.cost
describe('the AI call of Tori', () => {
  it('runs claude with no tools and no GitHub or registry token, and keeps the sign-in of Claude', async () => {
    const seen: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const env = { PATH: '/bin', GH_TOKEN: 'a', GITHUB_TOKEN: 'b', NODE_AUTH_TOKEN: 'c', NPM_TOKEN: 'd', ANTHROPIC_API_KEY: 'k' };
    const ask = claudeComplete(env, async (cmd, args, o) => { seen.push({ cmd, args, env: o.env }); return { code: 0, out: '[]' }; });
    expect(await ask('text', 'haiku')).toBe('[]');
    expect(seen[0]!.cmd).toBe('claude');
    expect(seen[0]!.args).toEqual(expect.arrayContaining(['--tools', '']));
    expect(seen[0]!.env).toMatchObject({ PATH: '/bin', ANTHROPIC_API_KEY: 'k' });
    for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'NODE_AUTH_TOKEN', 'NPM_TOKEN']) expect(seen[0]!.env[k], k).toBeUndefined();
  });
  it('answers nothing when claude fails', async () => {
    expect(await claudeComplete({}, async () => ({ code: 1, out: 'x' }))('p', 'm')).toBe('');
  });
});
