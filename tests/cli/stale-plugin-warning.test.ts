/**
 * Tests for when the CLI entry point emits the stale-plugin warning.
 *
 * @req FR:cli.plugin-stale
 */

import { main } from '../../src/cli/index.js';
import { getStalePluginWarning } from '../../src/cli/utils/plugin-version.js';
import type { Mock } from 'vitest';

vi.mock('../../src/cli/utils/plugin-version.js');

describe('stale plugin warning in main()', () => {
  let stderr: string;
  beforeEach(() => {
    stderr = '';
    (getStalePluginWarning as Mock).mockReturnValue('plugin is stale');
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      stderr += String(chunk);
      return true;
    }) as never);
    vi.spyOn(process.stdout, 'write').mockImplementation((() => true) as never);
    vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit');
    }) as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it('writes the warning to stderr on a normal invocation', async () => {
    await main(['no-such-command']).catch(() => undefined);
    expect(getStalePluginWarning).toHaveBeenCalledTimes(1);
    expect(stderr).toContain('Warning: plugin is stale');
  });

  it.each([['-q'], ['--quiet'], ['--json'], ['--version'], ['--help']])(
    'is silent with %s',
    async flag => {
      await main([flag, 'no-such-command']).catch(() => undefined);
      expect(stderr).not.toContain('plugin is stale');
    }
  );
});
