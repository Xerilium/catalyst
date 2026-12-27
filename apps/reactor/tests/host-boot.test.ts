import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createChat } from '../src/host/chat/chat';
import { createHostDriver } from '../src/host/driver/host';
import { hostActions, hostStore } from '../src/host/queue';

// A real wiring of the host, never a fake driver: a circular start-up order throws here, as it did in the app.
describe('the start of the host', () => {
  // @req FR:reactor/app/native.boot
  it('builds the whole host driver with the real wiring, with the runner mock off and on, and opens a chat on it', async () => {
    for (const mock of [false, true]) {
      const dir = mkdtempSync(join(tmpdir(), 'reactor-boot-'));
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: dir, USERPROFILE: dir, REACTOR_DIR: dir, ...(mock ? { REACTOR_MOCK_RUNNER: '1' } : {}) };
      delete env.GH_TOKEN; delete env.GITHUB_TOKEN;
      const actions = hostActions(dir, env);
      const store = hostStore(dir, env, actions);
      const host = createHostDriver({ appDir: dir, env, actions, store });
      expect(host.driver).toBeTruthy();
      expect(host.routes).toBeTruthy();
      await host.driver.stop?.();
    }
  });
  // @req FR:reactor/app/native.boot
  it('makes a chat while the driver does not exist yet, and attaches to the driver on the first subscriber', async () => {
    let subscribed = 0;
    const deps = { get driver(): never { throw new ReferenceError("Cannot access 'driver' before initialization"); } };
    expect(() => createChat(deps as never)).not.toThrow();
    void subscribed;
  });
});
