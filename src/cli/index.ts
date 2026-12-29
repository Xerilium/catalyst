/**
 * Catalyst CLI entry point
 * @req FR:cli.entry
 * @req FR:cli.help
 * @req FR:cli.version
 * @req FR:cli.verbosity
 * @req FR:cli.global
 * @req FR:cli.plugin-stale
 * @req FR:cli.plugin-version
 */

import { Command, Option } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import type { RunOptions, TraceabilityOptions, DepsOptions, IndexOptions, CheckOptions } from './types';
import { runCommand } from './commands/run';
import { traceabilityCommand } from './commands/traceability';
import { depsCommand } from './commands/deps';
import { indexCommand } from './commands/index';
import { checkCommand } from './commands/check';
import { prActCommand } from './commands/pr';
import { prReportCommand } from './commands/pr-report';
import { registerDynamicCommands } from './commands/dynamic';
import { formatError, getExitCode } from './utils/errors';
import { generateBanner } from './utils/output';
import { getStalePluginWarning } from './utils/plugin-version';
import { checkPluginPin, resolveProjectRoot, resolveStartDir } from '../ai/plugin/bootstrap';
import { CatalystError } from '../core/errors';
import { Config } from '../core/config';
import { LogLevel, LogManager, ConsoleLogger } from '../core/logging';
import type { Logger } from '../core/logging';

/**
 * Get package version from package.json
 */
