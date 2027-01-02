import { describe, expect, it } from 'vitest';
import { etimeSeconds, folderName, inventoryOf } from '../src/host/driver/inventory';
import { DEFAULT_SERVER_PATTERN, parsePs, parseWin } from '../src/host/driver/sampler';

const NOW = Date.parse('2026-12-17T12:00:00Z');
// 50 is the host; 100 is a run under it with a vite server; 300 is Claude Desktop with its Claude Code; 400 is a terminal claude with a server.
const PS = `
   50     1   2.0  204800     02:00:00 /x/Electron.app/Contents/MacOS/Electron .
  100    50   4.0  102400        10:00 /Users/me/.local/bin/claude -p
  101   100  20.0  204800        09:00 node /w/node_modules/.bin/vite --port 5173
  300     1   1.0  102400   1-00:00:00 /Applications/Claude.app/Contents/MacOS/Claude
  301   300   0.0  102400     01:00:00 /Users/me/.local/bin/claude --output-format stream-json
  400     1   0.0   51200     05:00:00 -zsh
  401   400   0.0  102400     04:00:00 claude
  402   401   8.0   51200     03:00:00 node /p/node_modules/.bin/next dev
  403   401   0.0   51200     03:00:00 /Users/me/.local/bin/claude mcp
`;

describe('inventory', () => {
  /**
   * @req FR:reactor/sweep-driver/view.sessions
   * @req FR:reactor/sweep-driver/$session
   * @req FR:reactor/sweep-driver/view.sessions.name
   * @req FR:reactor/sweep-driver/view.sessions.kind
   * @req FR:reactor/sweep-driver/view.sessions.age
   * @req FR:reactor/sweep-driver/view.sessions.status
   * @req FR:reactor/sweep-driver/view.sessions.stop
   */
  it('lists each session with its kind, name, age, and status, Reactor first then the newest, and only Reactor runs stoppable', () => {
    const { sessions } = inventoryOf(parsePs(PS), { runs: [{ pid: 100, id: 'run1', key: 'o/r#5' }], hostPid: 50, pattern: DEFAULT_SERVER_PATTERN, listening: new Set(), folders: new Map([[401, '/Users/me/dev/app']]), cores: 4, now: NOW });
    expect(sessions.map((s) => [s.id, s.kind, s.kindLabel, s.name, s.status, s.owner, s.stoppable])).toEqual([
      ['run1', 'reactor', 'Reactor run', 'o/r#5', 'active', 'reactor', true],
      ['pid:301', 'desktop', 'Claude Desktop', 'Claude Code', 'idle', 'outside', false],
      ['pid:401', 'cli', 'CLI', 'app', 'active', 'outside', false],
    ]);
    expect(sessions[0]!.startedAt).toBe('2026-12-17T11:50:00.000Z');
    expect(sessions[0]!.cpu).toBe(24);
    expect(sessions.find((s) => s.pid === 401)!.folder).toBe('app');
  });
  /**
   * @req FR:reactor/sweep-driver/view.sessions.figures
   * @req FR:reactor/sweep-driver/view.sessions.figures.cost
   * @req FR:reactor/sweep-driver/view.sessions.run
   */
  it('sums the resident memory and the CPU of one core over the whole tree of each session, and gives any other session its own command line', () => {
    const { sessions } = inventoryOf(parsePs(PS), { runs: [{ pid: 100, id: 'run1', key: 'o/r#5' }], hostPid: 50, pattern: DEFAULT_SERVER_PATTERN, listening: new Set(), folders: new Map(), cores: 4, now: NOW });
    const by = (id: string) => sessions.find((s) => s.id === id)!;
    // The claude process and its vite child: 100 MB + 200 MB, 4% + 20% of one core.
    expect([by('run1').memMB, by('run1').cpu]).toEqual([300, 24]);
    // The terminal claude, its next server, and its MCP helper.
    expect([by('pid:401').memMB, by('pid:401').cpu]).toEqual([200, 8]);
    // A run gets its command from the registry; another session shows its own, with the home folder as `~`.
    expect(by('run1').command).toBeUndefined();
    expect(by('pid:301').command).toBe('~/.local/bin/claude --output-format stream-json');
    // Thousands of processes under one parent cost one pass.
    const big = Array.from({ length: 20_000 }, (_, i) => `${1000 + i}     1   0.0  1024        01:00 sleep 1`).join('\n');
    const t = performance.now();
    inventoryOf(parsePs(`${PS}\n${big}`), { runs: [], hostPid: 50, pattern: DEFAULT_SERVER_PATTERN, listening: new Set(), folders: new Map(), cores: 4, now: NOW });
    expect(performance.now() - t).toBeLessThan(2000);
  });
  // @req FR:reactor/sweep-driver/view.servers
  // @req FR:reactor/sweep-driver/$server
  it('lists each server with the session up its parent chain, and never an argument', () => {
    const { servers } = inventoryOf(parsePs(PS), { runs: [{ pid: 100, id: 'run1', key: 'o/r#5' }], hostPid: 50, pattern: DEFAULT_SERVER_PATTERN, listening: new Set(), folders: new Map(), cores: 4, now: NOW });
    expect(servers.map((s) => [s.pid, s.owner, s.sessionId, s.command])).toEqual([[101, 'reactor', 'run1', 'node vite …'], [402, 'outside', 'pid:401', 'node next …']]);
    expect(JSON.stringify(servers)).not.toContain('5173');
  });
  // @req FR:reactor/sweep-driver/view.sessions.age
  it('reads the age of a process on macOS, Linux, and Windows', () => {
    expect(etimeSeconds('05')).toBeUndefined();
    expect(etimeSeconds('01:02')).toBe(62);
    expect(etimeSeconds('1-01:00:00')).toBe(90000);
    expect(parsePs('  7  1  0.0  1024  10:00 claude')[0]).toMatchObject({ etimeS: 600, cmd: 'claude' });
    expect(parsePs('  7  1  0.0  1024 claude')[0]).toMatchObject({ cmd: 'claude' });
    const win = parseWin(JSON.stringify([{ ProcessId: 9, ParentProcessId: 1, CommandLine: 'claude.exe', CreationDate: `/Date(${NOW - 60_000})/` }]), NOW);
    expect(win[0]!.etimeS).toBe(60);
  });
  // @req FR:reactor/sweep-driver/view.sessions.name
  it('names the folder on Windows and Unix paths', () => {
    expect(folderName('C:\\Users\\me\\dev\\app')).toBe('app');
    expect(folderName('/Users/me/dev/app')).toBe('app');
  });
});
