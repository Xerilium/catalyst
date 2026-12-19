import { describe, expect, it } from 'vitest';
import { DEFAULT_SERVER_PATTERN, parsePs, parseWin } from '../src/host/driver/sampler';
import { appOf, familyOf, parseLsof, parseNetstat, summarize } from '../src/host/driver/usage';

const P = DEFAULT_SERVER_PATTERN;
// pid ppid %cpu rss(KB) command; 4 cores, 16 GB.
const PS = `
    1     0   0.0    1024 /sbin/launchd
   50     1   2.0   51200 /Applications/Reactor.app/Contents/MacOS/Reactor
  100    50   1.0  102400 /Users/me/.local/bin/claude -p --token sk-ant-secret
  101   100  20.0  204800 node /Users/me/proj/node_modules/.bin/vite --port 5173
  300     1  40.0 1048576 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  301   300  60.0 2097152 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer) --type=renderer
  400     1  10.0  524288 /Users/me/.local/bin/claude --resume abc
  401   400   5.0  262144 /Users/me/.local/bin/claude mcp
  500     1   4.0 1572864 /Applications/Docker.app/Contents/MacOS/com.docker.backend
  600     1   1.0  131072 node /Users/me/other/server.js --secret=abc
  700     1   0.5   65536 /opt/homebrew/opt/postgresql@16/bin/postgres -D /secret/data
  800     1   0.1   32768 /usr/sbin/rapportd
`;
const rows = parsePs(PS);
const base = { pattern: P, listening: new Set<number>([600, 800]), cores: 4, totalMB: 16384, runPids: [100], hostPid: 50 };

describe('app family', () => {
  // @req FR:reactor/sweep-driver/governor.top.group
  // @req FR:reactor/sweep-driver/governor.top.private
  it('groups by app and keeps only a short stem', () => {
    expect(familyOf('/Users/me/.local/bin/claude -p --token sk-ant-secret', P)).toEqual({ label: 'Claude', claude: true });
    expect(familyOf('node /x/node_modules/@anthropic-ai/claude-code/cli.js', P).label).toBe('Claude');
    expect(familyOf('/Applications/Claude.app/Contents/MacOS/Claude', P).label).toBe('Claude');
    expect(familyOf('/Applications/Docker.app/Contents/MacOS/com.docker.backend', P).label).toBe('Docker');
    expect(familyOf('node /x/vite/bin/vite.js --port 5173', P)).toMatchObject({ label: 'Dev servers', stem: 'vite' });
    expect(familyOf(rows.find((r) => r.pid === 301)!.cmd, P).label).toBe('Google Chrome');
    expect(familyOf('node /Users/me/other/server.js --secret=abc', P)).toEqual({ label: 'Node.js', stem: 'server.js', runtime: true });
    expect(familyOf('/opt/homebrew/opt/postgresql@16/bin/postgres -D /secret/data', P).label).toBe('PostgreSQL');
    expect(familyOf('"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --type=gpu', P).label).toBe('Google Chrome');
    expect(familyOf('C:\\Windows\\System32\\svchost.exe -k netsvcs', P)).toEqual({ label: 'svchost' });
    expect(familyOf('python3.12 -m http.server', P)).toMatchObject({ label: 'Python', runtime: true });
    expect(familyOf('', P)).toEqual({ label: 'Unknown' });
    // A script under a folder with a space keeps its file name.
    expect(familyOf('/Users/me/Library/Application Support/deck/NodeJS/node --no-global-search-paths /Users/me/Library/Application Support/deck/bin/plugin.js -port 1', P)).toEqual({ label: 'Node.js', stem: 'plugin.js', runtime: true });
    // A stem that looks like a token is dropped.
    expect(familyOf('node eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9abcdef', P)).toEqual({ label: 'Node.js', runtime: true });
  });
});

