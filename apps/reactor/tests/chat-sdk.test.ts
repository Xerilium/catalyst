import { describe, expect, it } from 'vitest';

import { realSdk } from '../src/host/chat/sdk';

describe('the SDK edge', () => {
  // @req FR:reactor/chat/parity.auth
  it('uses the sign-in of the machine: it passes no key, and reads the settings of the owner', async () => {
    let seen: Record<string, unknown> | undefined;
    const fake = {
      query: (a: { options: Record<string, unknown> }) => { seen = a.options; return (async function* () { /* no messages */ })(); },
      createSdkMcpServer: () => ({}),
      tool: () => ({}),
    };
    const sdk = realSdk(async () => fake as never);
    const q = sdk.query('hi', { cwd: '/w', permissionMode: 'default', abort: new AbortController(), env: { PATH: '/bin' }, appendSystemPrompt: '', canUseTool: async () => ({ behavior: 'allow' }), preToolUse: async () => undefined, spawn: async () => ({ message: '' }) } as never);
    for await (const m of q) void m;
    expect(seen).toBeDefined();
    expect(JSON.stringify(Object.keys(seen!))).not.toMatch(/key|token/i);
    expect(seen!.settingSources).toContain('user');
    // @req FR:reactor/chat/parity.settings.style
    expect(seen!.settings).toEqual({ outputStyle: 'default', disableAllHooks: false });
    expect(seen!.env).toEqual({ PATH: '/bin' });
  });
});
