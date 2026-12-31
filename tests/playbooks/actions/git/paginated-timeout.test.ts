// @req FR:playbook-actions-git/github-pr-get.large-pr.timeout
// @req NFR:playbook-actions-git/performance.timeouts

import { GitHubActionBase } from '@playbooks/actions/git/base';
import { execFileSync, execSync } from 'child_process';

jest.mock('child_process', () => ({
  execSync: jest.fn(),
  execFileSync: jest.fn(),
}));

/** Exposes the protected command runners */
class Probe extends GitHubActionBase<Record<string, never>, string> {
  static actionType = 'github-probe';
  protected getActionName() { return 'GitHubProbe'; }
  protected validateConfig() {}
  protected async executeGitHubOperation() { return ''; }
  protected getSuccessMessage() { return 'ok'; }
  protected formatResultValue(d: string) { return d; }
  gh(args: string[]) { return this.executeGh(args); }
  command(command: string) { return this.executeCommand(command); }
}

describe('gh call time limits', () => {
  const mockExecFile = execFileSync as jest.MockedFunction<typeof execFileSync>;
  const mockExec = execSync as jest.MockedFunction<typeof execSync>;
  const ghTimeout = () => (mockExecFile.mock.calls[0][2] as { timeout: number }).timeout;
  const commandTimeout = () => (mockExec.mock.calls[0][1] as { timeout: number }).timeout;

  beforeEach(() => {
    mockExecFile.mockReset().mockReturnValue('' as any);
    mockExec.mockReset().mockReturnValue('' as any);
  });

  // @req NFR:playbook-actions-git/performance.timeouts
  it('limits a call that reads one response to 15 seconds', () => {
    new Probe().gh(['pr', 'view', '16', '--json', 'number']);
    expect(ghTimeout()).toBe(15_000);
  });

  // @req FR:playbook-actions-git/github-pr-get.large-pr.timeout
  it('gives a call that reads every page of a list at least 5 minutes', () => {
    new Probe().gh(['api', 'repos/acme/widgets/pulls/16/comments', '--paginate', '--slurp']);
    expect(ghTimeout()).toBeGreaterThanOrEqual(5 * 60 * 1000);
  });

  // @req FR:playbook-actions-git/github-pr-get.large-pr.timeout
  it('applies the same limits to shell command strings', () => {
    new Probe().command('gh api --paginate repos/acme/widgets/issues');
    expect(commandTimeout()).toBeGreaterThanOrEqual(5 * 60 * 1000);

    mockExec.mockClear();
    new Probe().command('gh repo view --json nameWithOwner');
    expect(commandTimeout()).toBe(15_000);
  });

  // @req FR:playbook-actions-git/github-pr-get.large-pr.timeout
  it('does not treat a value that contains --paginate as the flag', () => {
    new Probe().gh(['pr', 'comment', '16', '--body', 'use --paginate here']);
    expect(ghTimeout()).toBe(15_000);
  });

  // @req FR:playbook-actions-git/github-pr-get.large-pr.timeout.checks
  it('gives a call that reads the status check rollup at least 60 seconds', () => {
    new Probe().gh(['pr', 'view', '16', '--json', 'number,statusCheckRollup,mergeable']);
    expect(ghTimeout()).toBeGreaterThanOrEqual(60_000);

    new Probe().command('gh pr view 16 --json statusCheckRollup');
    expect(commandTimeout()).toBeGreaterThanOrEqual(60_000);
  });

  // @req FR:playbook-actions-git/github-pr-get.large-pr.timeout
  it('names the time limit when a call times out', () => {
    mockExecFile.mockImplementation(() => {
      throw Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' });
    });
    let message = '';
    try {
      new Probe().gh(['api', 'repos/acme/widgets/pulls/16/comments', '--paginate']);
    } catch (error: any) {
      message = error.message;
    }
    expect(message).toMatch(/timed out after 300 seconds/);
  });
});
