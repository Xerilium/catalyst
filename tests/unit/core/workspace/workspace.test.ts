import {
  parseWorktreePorcelain,
  classifyRow,
  toCsv,
  buildReport,
  collectInventory,
  applyRemovals,
  confirmApply,
  type InventoryRow,
  type Exec,
} from '../../../../src/core/workspace/inventory';

const row = (o: Partial<InventoryRow> = {}): InventoryRow => ({
  repo: 'o/r', primary: false, type: 'worktree', branch: 'b', folder: '/d/r.wt/b',
  pr: '1', prState: 'MERGED', uncommitted: 0, unpushed: 0, lastCommit: '2026-01-01', ...o,
});

describe('parseWorktreePorcelain', () => {
  // @req FR:cli-clean/inventory.discover
  it('marks first entry primary and reads branch', () => {
    const out = parseWorktreePorcelain(
      'worktree /d/r\nHEAD abc\nbranch refs/heads/main\n\nworktree /d/r.wt/x\nHEAD def\nbranch refs/heads/xe/x\n\nworktree /d/r.wt/y\nHEAD 123\ndetached\n'
    );
    expect(out).toEqual([
      { path: '/d/r', branch: 'main', primary: true },
      { path: '/d/r.wt/x', branch: 'xe/x', primary: false },
      { path: '/d/r.wt/y', branch: 'HEAD', primary: false },
    ]);
  });
});

describe('classifyRow', () => {
  // @req FR:cli-clean/report.safe-candidate
  it.each(['MERGED', 'CLOSED'])('candidate when clean and %s', (s) => {
    expect(classifyRow(row({ prState: s as any }))).toBe('candidate');
  });
  // @req FR:cli-clean/report.never
  it('keeps primary, open, unknown', () => {
    expect(classifyRow(row({ primary: true }))).toBe('keep');
    expect(classifyRow(row({ prState: 'OPEN' }))).toBe('keep');
    expect(classifyRow(row({ prState: '' }))).toBe('keep');
  });
  // @req FR:cli-clean/report.never
  // @req FR:cli-clean/report.flagged
  it('flags dirty or unpushed, never candidate', () => {
    expect(classifyRow(row({ uncommitted: 2 }))).toBe('flagged');
    expect(classifyRow(row({ unpushed: 1 }))).toBe('flagged');
    expect(classifyRow(row({ unpushed: null }))).toBe('flagged');
  });
  // @req FR:cli-clean/report.never
  it('never flags primary clones as candidates even when merged', () => {
    expect(classifyRow(row({ primary: true, uncommitted: 3 }))).toBe('keep');
  });
});

describe('toCsv', () => {
  // @req FR:cli-clean/inventory.output
  it('writes header, quotes, and remove_candidate', () => {
    const csv = toCsv([row(), row({ prState: 'OPEN', branch: 'a,b' })]).split('\n');
    expect(csv[0]).toBe('repo,primary,type,branch,folder,pr,pr_state,uncommitted,unpushed,last_commit,remove_candidate');
    expect(csv[1]).toContain('"o/r","no","worktree","b"');
    expect(csv[1].endsWith('"yes"')).toBe(true);
    expect(csv[2]).toContain('"a,b"');
    expect(csv[2].endsWith('""')).toBe(true);
  });
});

describe('buildReport', () => {
  // @req FR:cli-clean/report.output
  // @req FR:cli-clean/report.size
  // @req FR:cli-clean/report.flagged
  it('lists candidates, counts, and GB', () => {
    const rows = [row(), row({ folder: '/d/dirty', uncommitted: 1 }), row({ prState: 'OPEN', folder: '/d/open' })];
    const out = buildReport(rows, { '/d/r.wt/b': 2 * 1024 ** 3 });
    expect(out).toContain('/d/r.wt/b');
    expect(out).not.toContain('/d/open');
    expect(out).toMatch(/candidates: 1/);
    expect(out).toMatch(/flagged: 1/);
    expect(out).toMatch(/2\.0 GB/);
  });
});

