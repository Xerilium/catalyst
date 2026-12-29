/**
 * Unit tests for dynamic command discovery and registration
 * @req FR:cli.dynamic
 */

import * as fs from 'fs';
import { Command } from 'commander';
import {
  discoverCommands,
  readInputs,
  registerDynamicCommands,
  resolveCommandsDir,
} from '../../../../src/cli/commands/dynamic';

import { runCommand } from '../../../../src/cli/commands/run';

jest.mock('../../../../src/cli/commands/run');
const { resolveDryRun: realResolveDryRun } = jest.requireActual('../../../../src/cli/commands/run');
// Mock fs module
jest.mock('fs');
const mockFs = jest.mocked(fs);

describe('dynamic commands', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('discoverCommands', () => {
    // @req FR:cli.dynamic
    it('should discover .yaml files in commands directory', () => {
      mockFs.existsSync.mockReturnValue(true);
      (mockFs.readdirSync as jest.Mock).mockReturnValue([
        'init.yaml',
        'blueprint.yaml',
        'change.yaml'
      ]);

      const commands = discoverCommands('/test/cli-commands');

      expect(commands).toHaveLength(3);
      expect(commands).toContainEqual({
        name: 'init',
        path: '/test/cli-commands/init.yaml'
      });
      expect(commands).toContainEqual({
        name: 'blueprint',
        path: '/test/cli-commands/blueprint.yaml'
      });
      expect(commands).toContainEqual({
        name: 'change',
        path: '/test/cli-commands/change.yaml'
      });
    });

    // @req FR:cli.dynamic
    it('should discover .yml files in commands directory', () => {
      mockFs.existsSync.mockReturnValue(true);
      (mockFs.readdirSync as jest.Mock).mockReturnValue([
        'init.yml',
        'blueprint.yml'
      ]);

      const commands = discoverCommands('/test/cli-commands');

      expect(commands).toHaveLength(2);
      expect(commands).toContainEqual({
        name: 'init',
        path: '/test/cli-commands/init.yml'
      });
      expect(commands).toContainEqual({
        name: 'blueprint',
        path: '/test/cli-commands/blueprint.yml'
      });
    });

    // @req FR:cli.dynamic
    it('should derive command name from filename without extension', () => {
      mockFs.existsSync.mockReturnValue(true);
      (mockFs.readdirSync as jest.Mock).mockReturnValue([
        'start-project.yaml',
        'my-command.yml'
      ]);

      const commands = discoverCommands('/test/cli-commands');

      expect(commands).toContainEqual({
        name: 'start-project',
        path: '/test/cli-commands/start-project.yaml'
      });
      expect(commands).toContainEqual({
        name: 'my-command',
        path: '/test/cli-commands/my-command.yml'
      });
    });

    // @req FR:cli.dynamic
    it('should ignore non-yaml files', () => {
      mockFs.existsSync.mockReturnValue(true);
      (mockFs.readdirSync as jest.Mock).mockReturnValue([
        'init.yaml',
        'readme.md',
        '.gitkeep',
        'script.js'
      ]);

      const commands = discoverCommands('/test/cli-commands');

      expect(commands).toHaveLength(1);
      expect(commands[0].name).toBe('init');
    });

    // @req FR:cli.dynamic
    it('should return empty array for empty directory', () => {
      mockFs.existsSync.mockReturnValue(true);
      (mockFs.readdirSync as jest.Mock).mockReturnValue([]);

      const commands = discoverCommands('/test/cli-commands');

      expect(commands).toEqual([]);
    });

    // @req FR:cli.dynamic
    it('should return empty array for non-existent directory', () => {
      mockFs.existsSync.mockReturnValue(false);

      const commands = discoverCommands('/test/cli-commands');

      expect(commands).toEqual([]);
      expect(mockFs.readdirSync).not.toHaveBeenCalled();
    });
  });

  describe('readInputs', () => {
    const read = (yaml: string) => {
      mockFs.readFileSync.mockReturnValue(yaml);
      return readInputs('/test/cli-commands/init.yaml');
    };

    // @req FR:cli-engine/cli.dynamic.input-flags
    it('reads the YAML shorthand each command playbook uses', () => {
      expect(
        read(`name: init
inputs:
  - string: platform
    description: AI platform to set up
    required: false
    allowed: [claude-code, cursor]
  - boolean: skip-checks
    description: Skip the checks
steps: []
`),
      ).toEqual([
        {
          name: 'platform',
          type: 'string',
          string: 'platform',
          description: 'AI platform to set up',
          required: false,
          allowed: ['claude-code', 'cursor'],
        },
        { name: 'skip-checks', type: 'boolean', boolean: 'skip-checks', description: 'Skip the checks' },
      ]);
    });

    // @req FR:cli-engine/cli.dynamic.input-flags
    it('reads the explicit name/type form too', () => {
      expect(read('inputs:\n  - name: tag\n    type: string\n')).toEqual([{ name: 'tag', type: 'string' }]);
    });

    // @req FR:cli-engine/cli.dynamic.input-flags
    it.each([
      ['no inputs block', 'name: init\nsteps: []\n'],
      ['inputs that is not a list', 'inputs: nope\n'],
      ['an entry with no usable name', 'inputs:\n  - description: orphan\n'],
      ['unparseable YAML', 'inputs: [\n  - :::\n'],
    ])('contributes no options for %s, so --help still works', (_label, yaml) => {
      expect(read(yaml)).toEqual([]);
    });

    // @req FR:cli-engine/cli.dynamic.input-flags
    it('contributes no options when the file cannot be read', () => {
      mockFs.readFileSync.mockImplementation(() => {
        throw new Error('ENOENT');
      });
      expect(readInputs('/missing.yaml')).toEqual([]);
    });
  });

  describe('registerDynamicCommands', () => {
    /** Register one playbook whose declared inputs come from `yaml`. */
    const register = (yaml: string): Command => {
      mockFs.existsSync.mockReturnValue(true);
      (mockFs.readdirSync as jest.Mock).mockReturnValue(['init.yaml']);
      mockFs.readFileSync.mockReturnValue(yaml);
      const program = new Command();
      program.exitOverride();
      registerDynamicCommands(program);
      return program.commands.find((c) => c.name() === 'init') as Command;
    };

    const optionFlags = (cmd: Command) => cmd.options.map((o) => o.flags);

    // @req FR:cli-engine/cli.dynamic.input-flags
    it('adds one option per declared input, typed by the input', () => {
      const init = register(
        'inputs:\n  - string: platform\n    description: AI platform\n  - boolean: dry-run\n',
      );

      expect(optionFlags(init)).toContain('--platform <value>');
      expect(optionFlags(init)).toContain('--dry-run');
    });

    // @req FR:cli-engine/cli.dynamic.input-flags
    it('lists allowed values in the option description', () => {
      const init = register('inputs:\n  - string: platform\n    description: AI platform\n    allowed: [a, b]\n');
      const platform = init.options.find((o) => o.flags === '--platform <value>');

      expect(platform?.description).toBe('AI platform (a, b)');
    });

    // An input named `quiet` or `input` would shadow the command's own flag.
    // @req FR:cli-engine/cli.dynamic.input-flags
    it('skips inputs that collide with the command\'s own options', () => {
      const init = register('inputs:\n  - boolean: quiet\n  - string: input\n  - string: json\n  - string: keep\n');

      expect(optionFlags(init)).toContain('--keep <value>');
      expect(optionFlags(init)).toEqual(expect.not.arrayContaining(['--json <value>', '--input <value>']));
      expect(init.options.filter((o) => o.flags.includes('quiet'))).toHaveLength(1);
    });

    // @req FR:cli-engine/cli.dynamic.input-flags
    it('skips input names that are not safe option names', () => {
      const init = register('inputs:\n  - string: Platform\n  - string: "with space"\n  - string: ok-name\n');

      expect(optionFlags(init)).toContain('--ok-name <value>');
      expect(optionFlags(init).filter((f) => /Platform|space/.test(f))).toEqual([]);
    });

    // @req FR:cli.dynamic
    it('keeps the generic -i, --input option', () => {
      expect(optionFlags(register('inputs:\n  - string: platform\n'))).toContain('-i, --input <key=value>');
    });
  });

  describe('positional argument', () => {
    const run = async (yaml: string, argv: string[]) => {
      mockFs.existsSync.mockReturnValue(true);
      (mockFs.readdirSync as jest.Mock).mockReturnValue(['pr.yaml']);
      mockFs.readFileSync.mockReturnValue(yaml);
      const program = new Command();
      program.exitOverride();
      registerDynamicCommands(program);
      await program.parseAsync(['node', 'catalyst', 'pr', ...argv]);
      const calls = (runCommand as jest.Mock).mock.calls;
      return calls[calls.length - 1][1].input as string[];
    };
    const REQUIRED = 'inputs:\n  - number: pr-number\n    required: true\n  - string: other\n';
    const MANY =
      'inputs:\n  - string: first\n  - number: second\n  - boolean: flag\n  - string: third\n';

    // @req FR:cli-engine/cli.dynamic.positional
    it('takes the first input as a positional argument', async () => {
      expect(await run(REQUIRED, ['193'])).toEqual(['pr-number=193']);
    });

    // @req FR:cli-engine/cli.dynamic.positional
    it('takes every input positionally, in declaration order, skipping booleans', async () => {
      expect(await run(MANY, ['a', '2', 'c'])).toEqual(['first=a', 'second=2', 'third=c']);
      expect(await run(MANY, ['a'])).toEqual(['first=a']);
      expect(await run(MANY, ['a', '--flag'])).toEqual(['first=a', 'flag=true']);
    });

    // @req FR:cli-engine/cli.dynamic.positional.precedence
    it('takes the named flag first, then -i, then the positional argument', async () => {
      expect(await run(REQUIRED, ['193', '--pr-number', '7'])).toEqual(['pr-number=7']);
      expect(await run(REQUIRED, ['193', '-i', 'pr-number=9'])).toEqual(['pr-number=193', 'pr-number=9']);
      expect(await run(REQUIRED, ['-i', 'pr-number=9', '--pr-number', '7'])).toEqual(['pr-number=9', 'pr-number=7']);
      expect(await run(MANY, ['a', '2', '--second', '5'])).toEqual(['first=a', 'second=5']);
    });

    // @req FR:cli-engine/cli.dynamic.positional
    it('adds no positional argument when no input is declared', async () => {
      expect(await run('steps: []\n', [])).toEqual([]);
    });
  });

  describe('dry-run flag', () => {
    const parse = async (yaml: string, argv: string[]) => {
      mockFs.existsSync.mockReturnValue(true);
      (mockFs.readdirSync as jest.Mock).mockReturnValue(['demo.yaml']);
      mockFs.readFileSync.mockReturnValue(yaml);
      const program = new Command();
      program.exitOverride();
      registerDynamicCommands(program);
      await program.parseAsync(['node', 'catalyst', 'demo', ...argv]);
      const calls = (runCommand as jest.Mock).mock.calls;
      return {
        command: program.commands.find((c) => c.name() === 'demo') as Command,
        options: calls[calls.length - 1][1],
      };
    };

    // @req FR:cli-engine/cli.dynamic.dry-run
    it('registers --dry-run and passes it as the run option', async () => {
      const { command, options } = await parse('steps: []\n', ['--dry-run']);

      expect(command.options.map((o) => o.flags)).toContain('--dry-run');
      expect(options.dryRun).toBe(true);
    });

    // @req FR:cli-engine/cli.dynamic.dry-run.alias
    it('keeps --what-if as a hidden alias', async () => {
      const { command, options } = await parse('steps: []\n', ['--what-if']);
      const alias = command.options.find((o) => o.flags === '--what-if');

      expect(alias?.hidden).toBe(true);
      expect(options.whatIf).toBe(true);
    });

    // @req FR:cli-engine/cli.dynamic.dry-run
    it('hands --dry-run to a playbook that declares a dry-run input', async () => {
      const { command, options } = await parse('inputs:\n  - boolean: dry-run\n', ['--dry-run']);

      expect(command.options.filter((o) => o.flags === '--dry-run')).toHaveLength(1);
      expect(options.input).toEqual(['dry-run=true']);
      expect(options.dryRun).toBeUndefined();
    });
  });

  describe('resolveDryRun', () => {
    // @req FR:cli-engine/run.dry-run
    it('is on for --dry-run and quiet about it', () => {
      const warn = jest.fn();

      expect(realResolveDryRun({ dryRun: true }, warn)).toBe(true);
      expect(warn).not.toHaveBeenCalled();
    });

    // @req FR:cli-engine/run.dry-run.alias
    it('is on for --what-if and warns that it is deprecated', () => {
      const warn = jest.fn();

      expect(realResolveDryRun({ whatIf: true }, warn)).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('--dry-run'));
    });

    // @req FR:cli-engine/run.dry-run
    it('is off without either flag', () => {
      expect(realResolveDryRun({}, jest.fn())).toBe(false);
    });
  });

  describe('resolveCommandsDir', () => {
    // @req FR:cli.dynamic
    it('should return path relative to module location', () => {
      const dir = resolveCommandsDir();

      // Should end with cli-commands
      expect(dir).toMatch(/cli-commands$/);
    });
  });
});
