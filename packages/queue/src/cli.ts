/**
 * `catalyst-queue queue [--json] [--md]`: read GitHub, build the queue, print it.
 */
import { readFileSync } from 'node:fs';
import type { Fetch } from './github';
import { renderMd } from './render';
import { loadPolicy, readQueue } from './read';

export interface CliIo { out(s: string): void; err(s: string): void; fetch: Fetch; env: NodeJS.ProcessEnv; now(): Date; readFile(p: string): string; searchGapMs?: number }

export const nodeIo = (): CliIo => ({
  out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s),
  fetch: (url, init) => fetch(url, init), env: process.env, now: () => new Date(), readFile: (p) => readFileSync(p, 'utf8'),
});

/**
 * Returns the exit code.
 * @req FR:reactor/queue/list.@cli
 * @req FR:reactor/queue/list.json
 * @req FR:reactor/queue/list.md
 * @req FR:reactor/queue/list.exit
 * @req FR:reactor/queue/list.@cli.config
 */
export async function main(argv: string[], io: CliIo = nodeIo()): Promise<number> {
  const [cmd, ...flags] = argv;
  if (cmd !== 'queue') { io.err('Usage: catalyst-queue queue [--json] [--md] [--config <file>]\n'); return 2; }
  const at = flags.indexOf('--config');
  if (at >= 0 && (!flags[at + 1]?.length || flags[at + 1]!.startsWith('--'))) { io.err('Usage: catalyst-queue queue [--json] [--md] [--config <file>]\n'); return 2; }
  try {
    // Policy: flat `queue.*` keys, from a JSON file if given, over the defaults. @req FR:reactor/queue/policy.@config
    const file = at >= 0 ? flags[at + 1] : undefined;
    const { list } = await readQueue(io, loadPolicy(file, io));
    io.out(flags.includes('--json') ? `${JSON.stringify(list, null, 2)}\n` : renderMd(list));
    return 0;
  } catch (e) {
    io.err(`${e instanceof Error ? e.message : 'Read failed.'}\n`);
    return 1;
  }
}