describe('summary', () => {
  // @req FR:reactor/sweep-driver/governor.top
  // @req FR:reactor/sweep-driver/governor.top.figures
  // @req FR:reactor/sweep-driver/$usage
  it('ranks the top 3 groups by memory and by CPU, with Reactor counts', () => {
    const u = summarize(rows, base);
    expect(u.ok).toBe(true);
    expect(u.mem.map((c) => c.label)).toEqual(['Google Chrome', 'Docker', 'Claude']);
    expect(u.mem[0]).toMatchObject({ procs: 2, reactor: 0, memMB: 3072, memPct: 18.8, cpu: 25 });
    // The Claude group holds a run of Reactor and a session of the owner.
    expect(u.mem[2]).toMatchObject({ label: 'Claude', procs: 3, reactor: 1, memMB: 868 });
    expect(u.cpu.map((c) => c.label)).toEqual(['Google Chrome', 'Dev servers', 'Claude']);
    expect(u.cpu[1]).toMatchObject({ stem: 'vite', reactor: 1, cpu: 5 });
  });
  // @req FR:reactor/sweep-driver/governor.top.private
  it('never answers an argument of a command', () => {
    const text = JSON.stringify(summarize(rows, base));
    for (const secret of ['sk-ant', 'secret', '--port', '/Users/me', 'resume']) expect(text).not.toContain(secret);
  });
  // @req FR:reactor/sweep-driver/governor.census
  // @req FR:reactor/sweep-driver/governor.census.server
  // @req FR:reactor/sweep-driver/governor.census.limit
  it('counts the servers and sessions by Reactor and other', () => {
    const u = summarize(rows, base);
    // vite (pattern, in the run tree) and node server.js (listens); rapportd listens but is no dev runtime.
    expect(u.servers).toEqual({ reactor: 1, other: 1 });
    // The run's claude and the owner's claude; `claude mcp` under the owner's session is no second session.
    expect(u.sessions).toEqual({ reactor: 1, other: 1 });
  });
  // @req FR:reactor/sweep-driver/governor.census.degrade
  it('counts by the pattern alone with no port list', () => {
    expect(summarize(rows, { ...base, listening: new Set() }).servers).toEqual({ reactor: 1, other: 0 });
  });
  // @req FR:reactor/sweep-driver/governor.top.windows
  it('ranks by memory only on Windows', () => {
    const win = parseWin(JSON.stringify([
      { ProcessId: 10, ParentProcessId: 1, WorkingSetSize: 2147483648, Name: 'chrome.exe', CommandLine: '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"' },
      { ProcessId: 11, ParentProcessId: 1, WorkingSetSize: 1073741824, Name: 'vmmem', CommandLine: null },
    ]));
    const u = summarize(win, { ...base, memOnly: true, listening: new Set() });
    expect(u).toMatchObject({ ok: true, memOnly: true, cpu: [] });
    expect(u.mem.map((c) => [c.label, c.memMB, c.cpu])).toEqual([['Google Chrome', 2048, undefined], ['WSL VM', 1024, undefined]]);
  });
});

describe('listening ports', () => {
  // @req FR:reactor/sweep-driver/governor.census.server
  it('reads the pids from lsof and netstat', () => {
    expect([...parseLsof('p123\nf4\np456\n')]).toEqual([123, 456]);
    expect([...parseNetstat('  TCP    0.0.0.0:3000   0.0.0.0:0   LISTENING   4321\n  TCP    10.0.0.2:5000  1.2.3.4:443  ESTABLISHED  99\n')]).toEqual([4321]);
  });
});

describe('app families and the census list', () => {
  /**
   * @req FR:reactor/sweep-driver/governor.top.group
   * @req FR:reactor/sweep-driver/governor.top.group.case
   */
  it('merges names without regard to case and by family, with the friendliest casing', () => {
    const list = parsePs(`
   10     1   1.0  102400 /usr/local/bin/claude --resume x
   11     1   1.0  102400 /Applications/Claude.app/Contents/MacOS/Claude
   12     1   1.0  102400 /Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper
   20     1   1.0   51200 /opt/bin/myTool
   21     1   1.0   51200 /usr/bin/mytool
   22     1   1.0   51200 /usr/bin/MYTOOL
`);
    const u = summarize(list, { ...base, runPids: [], hostPid: undefined, top: 8 });
    expect(u.mem.map((c) => [c.label, c.procs])).toEqual([['Claude', 3], ['myTool', 3]]);
    // Only the Claude Code command is a session; the Claude app is not.
    expect(u.sessions).toEqual({ reactor: 0, other: 1 });
  });

  /**
   * @req FR:reactor/sweep-driver/governor.census.list
   * @req FR:reactor/sweep-driver/governor.top.private
   */
  it('lists each session and server with its stem, Reactor first, and never an argument', () => {
    const u = summarize(rows, { ...base, runs: [{ pid: 100, key: 'o/r#12' }] });
    expect(u.sessionList).toEqual([
      { pid: 100, label: 'Claude', command: 'claude …', reactor: true, memMB: 100, cpu: 0.3, run: 'o/r#12' },
      { pid: 400, label: 'Claude', command: 'claude …', reactor: false, memMB: 512, cpu: 2.5 },
    ]);
    expect(u.serverList).toEqual([
      { pid: 101, label: 'Dev servers', stem: 'vite', command: 'node vite …', reactor: true, memMB: 200, cpu: 5, run: 'o/r#12' },
      { pid: 600, label: 'Node.js', stem: 'server.js', command: 'node server.js …', reactor: false, memMB: 128, cpu: 0.3 },
    ]);
    const text = JSON.stringify(u);
    for (const secret of ['sk-ant', 'secret', '--port', '/Users/me', 'resume']) expect(text).not.toContain(secret);
  });

  // @req FR:reactor/sweep-driver/governor.top
  it('ranks more than 3 groups on request', () => {
    expect(summarize(rows, { ...base, top: 8 }).mem.length).toBeGreaterThan(3);
  });
});