function getVersion(): string {
  try {
    // Candidate package.json locations:
    // - `../package.json` — installed tarball (cli/ lives at package root)
    // - `../../package.json` — dist/cli/ during local build
    // - `../../../package.json` — src/cli/ during dev (tsconfig outDir=./src)
    const locations = [
      path.join(__dirname, '..', 'package.json'),
      path.join(__dirname, '..', '..', 'package.json'),
      path.join(__dirname, '..', '..', '..', 'package.json'),
    ];

    for (const loc of locations) {
      if (fs.existsSync(loc)) {
        const pkg = JSON.parse(fs.readFileSync(loc, 'utf-8'));
        if (pkg.name === '@xerilium/catalyst' && pkg.version) {
          return pkg.version;
        }
      }
    }
    return '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Create and configure the CLI program
 * @req FR:cli.entry
 * @req FR:cli.help
 * @req FR:cli.version
 */
export function createProgram(logLevel?: LogLevel, playbookLogger?: Logger): Command {
  const program = new Command();

  program
    .name('catalyst')
    .description('Catalyst AI execution framework')
    .version(getVersion(), '--version', 'Display version number')
    .option('-q, --quiet', 'Suppress all output except errors')
    .option('--json', 'Output in compact JSON format (for piping)')
    .option('-v, --verbose', 'Enable verbose output (-v info, -vv verbose, -vvv debug, -vvvv trace)')
    .option('--debug', 'Enable debug output (same as -vvv)')
    .option('--diagnostics', 'Include framework instrumentation logs (suppressed by default)')
    .addHelpText('beforeAll', generateBanner());

  // Run command
  // @req FR:run.execute
  program
    .command('run <playbook-id>')
    .description('Execute a playbook by ID')
    .option('-i, --input <key=value>', 'Playbook input (repeatable)', collect, [])
    .option('-q, --quiet', 'Suppress all output except errors')
    .option('--dry-run', 'Preview playbook steps without executing')
    .addOption(new Option('--what-if', 'Deprecated alias of --dry-run').hideHelp())
    .action(async (playbookId: string, options: RunOptions) => {
      // Inherit global options from parent
      const parentOpts = program.opts();
      if (parentOpts.quiet) {
        options.quiet = true;
      }
      if (parentOpts.json) {
        options.json = true;
      }
      if (logLevel !== undefined && logLevel >= LogLevel.debug) {
        (options as any).debug = true;
      }

      await runCommand(playbookId, options, playbookLogger);
    });

  // Traceability command
  // @req FR:cli-engine/traceability.execute
  program
    .command('traceability [feature]')
    .description('Run requirement traceability analysis')
    .option('--min-priority <priority>', 'Minimum priority level (P1-P5)')
    .action(async (feature: string | undefined, options: TraceabilityOptions) => {
      // Inherit global options from parent
      // @req FR:cli-engine/traceability.output
      const parentOpts = program.opts();
      if (parentOpts.quiet) {
        options.quiet = true;
      }
      if (parentOpts.json) {
        options.json = true;
      }
      if (parentOpts.verbose) {
        options.verbose = true;
      }

      await traceabilityCommand(feature, options);
    });

  // Deps command
  // @req FR:cli-engine/deps.execute
  // @req FR:req-traceability/deps.output.command
  program
    .command('deps [feature]')
    .description('Show cross-feature dependency graph')
    .option('--format <format>', 'Output format: text, json, mermaid', 'text')
    .option('--reverse', 'Show reverse dependencies')
    .action(async (feature: string | undefined, options: DepsOptions) => {
      const parentOpts = program.opts();
      if (parentOpts.json) {
        options.format = 'json';
      }

      await depsCommand(feature, options);
    });

  // Index command
  // @req FR:cli-engine/index.execute
  program
    .command('index')
    .description('Generate .xe/features/README.md from spec frontmatter')
    .action(async (options: IndexOptions) => {
      const parentOpts = program.opts();
      if (parentOpts.quiet) {options.quiet = true;}
      await indexCommand(options);
    });

  // Check command
  // @req FR:cli-check/check.@cli
  program
    .command('check [feature]')
    .description('Run document-quality rules and report findings by severity')
    .option('--rules <patterns>', 'Comma-separated rule IDs or namespace.* wildcards')
    .option('--fix', 'Apply rule fixes, then report what is left')
    .action(async (feature: string | undefined, options: CheckOptions) => {
      // @req FR:cli-check/check.quiet
      // @req FR:cli-check/check.json
      const parentOpts = program.opts();
      if (parentOpts.quiet) {options.quiet = true;}
      if (parentOpts.json) {options.json = true;}
      await checkCommand(feature, options);
    });

  // Register dynamic commands from cli-commands directory
  // @req FR:cli.dynamic
  registerDynamicCommands(program, logLevel, playbookLogger);

  // `pr act` joins the dynamic `pr` command; `catalyst pr <n>` still reconciles.
  // @req FR:cli-pr-actions/run.@cli
  const pr = program.commands.find((c) => c.name() === 'pr') ?? program.command('pr').description('Pull request commands');
  pr
    .command('act <number> <action>')
    .description('Run one saved action (done, review, approve, autopilot, sweep) on a PR through the quality gates')
    .option('--json', 'Output in compact JSON format')
    .action(async (number: string, action: string, options: { json?: boolean }) => {
      const parentOpts = program.opts();
      await prActCommand(number, action, { quiet: parentOpts.quiet, json: parentOpts.json || options.json });
    });

  // `pr report` joins the same command, so `catalyst pr report 7` never parses as a PR number.
  pr
    .command('report <number>')
    .description('Record, or print, what an AI review found about a PR')
    .option('--set <file>', 'JSON file that holds the record to save')
    .option('--json', 'Output in compact JSON format')
    .action(async (number: string, options: { set?: string; json?: boolean }) => {
      const parentOpts = program.opts();
      await prReportCommand(number, { quiet: parentOpts.quiet, json: parentOpts.json || options.json, set: options.set });
    });

  // Show help if no command provided
  program.action(() => {
    program.help();
  });

  return program;
}

/**
 * Collect multiple values for repeatable options
 */
function collect(value: string, previous: string[]): string[] {
  return previous.concat([value]);
}

function isQuiet(args: string[]): boolean {
  return args.includes('-q') || args.includes('--quiet');
}

/**
 * Determine log level from CLI arguments
 * @req FR:cli.verbosity
 *
 * -v    = info (level 1) - info, warnings, errors
 * -vv   = verbose (level 2) - step flow
 * -vvv  = debug (level 3) - interpolation details
 * -vvvv = trace (level 4) - everything
 */
function getLogLevelFromArgs(args: string[]): LogLevel {
  // Check for --quiet first (takes precedence)
  if (isQuiet(args)) {
    return LogLevel.error;
  }

  // Check for --debug flag
  if (args.includes('--debug')) {
    return LogLevel.debug;
  }

  // Count -v flags
  let verboseCount = 0;
  for (const arg of args) {
    if (arg === '-v' || arg === '--verbose') {
      verboseCount = 1;
    } else if (arg.startsWith('-v') && !arg.startsWith('--')) {
      // Handle -vv, -vvv, -vvvv
      const vCount = (arg.match(/v/g) || []).length;
      verboseCount = Math.max(verboseCount, vCount);
    }
  }

  // Map count to level
  switch (verboseCount) {
    case 0:
      return LogLevel.error; // Default: errors only
    case 1:
      return LogLevel.info;
    case 2:
      return LogLevel.verbose;
    case 3:
      return LogLevel.debug;
    default:
      return LogLevel.trace; // 4+
  }
}

/**
 * Detect whether framework diagnostic logs should be surfaced.
 * @req FR:cli.global
 */
function getDiagnosticsFromArgs(args: string[]): boolean {
  if (args.includes('--diagnostics')) {return true;}
  return Config.env.CATALYST_DIAGNOSTICS;
}

/**
 * Main CLI entry point
 * @req FR:cli.entry
 * @req FR:cli.global
 */
export async function main(args: string[]): Promise<void> {
  // Resolve log level from CLI arguments
  const logLevel = getLogLevelFromArgs(args);
  const diagnostics = getDiagnosticsFromArgs(args);

  // Framework logger: surfaces only when --diagnostics (or CATALYST_DIAGNOSTICS) is set.
  // Otherwise silent so playbook log output isn't lost in framework noise.
  const frameworkLogger = new ConsoleLogger(diagnostics ? logLevel : LogLevel.silent);
  LogManager.setFramework(frameworkLogger);

  // Playbook logger: user-facing output (log actions + CLI status messages) at -v level.
  const playbookLogger = new ConsoleLogger(logLevel);
  const logger = playbookLogger;
  const program = createProgram(logLevel, playbookLogger);

  // @req FR:cli.plugin-stale
  // LogLevel.error is the default, so quiet must be read from the args themselves
  const silenced = isQuiet(args) || args.some(a => ['--json', '--version', '-V', '--help', '-h'].includes(a));
  if (!silenced) {
    const stale = getStalePluginWarning(getVersion());
    if (stale) {process.stderr.write(`Warning: ${stale}\n`);}

    // @req FR:cli-engine/cli.plugin-version
    if (['check', 'init'].includes(args.find(a => !a.startsWith('-')) ?? '')) {
      const pin = checkPluginPin({ root: resolveProjectRoot(resolveStartDir(process.env, process.cwd())) });
      if (pin.message) {process.stderr.write(`${pin.message}\n`);}
      if (pin.exitCode !== 0) {process.exit(pin.exitCode);}
    }
  }

  try {
    // Establish the playbook logger as the active scope for all CLI command
    // handlers so user-facing output (CLI status + playbook log actions)
    // resolves via LogManager.current(). Framework-internal code calls
    // LogManager.framework() to bypass this scope.
    await LogManager.scope(playbookLogger, () => program.parseAsync(args, { from: 'user' }));
    // Explicit exit on success — without this, idle HTTP keep-alive sockets
    // and stdin handles can delay process exit by 5-15 seconds.
    // Flush stdout before exiting to avoid truncating output.
    if (process.stdout.writableEnded) {
      process.exit(0);
    } else {
      process.stdout.write('', () => process.exit(0));
    }
  } catch (error) {
    if (error instanceof CatalystError) {
      logger.error('CLI', 'Main', formatError(error));
      process.exit(getExitCode(error));
    }

    // Unknown error
    if (error instanceof Error) {
      logger.error('CLI', 'Main', `Unexpected error: ${error.message}`);
      logger.debug('CLI', 'Main', 'Stack trace', { stack: error.stack });
    } else {
      logger.error('CLI', 'Main', `Unexpected error: ${String(error)}`);
    }
    process.exit(1);
  }
}

// Default export for launchers/catalyst.js
export default main;
