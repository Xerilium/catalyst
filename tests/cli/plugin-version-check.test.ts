/**
 * Tests for the plugin-vs-repo-pin check in the CLI entry point.
 *
 * @req FR:cli-engine/cli.plugin-version
 */

import { main } from '../../src/cli/index.js';
import { checkPluginPin } from '../../src/ai/plugin/bootstrap.js';
import { LogManager } from '../../src/core/logging/index.js';
import type { Mock } from 'vitest';

vi.mock('../../src/ai/plugin/bootstrap.js', async () => ({
  ...await vi.importActual<any>('../../src/ai/plugin/bootstrap.js'),
  checkPluginPin: vi.fn(),
}));

describe('plugin pin check in main()', () => {
  let stderr: string;
  beforeEach(() => {
    LogManager.reset();
    stderr = '';
    (checkPluginPin as Mock).mockReset().mockReturnValue({ exitCode: 0 });
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      stderr += String(chunk);
      return true;
    }) as never);
    vi.spyOn(process.stdout, 'write').mockImplementation((() => true) as never);
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([['check'], ['init']])('stops `catalyst %s` with exit 1 and the message', async command => {
    (checkPluginPin as Mock).mockReturnValue({ exitCode: 1, message: 'plugin is stale' });
    await expect(main([command])).rejects.toThrow('exit 1');
    expect(stderr).toContain('plugin is stale');
  });

  it('warns on stderr and still runs the command when the check only warns', async () => {
    (checkPluginPin as Mock).mockReturnValue({ exitCode: 0, message: 'local marketplace' });
    await main(['check', '--rules', 'nope-no-such-rule']).catch(() => undefined);
    expect(stderr).toContain('local marketplace');
  });

  it('does not check other commands', async () => {
    await main(['no-such-command']).catch(() => undefined);
    expect(checkPluginPin).not.toHaveBeenCalled();
  });

  it.each([['-q'], ['--quiet'], ['--json'], ['--version'], ['--help']])('is skipped with %s', async flag => {
    await main([flag, 'check']).catch(() => undefined);
    expect(checkPluginPin).not.toHaveBeenCalled();
  });
});
