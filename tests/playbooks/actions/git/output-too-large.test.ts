// @req FR:playbook-actions-git/errors.output-too-large
// @req FR:playbook-actions-git/github-pr-get.large-pr

import { GitHubActionBase } from '@playbooks/actions/git/base.js';
import { GitHubOutputTooLargeError, GitHubNetworkError } from '@playbooks/actions/git/errors.js';

/** Exposes the protected command runners; `fail` makes the operation throw a given error */
class Probe extends GitHubActionBase<{ command: string }, string> {
  static actionType = 'github-probe';
  static primaryProperty = 'command';
  fail?: unknown;
  protected getActionName() { return 'GitHubProbe'; }
  protected validateConfig() {}
  protected async executeGitHubOperation(config: { command: string }) {
    if (this.fail) { throw this.fail; }
    return this.executeCommand(config.command);
  }
  protected getSuccessMessage() { return 'ok'; }
  protected formatResultValue(d: string) { return d; }
  map(error: Error) { return this.mapExecutionError(error); }
}

describe('large command output', () => {
  // @req FR:playbook-actions-git/github-pr-get.large-pr
  it('reads more than 1 MB of command output without ENOBUFS', async () => {
    const mb = 3;
    const result = await new Probe().execute({ command: `node -e "process.stdout.write('x'.repeat(${mb} * 1024 * 1024))"` });
    expect(result.code).toBe('Success');
    expect((result.value as string).length).toBe(mb * 1024 * 1024);
  });

  // @req FR:playbook-actions-git/errors.output-too-large
  it('maps ENOBUFS to its own error, not a network error', () => {
    const cause = Object.assign(new Error('spawnSync gh ENOBUFS'), { code: 'ENOBUFS' });
    const mapped = new Probe().map(cause);
    expect(mapped).toBeInstanceOf(GitHubOutputTooLargeError);
    expect(mapped).not.toBeInstanceOf(GitHubNetworkError);
    expect(mapped.message).toMatch(/output exceeded/i);
    expect(mapped.guidance).toBeTruthy();
  });

  // @req FR:playbook-actions-git/errors.output-too-large
  it('maps Node maxBuffer overflow from exec to the same error', () => {
    const cause = Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
    expect(new Probe().map(cause)).toBeInstanceOf(GitHubOutputTooLargeError);
  });

  // @req FR:playbook-actions-git/errors.output-too-large
  it('reports the action code {Action}OutputTooLarge', async () => {
    const probe = new Probe();
    probe.fail = new GitHubOutputTooLargeError('gh output exceeded the buffer limit', 'Report a Catalyst bug');
    const result = await probe.execute({ command: '' });
    expect(result.code).toBe('GitHubProbeOutputTooLarge');
  });
});
