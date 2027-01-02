// @req FR:playbook-actions-git/labels.merge
// @req FR:playbook-actions-git/labels.no-shell
// @req FR:playbook-actions-git/labels.merge.pace
// @req FR:playbook-actions-git/common.validation

import { GitHubLabelMergeAction } from '@playbooks/actions/git/label-merge-action.js';
import { execFileSync, execSync } from 'child_process';
import type { MockedFunction } from 'vitest';

vi.mock('child_process', () => ({
  execSync: vi.fn(),
  execFileSync: vi.fn(),
}));

describe('GitHubLabelMergeAction', () => {
  const mockExecFile = execFileSync as MockedFunction<typeof execFileSync>;
  const mockExec = execSync as MockedFunction<typeof execSync>;
  let action: GitHubLabelMergeAction;

  beforeEach(() => {
    action = new GitHubLabelMergeAction();
    mockExecFile.mockReset();
    mockExec.mockReset();
  });

  it('adds the standard label to every issue and PR, then deletes the duplicate', async () => {
    mockExecFile.mockImplementation(((_cmd: string, args: string[]) =>
      args[1] === '--paginate' ? '12\n34\n' : '') as any);

    const result = await action.execute({
      name: 'Status: ▶️ Ready',
      into: 'Status: ✅ Ready',
      repository: 'acme/widgets',
    });

    expect(result.code).toBe('Success');
    expect(result.value).toEqual({ name: 'Status: ▶️ Ready', into: 'Status: ✅ Ready', moved: 2 });
    const calls = mockExecFile.mock.calls.map((c) => c[1] as string[]);
    expect(calls[0]).toEqual([
      'api', `repos/acme/widgets/labels/${encodeURIComponent('Status: ✅ Ready')}`, '--jq', '.name',
    ]);
    expect(calls[1]).toEqual([
      'api', '--paginate', '-X', 'GET', 'repos/acme/widgets/issues',
      '-f', 'labels=Status: ▶️ Ready', '-f', 'state=all', '-f', 'per_page=100',
      '--jq', '.[] | select(any(.labels[]; .name == "Status: ✅ Ready") | not) | .number',
    ]);
    expect(calls[2]).toEqual([
      'api', '-X', 'POST', 'repos/acme/widgets/issues/12/labels', '-f', 'labels[]=Status: ✅ Ready',
    ]);
    expect(calls[3]).toEqual([
      'api', '-X', 'POST', 'repos/acme/widgets/issues/34/labels', '-f', 'labels[]=Status: ✅ Ready',
    ]);
    expect(calls[4]).toEqual(['label', 'delete', 'Status: ▶️ Ready', '-R', 'acme/widgets', '--yes']);
    expect(mockExec).not.toHaveBeenCalled();
  });

  it('pauses between writes on a large batch', async () => {
    vi.useFakeTimers();
    try {
      const items = Array.from({ length: 51 }, (_, i) => i + 1).join('\n');
      mockExecFile.mockImplementation(((_cmd: string, args: string[]) =>
        args[1] === '--paginate' ? items : '') as any);
      const done = action.execute({ name: 'a', into: 'b', repository: 'acme/widgets' });
      await vi.advanceTimersByTimeAsync(800 * 51);
      const result = await done;
      expect(result.value).toEqual({ name: 'a', into: 'b', moved: 51 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('deletes a duplicate nothing carries', async () => {
    mockExecFile.mockReturnValue('' as any);
    const result = await action.execute({ name: 'a', into: 'b', repository: 'acme/widgets' });
    expect(result.value).toEqual({ name: 'a', into: 'b', moved: 0 });
    expect(mockExecFile).toHaveBeenCalledTimes(3);
  });

  // @req FR:playbook-actions-git/labels.merge.target
  it('changes nothing when the target label does not exist', async () => {
    mockExecFile.mockImplementation((() => {
      throw new Error('HTTP 404: Not Found');
    }) as any);
    const result = await action.execute({ name: 'a', into: 'b', repository: 'acme/widgets' });
    expect(result.code).toBe('GitHubLabelMergeTargetMissing');
    expect(mockExecFile).toHaveBeenCalledTimes(1);
  });

  // @req FR:playbook-actions-git/labels.merge.resume
  it('skips items that already carry the target, so a rerun resumes', async () => {
    mockExecFile.mockImplementation(((_cmd: string, args: string[]) =>
      args[1] === '--paginate' ? '34\n' : '') as any);
    const result = await action.execute({ name: 'a', into: 'b', repository: 'acme/widgets' });
    expect(result.value).toEqual({ name: 'a', into: 'b', moved: 1 });
    const calls = mockExecFile.mock.calls.map((c) => c[1] as string[]);
    expect(calls[1][calls[1].length - 1]).toBe('.[] | select(any(.labels[]; .name == "b") | not) | .number');
  });

  it('requires a name and a different target', async () => {
    expect((await action.execute({ name: ' ', into: 'b' } as any)).code).toBe('GitHubLabelMergeConfigInvalid');
    expect((await action.execute({ name: 'a' } as any)).code).toBe('GitHubLabelMergeConfigInvalid');
    expect((await action.execute({ name: 'a', into: 'a' })).code).toBe('GitHubLabelMergeConfigInvalid');
    expect(mockExecFile).not.toHaveBeenCalled();
  });

  it('keeps the duplicate when relabeling fails', async () => {
    mockExecFile.mockImplementation(((_cmd: string, args: string[]) => {
      if (args[1] === '--paginate') return '12\n';
      if (args[1] === 'repos/acme/widgets/labels/b') return 'b';
      throw new Error('Command failed: forbidden');
    }) as any);
    const result = await action.execute({ name: 'a', into: 'b', repository: 'acme/widgets' });
    expect(result.code).not.toBe('Success');
    expect(result.code).not.toBe('GitHubLabelMergeTargetMissing');
    const calls = mockExecFile.mock.calls.map((c) => c[1] as string[]);
    expect(calls.some((c) => c[0] === 'label' && c[1] === 'delete')).toBe(false);
  });

  // @req FR:playbook-actions-git/labels.merge.comma
  it('refuses a name with a comma, which the issues filter would split', async () => {
    const result = await action.execute({ name: 'a, b', into: 'c', repository: 'acme/widgets' });
    expect(result.code).toBe('GitHubLabelMergeConfigInvalid');
    expect(mockExecFile).not.toHaveBeenCalled();
  });

  it('has name as primary property', () => {
    expect(GitHubLabelMergeAction.actionType).toBe('github-label-merge');
    expect(GitHubLabelMergeAction.primaryProperty).toBe('name');
  });
});
