/**
 * Route `catalyst pr queue` to the PR library CLI. Never falls through to the PR reconcile command.
 */

import { spawn } from 'child_process';
import * as path from 'path';
import { Config } from '../../core/config';
import { CatalystError } from '../../core/errors';

/**
 * Arguments after `pr queue` when the command line is `pr queue ...`, else null.
 * @req FR:reactor/queue/list.@cli
 * @req FR:reactor/queue/list.@cli.route
 */
export function matchPrQueue(args: string[]): string[] | null {
  const words = args.filter((a) => !a.startsWith('-'));
  if (words[0] !== 'pr' || (words[1] !== 'queue')) {return null;}
  const pr = args.indexOf('pr');
  const sub = args.findIndex((a, i) => i > pr && a === 'queue');
  return args.filter((_, i) => i !== pr && i !== sub);
}

/**
 * The library's bin script: `CATALYST_QUEUE_BIN`, else the installed `@xerilium/catalyst-queue` package.
 * @req FR:reactor/queue/list.@cli.bin
 */
export function resolveQueueBin(bin: string = Config.env.CATALYST_QUEUE_BIN): string {
  if (bin) {return bin;}
  try {
    const pkgPath = require.resolve('@xerilium/catalyst-queue/package.json');
    const pkg = require(pkgPath) as { bin?: Record<string, string> | string };
    const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['catalyst-queue'];
    if (rel) {return path.join(path.dirname(pkgPath), rel);}
  } catch {
    // fall through to the error below
  }
  throw new CatalystError(
    'The PR library is not installed',
    'MissingDependency',
    'Install @xerilium/catalyst-queue, or set CATALYST_QUEUE_BIN to its bin script.'
  );
}

/** Run the library CLI with the remaining flags; resolves to its exit code. */
export function runPrQueue(rest: string[], bin: string = resolveQueueBin()): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, 'queue', ...rest], { stdio: 'inherit' });
    child.on('error', () => resolve(1));
    child.on('close', (code) => resolve(code ?? 1));
  });
}