describe('own processes', () => {
  // pid 50 is the host, run as Electron, with its helpers; 100 is a run under it.
  const EL = `
   50     1   2.0  204800 /x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .
   51    50   1.0  102400 /x/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper (Renderer).app/Contents/MacOS/Electron Helper (Renderer) --type=renderer
   52    50   0.5   51200 /x/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper (GPU).app/Contents/MacOS/Electron Helper (GPU) --type=gpu-process
  100    50   1.0  102400 /Users/me/.local/bin/claude -p
  101   100  20.0  204800 node /Users/me/proj/node_modules/.bin/vite --port 5173
  900     1   1.0  102400 /Applications/Slack.app/Contents/Frameworks/Electron Framework.framework/Helpers/x
`;
  // @req FR:reactor/sweep-driver/governor.top.reactor
  it('adds the Reactor group after the top ones when it is not among them', () => {
    const u = summarize(parsePs(EL), { ...base, listening: new Set<number>(), top: 1, withReactor: true });
    expect(u.cpu.map((c) => c.label)).toEqual(['Dev servers', 'Reactor']);
    expect(summarize(parsePs(EL), { ...base, listening: new Set<number>(), top: 1 }).cpu).toHaveLength(1);
  });
  /** @req FR:reactor/sweep-driver/governor.top.group.reactor */
  it('names the host and its helpers Reactor, and keeps runs, sessions, and servers in their own groups', () => {
    const u = summarize(parsePs(EL), { ...base, listening: new Set<number>(), top: 8 });
    const reactor = u.mem.find((c) => c.label === 'Reactor');
    expect(reactor).toMatchObject({ procs: 3, reactor: 3, memMB: 350 });
    expect(u.mem.map((c) => c.label)).not.toContain('Electron');
    expect(u.mem.find((c) => c.label === 'Claude')).toMatchObject({ procs: 1, reactor: 1 });
    expect(u.mem.find((c) => c.label === 'Dev servers')).toMatchObject({ procs: 1, reactor: 1 });
    expect(u.mem.find((c) => c.label === 'Slack')).toMatchObject({ procs: 1, reactor: 0 });
    expect(u.sessions).toEqual({ reactor: 1, other: 0 });
  });
  /** @req FR:reactor/sweep-driver/governor.top.group.reactor */
  it('keeps a command the host runs, such as an install, in the group of its program, counted as by Reactor', () => {
    const rows = parsePs(`${EL}
  200    50   0.0 1048576 node /usr/local/bin/npm install
  201    50   0.0  524288 node /w/1/node_modules/.bin/catalyst pr 5
  202    50   0.0   51200 /opt/homebrew/bin/gh api graphql
`);
    const u = summarize(rows, { ...base, listening: new Set<number>(), top: 10 });
    expect(u.mem.find((c) => c.label === 'Reactor')).toMatchObject({ procs: 3, memMB: 350 });
    const others = u.mem.filter((c) => c.label !== 'Reactor' && c.reactor > 0 && c.label !== 'Claude' && c.label !== 'Dev servers');
    expect(others.reduce((a, c) => a + c.memMB, 0)).toBe(1586);
  });
  it('finds the app of the host on each OS', () => {
    expect(appOf('/x/Reactor.app/Contents/MacOS/Reactor .')).toBe('/x/Reactor.app/');
    expect(appOf('C:\\Program Files\\Reactor\\Reactor.exe --flag')).toBe('C:\\Program Files\\Reactor\\');
    expect(appOf('/opt/reactor/reactor --no-sandbox')).toBe('/opt/reactor/');
    expect(appOf('node scripts/dev.ts')).toBeUndefined();
  });
});

