import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { checkCommand } from '../src/host/driver/guard';
import { runEnv } from '../src/host/driver/safety';
import { claimSchema, SCHEMA } from '../src/host/userdir';
import { createRestart } from '../electron/update';
import { quitGuard } from '../electron/quit';
import { builderConfig } from '../electron/release';

const none = () => undefined;

describe('the environment of a run on a PR of another', () => {
  const env = {
    PATH: '/bin', HOME: '/h', AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b', AWS_SESSION_TOKEN: 'c', AZURE_CLIENT_SECRET: 'd', ARM_CLIENT_SECRET: 'e',
    GOOGLE_APPLICATION_CREDENTIALS: '/k.json', CLOUDFLARE_API_TOKEN: 'f', DATABASE_PASSWORD: 'g', STRIPE_SECRET_KEY: 'h', ANTHROPIC_API_KEY: 'i', CLAUDE_CODE_OAUTH_TOKEN: 'j',
  };
  const cloud = Object.keys(env).filter((k) => !['PATH', 'HOME', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'].includes(k));
  // @req NFR:reactor/sweep-driver/safe.cloud
  it('holds no cloud or service secret, and keeps the sign-in of the agent', () => {
    const e = runEnv(env, { untrusted: true });
    for (const k of cloud) expect(e[k], k).toBeUndefined();
    expect(e).toMatchObject({ PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'i', CLAUDE_CODE_OAUTH_TOKEN: 'j' });
  });
  // @req NFR:reactor/sweep-driver/safe.cloud
  it('keeps the keys of the cloud that serves the model', () => {
    expect(runEnv({ ...env, CLAUDE_CODE_USE_BEDROCK: '1' }, { untrusted: true }).AWS_SECRET_ACCESS_KEY).toBe('b');
    expect(runEnv({ ...env, CLAUDE_CODE_USE_VERTEX: '1' }, { untrusted: true }).GOOGLE_APPLICATION_CREDENTIALS).toBe('/k.json');
    expect(runEnv({ ...env, CLAUDE_CODE_USE_BEDROCK: '1' }, { untrusted: true }).AZURE_CLIENT_SECRET).toBeUndefined();
  });
  it('leaves a run on the own PR of the owner as it was', () => {
    expect(runEnv(env).AWS_SECRET_ACCESS_KEY).toBe('b');
  });
});

describe('read-only forms on a PR of another', () => {
  const run = (c: string) => checkCommand(c, none, 0, undefined, undefined, true);
  // @req FR:reactor/sweep-driver/switch.untrusted.tools
  it.each([
    'git diff --output=a.ts', 'git log --output a.ts', 'git diff --ext-diff', 'git -C . checkout -- a.ts', 'git commit -am x', 'git config user.name x',
    'find . -delete', 'find . -name x -exec rm {} ;', 'find . -fprint out',
    'gh api -X PUT repos/o/r/contents/a.ts -f message="see /comments"', 'gh api repos/o/r/issues -f body="/comments "', 'gh api -X POST repos/o/r/contents/reviews',
  ])('refuses %s', (c) => { expect(run(c)).toBeTruthy(); });
  // @req FR:reactor/sweep-driver/switch.untrusted.tools
  it.each([
    'git status', 'git log --oneline -5', 'git -C . diff HEAD~1', 'git show HEAD:a.ts', 'find . -name "*.ts"',
    'gh api repos/o/r/pulls/5/comments --paginate', 'gh api -X POST repos/o/r/pulls/5/comments -f body="a note"', 'gh api -X POST repos/o/r/issues/comments/9/reactions -f content=+1',
    'gh api --method PATCH repos/o/r/issues/comments/9 -f body=x', 'gh pr comment 5 --body "run git commit after"',
  ])('allows %s', (c) => { expect(run(c)).toBeUndefined(); });
});

describe('a version file that cannot be read', () => {
  // @req FR:reactor/release/keep.version.damaged
  it('keeps a copy, tells the owner, and writes a good file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-ver-'));
    writeFileSync(join(dir, 'version.json'), '{"schema": 9');
    const told: string[] = [];
    expect(claimSchema({ dir, app: '1.0.0', damaged: (f) => told.push(f) })).toBe(true);
    expect(told).toHaveLength(1);
    expect(readFileSync(told[0]!, 'utf8')).toBe('{"schema": 9');
    expect(JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8')).schema).toBe(SCHEMA);
  });
  // @req FR:reactor/release/keep.version.damaged
  it('says nothing when there is no file yet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-ver-'));
    const told: string[] = [];
    claimSchema({ dir, app: '1.0.0', damaged: (f) => told.push(f) });
    expect(told).toEqual([]);
    expect(readdirSync(dir)).toEqual(['version.json']);
  });
});

describe('Restart now', () => {
  // @req FR:reactor/app/install.update.restart
  it('goes through the quit check first, and installs only when the check lets the app go', () => {
    const calls: string[] = [];
    const r = createRestart({ quit: () => calls.push('quit'), install: () => calls.push('install') });
    r.now();
    expect(calls).toEqual(['quit']);
    r.finish();
    expect(calls).toEqual(['quit', 'install']);
  });
  // @req FR:reactor/app/install.update.restart
  it('forgets the restart when the owner stays', () => {
    const calls: string[] = [];
    const r = createRestart({ quit: () => calls.push('quit'), install: () => calls.push('install') });
    r.now();
    r.stayed();
    r.finish();
    expect(calls).toEqual(['quit', 'quit']);
  });
  // @req FR:reactor/app/install.update.restart
  it('hears from the quit check that the owner stayed', async () => {
    const stayed = vi.fn();
    const on = quitGuard({ stop: async () => undefined, close: async () => undefined, quit: () => undefined, active: () => 1, ask: async () => 'cancel', stayed });
    on({ preventDefault: none });
    await vi.waitFor(() => expect(stayed).toHaveBeenCalledOnce());
  });
  // @req FR:reactor/app/install.update.restart
  it('is wired in the shell: no window closes before the check', () => {
    const main = readFileSync(join(__dirname, '../electron/main.ts'), 'utf8');
    expect(main).not.toMatch(/windowMayClose = true; autoUpdater\.quitAndInstall/);
    expect(main).toContain('restart.now()');
  });
});

describe('the macOS build', () => {
  // @req FR:reactor/release/get.mac.min
  it('needs macOS 14', () => {
    expect(builderConfig({}).mac?.minimumSystemVersion).toBe('14.0');
  });
});
