import { describe, expect, it } from 'vitest';
import { runEnv } from '../src/host/driver/safety';

describe('runs on the PR of another', () => {
  // @req FR:reactor/sweep-driver/switch.untrusted
  it('lets git use a bare repo only when it is named', () => {
    const env = runEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c' }, { untrusted: true });
    expect([env.GIT_CONFIG_COUNT, env.GIT_CONFIG_KEY_1, env.GIT_CONFIG_VALUE_1]).toEqual(['2', 'safe.bareRepository', 'explicit']);
    expect(runEnv({}).GIT_CONFIG_COUNT).toBeUndefined();
  });
});
