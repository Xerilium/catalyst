/**
 * The real `catalyst` program with the shipped `pr` command and its subcommands.
 */

import type { Command } from 'commander';
import { createProgram } from '../../../../src/cli/index';
import { runCommand } from '../../../../src/cli/commands/run';

jest.mock('../../../../src/cli/commands/run');

const run = jest.mocked(runCommand);

/** Parse `catalyst {argv}` and return what reached the terminal. */
async function parse(argv: string[]): Promise<string> {
  let output = '';
  const capture = (text: unknown): boolean => {
    output += String(text);
    return true;
  };
  const program = createProgram();
  const prepare = (command: Command): void => {
    command.exitOverride().configureOutput({ writeOut: capture, writeErr: capture });
    command.commands.forEach(prepare);
  };
  prepare(program);
  const log = jest.spyOn(console, 'log').mockImplementation((text) => capture(`${text}\n`));
  try {
    await program.parseAsync(argv, { from: 'user' });
  } catch (error) {
    if ((error as { exitCode?: number }).exitCode !== 0) { throw new Error(output || String(error)); }
  } finally {
    log.mockRestore();
  }
  return output;
}

/** The playbook file and options of the only command that ran. */
function ran() {
  expect(run).toHaveBeenCalledTimes(1);
  const [playbook, options] = run.mock.calls[0];
  return { playbook: playbook.replace(/.*cli-commands\//, ''), options };
}

describe('catalyst pr', () => {
  beforeEach(() => run.mockReset());

  // @req FR:cli-engine/cli.dynamic.subcommands.bare
  // @req FR:cli-engine/pr.@cli
  it.each([
    [[], []],
    [['456'], ['pr-number=456']],
    [['456', '--skip-merge'], ['pr-number=456', 'skip-merge=true']],
    [['--skip-merge', '456'], ['pr-number=456', 'skip-merge=true']],
    [['--all', '--dry-run'], ['all=true', 'dry-run=true']],
    [['--pr-number', '456'], ['pr-number=456']],
    [['-i', 'pr-number=456'], ['pr-number=456']],
  ])('runs the reconcile playbook for %j', async (args, input) => {
    await parse(['pr', ...args]);

    expect(ran().playbook).toBe('pr.yaml');
    expect(ran().options.input).toEqual(input);
  });

  // @req FR:cli-engine/pr.sync
  it.each([
    [[]],
    [['456']],
    [['456', '--skip-merge']],
    [['--all', '--dry-run']],
  ])('runs pr sync %j the same as pr', async (args) => {
    await parse(['pr', ...args]);
    const bare = ran();
    run.mockReset();
    await parse(['pr', 'sync', ...args]);

    expect(ran().playbook).toBe('pr.yaml');
    expect(ran().options).toEqual(bare.options);
  });

  // @req FR:cli-engine/cli.dynamic.subcommands
  // @req FR:cli-pr/comment.@cli
  it('runs pr comment with its own positional arguments and flags', async () => {
    await parse(['pr', 'comment', '456', '--body', 'Hi', '--type', 'Loop']);

    expect(ran().playbook).toBe('pr/comment.yaml');
    expect(ran().options.input).toEqual(['pr-number=456', 'body=Hi', 'type=Loop']);
  });

  // @req FR:cli-engine/cli.dynamic.subcommands
  // @req FR:cli-pr/block.@cli
  it('runs pr block', async () => {
    await parse(['pr', 'block', '456', '--blocked-by', '#450']);

    expect(ran().playbook).toBe('pr/block.yaml');
    expect(ran().options.input).toEqual(['pr-number=456', 'blocked-by=#450']);
  });

  // The bare command also declares --dry-run; it must not take the subcommand's flag.
  // @req FR:cli-engine/cli.dynamic.subcommands
  it.each([['comment'], ['block']])('gives --dry-run to pr %s', async (name) => {
    await parse(['pr', name, '456', '--dry-run']);

    expect(ran().options.dryRun).toBe(true);
    expect(ran().options.input).toEqual(['pr-number=456']);
  });

  // @req FR:cli-pr/marker.@cli
  it('prints the marker for pr marker', async () => {
    const output = await parse(['pr', 'marker', '--type', 'Status', '--platform', 'claude']);

    expect(output).toContain('<!-- catalyst:comment v=1 type=Status platform=Claude -->');
    expect(run).not.toHaveBeenCalled();
  });

  // @req FR:cli-engine/cli.dynamic.subcommands.help
  it('lists the usage, description and options of every form in pr --help', async () => {
    const help = await parse(['pr', '--help']);

    expect(help).toContain('Usage: catalyst pr [pr-number] [options] | [command]');
    expect(help).toContain('Usage: catalyst pr sync [options] [pr-number]');
    expect(help).toContain('--skip-merge');
    expect(help).toContain('Reconcile pull requests');
    for (const name of ['comment', 'block', 'marker', 'retarget', 'state']) {
      expect(help).toContain(`Usage: catalyst pr ${name} `);
    }
    expect(help).toContain('--thread-state <value>');
    expect(help).toContain('native blocked-by dependency');
    expect(help).toContain('--severity <severity>');
    expect(help).toContain('(required)');
    // An unquoted ` #` in YAML starts a comment and cuts the description
    expect(help.replace(/\s+/g, ' ')).toContain('owner/repo#N, #N or N');
  });

  // @req FR:cli-engine/pr.help
  it('lists the subcommands under "For agents" in pr --help', async () => {
    const help = await parse(['pr', '--help']);
    const listed = help.split('For agents:\n')[1]?.split(/\n\s*\n/)[0] ?? '';

    expect([...listed.matchAll(/^ {2}(\S+)/gm)].map((m) => m[1]).sort()).toEqual(['block', 'comment', 'marker', 'retarget', 'state', 'sync']);
  });

  // @req FR:cli-engine/pr.help.sync
  it('lists sync as the default that can merge', async () => {
    const help = await parse(['pr', '--help']);

    expect(help).toMatch(/^ {2}sync [^\n]*\(default\)[^\n]*can merge/m);
  });

  // @req FR:cli-engine/pr.retarget
  // @req FR:cli-engine/pr.retarget.alias
  it.each([[['pr', 'retarget']], [['pr-retarget']]])('runs the retarget playbook for %j', async (command) => {
    await parse([...command, '456', '--dry-run']);

    expect(ran().playbook).toBe('pr/retarget.yaml');
    expect(ran().options.input).toEqual(['pr-number=456', 'dry-run=true']);
  });

  // @req FR:cli-engine/pr.help
  it('shows pr as the only PR command in top-level help', async () => {
    const help = await parse(['--help']);

    expect([...help.matchAll(/^ {2}(pr\S*)/gm)].map((m) => m[1])).toEqual(['pr']);
  });

  // @req FR:cli-pr/state.@cli
  it('runs pr state with a PR number and a patch', async () => {
    await parse(['pr', 'state', '456', '--patch', '{}']);

    expect(ran().playbook).toBe('pr/state.yaml');
    expect(ran().options.input).toEqual(['pr-number=456', 'patch={}']);
  });

  // @req FR:cli-engine/cli.dynamic.subcommands
  it.each(['pr-comment', 'pr-block', 'pr-marker', 'pr-state'])('has no top-level %s command', (name) => {
    expect(createProgram().commands.map((c) => c.name())).not.toContain(name);
  });
});
