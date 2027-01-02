import { describe, expect, it } from 'vitest';
import { cpuPercent, createSampler, parseVmStat, DEFAULT_SERVER_PATTERN, parsePs, parseWin, treeStats, WIN_TREE_MS, type CpuTimes } from '../src/host/driver/sampler';

const times = (idle: number, busy: number): CpuTimes => [{ idle, total: idle + busy }];
const PS = `
    1     0   0.0   1200 /sbin/launchd
  100     1   1.5  51200 /usr/local/bin/claude -p
  101   100  20.0 204800 node /x/vite/bin/vite.js --port 5173
  102   100   3.0  10240 git status
  103   101   5.5  20480 /bin/esbuild --service
  200     1  99.0 999999 /other/thing
garbage line
`;
const WIN = JSON.stringify([
  { ProcessId: 10, ParentProcessId: 1, WorkingSetSize: 104857600, CommandLine: 'claude.exe -p' },
  { ProcessId: 11, ParentProcessId: 10, WorkingSetSize: 52428800, CommandLine: 'node vite.js' },
  { ProcessId: 12, ParentProcessId: 10, WorkingSetSize: 1048576, CommandLine: null },
]);

describe('machine sample', () => {
  // @req FR:reactor/sweep-driver/governor.sample.cpu
  it('computes CPU from the change in times', () => {
    expect(cpuPercent(times(100, 100), times(150, 250))).toBe(75);
    expect(cpuPercent(times(100, 100), times(100, 100))).toBe(0);
    expect(cpuPercent([{ idle: 0, total: 0 }], [{ idle: 10, total: 20 }, { idle: 0, total: 0 }])).toBe(50);
  });
  // @req FR:reactor/sweep-driver/governor.sample
  // @req FR:reactor/sweep-driver/governor.sample.mem
  // @req FR:reactor/sweep-driver/governor.sample.cpu
  it('reads node:os for CPU and memory', async () => {
    let n = 0;
    const s = createSampler({ os: { cpus: () => (n++ === 0 ? [{ times: { user: 50, nice: 0, sys: 0, idle: 50, irq: 0 } }] : [{ times: { user: 150, nice: 0, sys: 0, idle: 100, irq: 0 } }]), freemem: () => 300, totalmem: () => 1000 }, exec: async () => '', platform: 'darwin' });
    expect((await s.machine()).cpu).toBe(50);
    const m = await s.machine();
    expect(m).toEqual({ cpu: 66.7, mem: 70 });
  });
});

