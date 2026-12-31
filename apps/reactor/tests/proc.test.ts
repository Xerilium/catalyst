import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fixPath, knownDirs, mergePath } from '../src/host/path';
import { execTool, findWindows, resolveCommand } from '../src/host/proc';

const win = (files: string[]) => ({ platform: 'win32' as const, env: { PATH: 'C:\\npm;C:\\Program Files\\GitHub CLI', PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\system32\\cmd.exe' }, isFile: (p: string) => files.includes(p) });

describe('launcher', () => {
  // @req FR:reactor/app/host.launch
  it('runs a command as is on macOS and Linux', () => {
    expect(resolveCommand('gh', ['pr', 'create', '--title', 'a b'], { platform: 'darwin' })).toEqual({ file: 'gh', args: ['pr', 'create', '--title', 'a b'], verbatim: false });
  });
  // @req FR:reactor/app/host.launch
  it('finds an .exe on the Windows PATH and starts it with no shell', () => {
    const w = win(['C:\\Program Files\\GitHub CLI\\gh.exe']);
    expect(findWindows('gh', w)).toBe('C:\\Program Files\\GitHub CLI\\gh.exe');
    expect(resolveCommand('gh', ['pr', 'create', '--title', 'feat(init): Install Catalyst'], w)).toEqual({ file: 'C:\\Program Files\\GitHub CLI\\gh.exe', args: ['pr', 'create', '--title', 'feat(init): Install Catalyst'], verbatim: false });
  });
  // @req FR:reactor/app/host.launch
  it('runs a .cmd through cmd.exe with each part quoted, so spaces and signs stay inside one argument', () => {
    const r = resolveCommand('claude', ['--allowedTools', 'Bash(gh pr view:*),Read', '--settings', '{"a":"b & c"}'], win(['C:\\npm\\claude.cmd']));
    expect(r.file).toBe('C:\\Windows\\system32\\cmd.exe');
    expect(r.verbatim).toBe(true);
    expect(r.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    const line = r.args[3]!;
    expect(line.startsWith('"C:\\npm\\claude.cmd ')).toBe(true);
    expect(line).toContain('^"Bash^(gh^ pr^ view:^*^)^,Read^"');
    expect(line).toContain('^"{\\^"a\\^":\\^"b^ ^&^ c\\^"}^"');
    expect(line).not.toMatch(/[^^]&/);
  });
  // @req FR:reactor/app/host.launch.text
  it('refuses a line break in an argument of a .cmd, so long text goes in a file', () => {
    expect(() => resolveCommand('npx', ['--body', 'a\nb'], win(['C:\\npm\\npx.cmd']))).toThrow(/line break/);
  });
  // @req FR:reactor/app/host.launch
  it('leaves a command it cannot find as is, so the start fails as not found', () => {
    expect(resolveCommand('claude', ['-p'], win([]))).toEqual({ file: 'claude', args: ['-p'], verbatim: false });
  });
});

describe('PATH of the app', () => {
  // @req FR:reactor/app/host.path
  // @req FR:reactor/app/host.path.log
  it('puts the login shell PATH first and keeps the rest, and logs the source with no value', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin' };
    const logs: [string, Record<string, unknown>][] = [];
    expect(await fixPath({ env, platform: 'darwin', read: async () => '/opt/homebrew/bin:/usr/bin', log: (e, f) => logs.push([e, f]) })).toBe('shell');
    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin:/bin');
    expect(logs).toEqual([['path', { source: 'shell', dirs: 3 }]]);
    expect(JSON.stringify(logs)).not.toContain('homebrew');
  });
  // @req FR:reactor/app/host.path
  it('adds the usual tool folders when the shell does not answer, and leaves Windows alone', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    expect(await fixPath({ env, platform: 'darwin', home: '/h', read: async () => undefined })).toBe('known');
    expect(env.PATH!.split(':')).toEqual(mergePath(['/usr/bin'], knownDirs('/h')));
    expect(env.PATH).toContain('/opt/homebrew/bin');
    const w: NodeJS.ProcessEnv = { PATH: 'C:\\x' };
    expect(await fixPath({ env: w, platform: 'win32', read: async () => 'nope' })).toBe('kept');
    expect(w.PATH).toBe('C:\\x');
  });
});

describe('a command of a run', () => {
  // @req FR:reactor/sweep-driver/run.cancel.tool
  it.skipIf(process.platform === 'win32')('ends with its whole process tree when the signal aborts', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-tree-')), 'pid');
    const ac = new AbortController();
    const done = execTool('sh', ['-c', `sleep 30 & echo $! > '${file}'; wait`], { signal: ac.signal });
    await vi.waitFor(() => expect(readFileSync(file, 'utf8').trim()).not.toBe(''));
    const child = Number(readFileSync(file, 'utf8'));
    ac.abort();
    expect((await done).code).not.toBe(0);
    await vi.waitFor(() => expect(() => process.kill(child, 0)).toThrow());
  });
  // @req FR:reactor/sweep-driver/run.cancel.tool
  it('keeps the exit code and the output of a command that ends by itself', async () => {
    expect(await execTool('node', ['-e', 'process.stdout.write("a"); process.stderr.write("b"); process.exit(3)'], { signal: new AbortController().signal })).toEqual({ code: 3, out: 'a', err: 'b' });
  });
});