describe('Claude Code sessions', () => {
  // Real shapes from a Mac: the Claude desktop app starts each session through a launcher, from a folder whose path has a space.
  const DESK = `
 2110     1   2.6  854128 /Applications/Claude.app/Contents/MacOS/Claude
 2114  2110   7.2  199920 /Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper --type=gpu-process
 4726  2110   0.0     672 /Applications/Claude.app/Contents/Helpers/disclaimer --pgroup -- /Users/me/Library/Application Support/Claude/claude-code/2.1.0/claude.app/Contents/MacOS/claude --output-format stream-json
 4727  4726   0.1  281504 /Users/me/Library/Application Support/Claude/claude-code/2.1.0/claude.app/Contents/MacOS/claude --output-format stream-json --verbose
 4800  4727   0.0   65536 node /Users/me/.npm/_npx/x/node_modules/.bin/some-mcp
 7370  2110   0.0  293424 /Users/me/Library/Application Support/Claude/claude-code/2.1.0/claude.app/Contents/MacOS/claude --resume abc
 8000     1   1.0  131072 node /opt/homebrew/bin/claude --continue
 8100     1   0.0       0 (claude)
`;
  const desk = parsePs(DESK);
  /** @req FR:reactor/sweep-driver/governor.census.session */
  it('counts the sessions of the Claude desktop app, whose path has a space, and the npm command run by Node.js', () => {
    expect(familyOf(desk.find((r) => r.pid === 4727)!.cmd, P)).toEqual({ label: 'Claude', claude: true });
    expect(familyOf('node /opt/homebrew/bin/claude --continue', P)).toEqual({ label: 'Claude', claude: true });
    const u = summarize(desk, { ...base, listening: new Set<number>(), runPids: [], hostPid: undefined });
    expect(u.sessions).toEqual({ reactor: 0, other: 3 });
    expect(u.sessionList!.map((s) => s.pid).sort()).toEqual([4727, 7370, 8000]);
    // The command never shows the path or the arguments.
    expect(u.sessionList!.find((s) => s.pid === 4727)!.command).toBe('claude …');
  });
  /** @req FR:reactor/sweep-driver/governor.census.session */
  it('never counts the Claude app, its helpers, the launcher, or an ended process as a session', () => {
    for (const pid of [2110, 2114, 4726, 8100]) expect(familyOf(desk.find((r) => r.pid === pid)!.cmd, P).claude).toBeUndefined();
    // The app and its helpers still group as Claude.
    expect(familyOf(desk.find((r) => r.pid === 2114)!.cmd, P).label).toBe('Claude');
  });
  /** @req FR:reactor/sweep-driver/governor.census.folder */
  it('names the folder of a session by its last folder name only', () => {
    const u = summarize(desk, { ...base, listening: new Set<number>(), runPids: [], hostPid: undefined, folders: new Map([[4727, '/Users/me/dev/acme.worktrees/fix-login'], [8000, '/Users/me/dev/My Project']]) });
    expect(u.sessionList!.find((s) => s.pid === 4727)!.folder).toBe('fix-login');
    expect(u.sessionList!.find((s) => s.pid === 8000)!.folder).toBe('My Project');
    expect(u.sessionList!.find((s) => s.pid === 7370)!.folder).toBeUndefined();
    expect(JSON.stringify(u)).not.toContain('/Users/me');
  });
});

describe('others between the top and Reactor', () => {
  // @req FR:reactor/sweep-driver/monitor.usage.others
  it('counts the groups ranked after the top ones that are not Reactor', () => {
    const rows = parsePs(`
   50     1   1.0   10240 /Applications/Reactor.app/Contents/MacOS/Reactor
   10     1   9.0  900000 /opt/a/alpha
   11     1   8.0  800000 /opt/b/beta
   12     1   7.0  700000 /opt/c/gamma
   13     1   6.0  600000 /opt/d/delta
   14     1   5.0  500000 /opt/e/epsilon
`);
    const u = summarize(rows, { ...base, runPids: [], top: 3, withReactor: true });
    expect(u.mem.map((c) => c.label)).toEqual(['alpha', 'beta', 'gamma', 'Reactor']);
    expect(u.memOthers).toBe(2);
    expect(u.cpuOthers).toBe(2);
  });
});