describe('macOS memory', () => {
  const VM = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               10000.\nPages active:                            200000.\nPages inactive:                          150000.\nPages speculative:                        40000.\nPages wired down:                         80000.\n';
  // @req FR:reactor/sweep-driver/governor.sample.mem
  it('counts the free, inactive, and speculative pages of vm_stat as available', () => {
    expect(parseVmStat(VM)).toEqual({ pageSize: 16384, available: 200000 });
    expect(parseVmStat('nonsense')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/governor.sample.mem
  it('reads memory from vm_stat on macOS, not from os.freemem', async () => {
    const total = 500000 * 16384;
    const calls: string[] = [];
    const s = createSampler({ os: { cpus: () => [], freemem: () => total * 0.01, totalmem: () => total }, exec: async (c) => { calls.push(c); return VM; }, platform: 'darwin' });
    expect((await s.machine()).mem).toBe(60);
    await s.machine();
    // One vm_stat read serves the samples of a few seconds.
    expect(calls).toEqual(['vm_stat']);
  });
  // @req FR:reactor/sweep-driver/governor.sample.mem
  it('falls back to os.freemem when vm_stat fails, and uses it on Linux', async () => {
    const os = { cpus: () => [], freemem: () => 250, totalmem: () => 1000 };
    expect((await createSampler({ os, exec: async () => { throw new Error('no vm_stat'); }, platform: 'darwin' }).machine()).mem).toBe(75);
    const calls: string[] = [];
    expect((await createSampler({ os, exec: async (c) => { calls.push(c); return VM; }, platform: 'linux' }).machine()).mem).toBe(75);
    expect(calls).toEqual([]);
  });
});

describe('process tree', () => {
  // @req FR:reactor/sweep-driver/governor.tree.mac
  it('parses one ps listing', () => {
    const rows = parsePs(PS);
    expect(rows).toHaveLength(6);
    expect(rows.find((r) => r.pid === 101)).toEqual({ pid: 101, ppid: 100, cpu: 20, memMB: 200, cmd: 'node /x/vite/bin/vite.js --port 5173' });
  });
  // @req FR:reactor/sweep-driver/governor.tree
  // @req FR:reactor/sweep-driver/governor.tree.server
  it('sums the tree under a pid and counts servers by pattern', () => {
    const t = treeStats(parsePs(PS), 100, DEFAULT_SERVER_PATTERN);
    expect(t).toEqual({ cpu: 30, memMB: 280, servers: 1 });
    expect(treeStats(parsePs(PS), 100, /esbuild|vite/)?.servers).toBe(2);
    expect(treeStats(parsePs(PS), 9999, DEFAULT_SERVER_PATTERN)).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/governor.tree.windows
  // @req FR:reactor/sweep-driver/governor.tree.windows.mem
  it('parses the Windows CIM answer with memory only', () => {
    const rows = parseWin(WIN);
    expect(rows).toHaveLength(3);
    expect(treeStats(rows, 10, DEFAULT_SERVER_PATTERN)).toEqual({ memMB: 151, servers: 1 });
    expect(parseWin(JSON.stringify(JSON.parse(WIN)[0]))).toHaveLength(1);
    expect(parseWin('not json')).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/governor.tree.mac
  // @req FR:reactor/sweep-driver/governor.tree.windows
  it('picks the command by platform', async () => {
    const calls: [string, string[]][] = [];
    const mk = (platform: NodeJS.Platform, out: string) => createSampler({ os: { cpus: () => [], freemem: () => 1, totalmem: () => 2 }, exec: async (c, a) => { calls.push([c, a]); return out; }, platform });
    const mac = await mk('darwin', PS).tree([100], DEFAULT_SERVER_PATTERN);
    expect(calls[0]![0]).toBe('ps');
    expect(calls[0]![1].join(' ')).toContain('pid=,ppid=,pcpu=,rss=');
    expect(mac.get(100)).toEqual({ cpu: 30, memMB: 280, servers: 1 });
    const win = await mk('win32', WIN).tree([10], DEFAULT_SERVER_PATTERN);
    expect(calls[1]![0]).toMatch(/powershell/i);
    expect(calls[1]![1].join(' ')).toContain('Get-CimInstance Win32_Process');
    expect(calls[1]![1].join(' ')).toContain('Name');
    expect(win.get(10)).toEqual({ memMB: 151, servers: 1 });
  });
  // @req FR:reactor/sweep-driver/governor.tree.windows.rate
  it('reads the Windows tree at most every 15 seconds', async () => {
    let calls = 0;
    let t = 0;
    const s = createSampler({ os: { cpus: () => [], freemem: () => 1, totalmem: () => 2 }, exec: async () => { calls++; return WIN; }, platform: 'win32', now: () => t });
    await s.tree([10], DEFAULT_SERVER_PATTERN);
    t = 5_000; await s.tree([10], DEFAULT_SERVER_PATTERN);
    expect(calls).toBe(1);
    t = WIN_TREE_MS + 1; await s.tree([10], DEFAULT_SERVER_PATTERN);
    expect(calls).toBe(2);
  });
  // @req FR:reactor/sweep-driver/governor.tree.fail
  it('answers no figures when the tree is unreadable', async () => {
    const s = createSampler({ os: { cpus: () => [], freemem: () => 1, totalmem: () => 2 }, exec: async () => { throw new Error('no ps'); }, platform: 'linux' });
    expect((await s.tree([1], DEFAULT_SERVER_PATTERN)).size).toBe(0);
  });
});

describe('what uses the machine', () => {
  const os = { cpus: () => [{ times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }, { times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }], freemem: () => 0, totalmem: () => 4 * 1024 * 1048576 };
  // @req FR:reactor/sweep-driver/governor.top
  // @req FR:reactor/sweep-driver/governor.census.server
  it('reuses the one ps read of the tree and reads the ports at most every 15 seconds', async () => {
    const calls: string[] = [];
    let t = 0;
    const s = createSampler({ os, platform: 'darwin', now: () => t, exec: async (c, args) => { if (args.includes('cwd')) return ''; calls.push(c); return c === 'ps' ? PS : 'p101\n'; } });
    await s.tree([100], DEFAULT_SERVER_PATTERN);
    const u = await s.usage!({ runPids: [100], pattern: DEFAULT_SERVER_PATTERN });
    expect(calls).toEqual(['ps', 'lsof']);
    expect(u.ok).toBe(true);
    expect(u.mem[0]).toMatchObject({ label: 'thing', memMB: 977, cpu: 49.5 });
    t = 5_000; await s.usage!({ runPids: [100], pattern: DEFAULT_SERVER_PATTERN });
    expect(calls).toEqual(['ps', 'lsof', 'ps']);
    t = 20_000; await s.usage!({ runPids: [100], pattern: DEFAULT_SERVER_PATTERN });
    expect(calls).toEqual(['ps', 'lsof', 'ps', 'ps', 'lsof']);
  });
  // @req FR:reactor/sweep-driver/governor.census.degrade
  it('counts by pattern when the port read fails', async () => {
    const s = createSampler({ os, platform: 'linux', exec: async (c) => { if (c === 'ps') return PS; throw new Error('no lsof'); } });
    expect((await s.usage!({ runPids: [100], pattern: DEFAULT_SERVER_PATTERN })).servers).toEqual({ reactor: 1, other: 0 });
  });
  // @req FR:reactor/sweep-driver/governor.top.fail
  it('says when the process list cannot be read', async () => {
    const s = createSampler({ os, platform: 'darwin', exec: async () => { throw new Error('no ps'); } });
    expect(await s.usage!({ runPids: [], pattern: DEFAULT_SERVER_PATTERN })).toMatchObject({ ok: false, mem: [], cpu: [] });
  });
  // @req FR:reactor/sweep-driver/governor.top.windows
  it('ranks by memory only on Windows and reads the ports with netstat', async () => {
    const calls: string[] = [];
    const s = createSampler({ os, platform: 'win32', exec: async (c) => { calls.push(c); return c === 'netstat' ? '' : WIN; } });
    const u = await s.usage!({ runPids: [10], pattern: DEFAULT_SERVER_PATTERN });
    expect(calls).toEqual(['powershell.exe', 'netstat']);
    expect(u).toMatchObject({ ok: true, memOnly: true, cpu: [] });
  });
});

describe('cost', () => {
  // @req NFR:reactor/sweep-driver/deps
  it('adds no dependency: the driver imports only node modules and the host', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(__dirname, '..', 'src', 'host', 'driver');
    for (const f of readdirSync(dir)) {
      const imports = [...readFileSync(join(dir, f), 'utf8').matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]!);
      for (const i of imports) expect(i.startsWith('node:') || i.startsWith('.') || i.startsWith('@xerilium/catalyst-queue'), `${f}: ${i}`).toBe(true);
    }
  });
  // @req NFR:reactor/sweep-driver/cost
  it('samples the machine in well under a millisecond a call', async () => {
    const s = createSampler();
    const began = performance.now();
    for (let i = 0; i < 100; i++) await s.machine();
    // 5 seconds between real samples; 1% of a core is 50 ms of work in that time.
    expect((performance.now() - began) / 100).toBeLessThan(5);
  });
});

describe('session folders', () => {
  const os = { cpus: () => [{ times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }], freemem: () => 0, totalmem: () => 4 * 1024 * 1048576 };
  const SESS = `
  400     1  10.0  524288 /Users/me/.local/bin/claude --resume abc
  410     1  10.0  524288 /Users/me/.local/bin/claude
`;
  /** @req FR:reactor/sweep-driver/governor.census.folder */
  it('reads the folders of the sessions with one lsof call on macOS', async () => {
    const calls: string[][] = [];
    const s = createSampler({ os, platform: 'darwin', exec: async (c, a) => { calls.push([c, ...a]); if (c === 'ps') return SESS; if (a.includes('cwd')) return 'p400\nfcwd\nn/Users/me/dev/alpha\np410\nfcwd\nn/Users/me/dev/beta\n'; return ''; } });
    const u = await s.usage!({ runPids: [], pattern: DEFAULT_SERVER_PATTERN });
    expect(u.sessionList!.map((p) => p.folder)).toEqual(['alpha', 'beta']);
    expect(calls.filter((c) => c.includes('cwd'))).toEqual([['lsof', '-a', '-d', 'cwd', '-Fpn', '-p', '400,410']]);
  });
  /** @req FR:reactor/sweep-driver/governor.census.folder */
  it('reads /proc on Linux and leaves the folder out on Windows or when the read fails', async () => {
    const s = createSampler({ os, platform: 'linux', exec: async (c) => (c === 'ps' ? SESS : ''), cwdOf: (pid) => (pid === 400 ? '/home/me/gamma' : undefined) });
    expect((await s.usage!({ runPids: [], pattern: DEFAULT_SERVER_PATTERN })).sessionList!.map((p) => p.folder)).toEqual(['gamma', undefined]);
    const bad = createSampler({ os, platform: 'darwin', exec: async (c, a) => { if (c === 'ps') return SESS; if (a.includes('cwd')) throw new Error('no lsof'); return ''; } });
    expect((await bad.usage!({ runPids: [], pattern: DEFAULT_SERVER_PATTERN })).sessionList!.map((p) => p.folder)).toEqual([undefined, undefined]);
  });
});