describe('applyRemovals', () => {
  const primary = row({ primary: true, type: 'clone', folder: '/d/r', branch: 'main', prState: '' });
  const mk = (over: Record<string, string | Error> = {}) => {
    const calls: { cwd: string; args: string[] }[] = [];
    const exec: Exec = {
      git: (cwd, args) => {
        calls.push({ cwd, args });
        const k = args.join(' ');
        const o = over[k];
        if (o instanceof Error) { throw o; }
        if (o !== undefined) { return o; }
        if (k === 'status --porcelain') { return ''; }
        if (k.startsWith('rev-list')) { return '0'; }
        return '';
      },
      gh: () => '',
    };
    return { exec, calls };
  };

  // @req FR:cli-clean/apply.scope
  // @req FR:cli-clean/apply.non-force
  // @req FR:cli-clean/apply.primary
  // @req FR:cli-clean/apply.branch
  it('removes only candidates, non-force, from the primary clone, never deletes branches, then prunes', () => {
    const { exec, calls } = mk();
    const res = applyRemovals([primary, row(), row({ folder: '/d/open', prState: 'OPEN' })], { exec, cwd: '/elsewhere' });
    expect(res.map((r) => r.status)).toEqual(['removed']);
    const rm = calls.find((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')!;
    expect(rm.cwd).toBe('/d/r');
    expect(rm.args).toEqual(['worktree', 'remove', '/d/r.wt/b']);
    expect(calls.some((c) => c.args.includes('--force') || c.args.includes('-f') || c.args.includes('-D'))).toBe(false);
    expect(calls.some((c) => c.args[0] === 'branch')).toBe(false);
    expect(calls.find((c) => c.args[1] === 'prune')!.cwd).toBe('/d/r');
    expect(calls.some((c) => c.args.includes('/d/open'))).toBe(false);
  });

  // @req FR:cli-clean/apply.recheck
  it('skips a candidate that became dirty or unpushed', () => {
    const dirty = applyRemovals([primary, row()], { exec: mk({ 'status --porcelain': ' M a' }).exec, cwd: '/x' });
    expect(dirty[0].status).toBe('skipped');
    const ahead = mk({ 'rev-list --count HEAD --not --remotes': '2' });
    expect(applyRemovals([primary, row()], { exec: ahead.exec, cwd: '/x' })[0].status).toBe('skipped');
    expect(ahead.calls.some((c) => c.args[1] === 'remove')).toBe(false);
  });

  // @req FR:cli-clean/apply.in-use
  it('skips a worktree containing the current directory', () => {
    const { exec, calls } = mk();
    const res = applyRemovals([primary, row()], { exec, cwd: '/d/r.wt/b/src' });
    expect(res[0]).toMatchObject({ status: 'skipped' });
    expect(res[0].reason).toMatch(/current/i);
    expect(calls.some((c) => c.args[1] === 'remove')).toBe(false);
  });

  // @req FR:cli-clean/apply.continue
  // @req FR:cli-clean/apply.branch
  it('reports failures and keeps going', () => {
    const { exec } = mk({ 'worktree remove /d/r.wt/a': new Error('locked') });
    const res = applyRemovals([primary, row({ folder: '/d/r.wt/a', branch: 'a' }), row()], { exec, cwd: '/x' });
    expect(res.map((r) => r.status)).toEqual(['failed', 'removed']);
    expect(res[1].reason).toMatch(/branch kept/i);
    expect(res[0].status).toBe('failed');
  });
});

describe('confirmApply', () => {
  // @req FR:cli-clean/apply.confirm
  it('skips prompt with yes; otherwise asks', async () => {
    const ask = jest.fn().mockResolvedValue(false);
    expect(await confirmApply({ yes: true, interactive: false, count: 2, ask })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(await confirmApply({ yes: false, interactive: true, count: 2, ask })).toBe(false);
    expect(ask).toHaveBeenCalled();
  });
  // @req FR:cli-clean/apply.confirm.non-interactive
  it('fails when confirmation needed but input not interactive', async () => {
    await expect(confirmApply({ yes: false, interactive: false, count: 1, ask: jest.fn() })).rejects.toThrow(/--yes/);
  });
});

describe('collectInventory', () => {
  const fsMock = {
    readdir: (d: string) => (d === '/root' ? ['r', 'plain'] : []),
    isGitRoot: (d: string) => d === '/root/r',
  };
  const mk = (gh: Exec['gh']): { exec: Exec; calls: string[][] } => {
    const calls: string[][] = [];
    return {
      calls,
      exec: {
        git: (cwd, args) => {
          calls.push(args);
          const k = args.join(' ');
          if (k === 'worktree list --porcelain') return 'worktree /root/r\nbranch refs/heads/main\n\nworktree /root/r.wt/x\nbranch refs/heads/xe/x\n';
          if (k === 'remote get-url origin') return 'git@github.com:o/r.git';
          if (k === 'status --porcelain') return cwd.endsWith('x') ? ' M a\n?? b\n' : '';
          if (k.startsWith('rev-list')) return '0';
          if (k.startsWith('log -1')) return '2026-02-02';
          return '';
        },
        gh,
      },
    };
  };

  // @req FR:cli-clean/inventory.discover
  // @req FR:cli-clean/inventory.git-state
  // @req FR:cli-clean/inventory.pr-state
  // @req FR:cli-clean/inventory.read-only
  it('builds rows and only runs read-only git commands', () => {
    const { exec, calls } = mk(() => JSON.stringify([{ number: 7, state: 'MERGED', headRefName: 'main', headRefOid: 'zzz' }]));
    const { rows, warnings } = collectInventory({ root: '/root', exec, fs: fsMock });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ repo: 'o/r', primary: true, branch: 'main', pr: '7', prState: 'MERGED' });
    expect(rows[1]).toMatchObject({ primary: false, uncommitted: 2, lastCommit: '2026-02-02' });
    expect(warnings).toEqual([]);
    const allowed = ['worktree', 'remote', 'status', 'rev-list', 'log', 'rev-parse'];
    expect(calls.every((a) => allowed.includes(a[0]) && !['remove', 'prune', 'add'].includes(a[1]))).toBe(true);
  });

  // @req FR:cli-clean/inventory.pr-state
  it('looks up PRs once per repo and matches by head oid for detached heads', () => {
    let ghCalls = 0;
    const base = mk(() => { ghCalls++; return JSON.stringify([{ number: 9, state: 'MERGED', headRefName: 'other', headRefOid: 'abc' }]); });
    const exec: Exec = { ...base.exec, git: (cwd, args) => (args[0] === 'rev-parse' ? 'abc' : base.exec.git(cwd, args)) };
    const { rows } = collectInventory({ root: '/root', exec, fs: fsMock });
    expect(ghCalls).toBe(1);
    expect(rows.every((r) => r.pr === '9')).toBe(true);
  });

  it('fails clearly when root is unreadable', () => {
    const bad = { ...fsMock, readdir: () => { throw new Error('ENOENT'); } };
    expect(() => collectInventory({ root: '/nope', exec: mk(() => '[]').exec, fs: bad })).toThrow(/cannot read root/);
  });

  // @req FR:cli-clean/inventory.degraded
  it('warns and blanks PR state when gh fails', () => {
    const { exec } = mk(() => { throw new Error('no gh'); });
    const { rows, warnings } = collectInventory({ root: '/root', exec, fs: fsMock });
    expect(rows[0].prState).toBe('');
    expect(warnings.length).toBeGreaterThan(0);
  });

  // @req FR:cli-clean/inventory.input
  it('filters by repo', () => {
    const { exec } = mk(() => '[]');
    const { rows } = collectInventory({ root: '/root', repos: 'nomatch', exec, fs: fsMock });
    expect(rows).toHaveLength(0);
  });
});
