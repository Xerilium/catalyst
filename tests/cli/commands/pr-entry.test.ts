/**
 * Tests for `catalyst pr act` registration in the CLI entry point.
 */

import { main } from '../../../src/cli/index';

describe('catalyst pr act registration', () => {
  // @req FR:cli-pr-actions/run.@cli
  it('registers `pr act <number> <action>`', async () => {
    let help = '';
    jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      help += String(chunk);
      return true;
    }) as never);
    jest.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit');
    }) as never);
    await main(['pr', 'act', '--help']).catch(() => undefined);
    jest.restoreAllMocks();
    expect(help).toMatch(/Usage: catalyst pr act \[options\] <number> <action>/);
    expect(help).toContain('--json');
  });
});
