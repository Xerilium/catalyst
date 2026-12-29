/**
 * Clean command: workspace inventory + phase-b report; --apply removes safe worktrees.
 * @req FR:cli-clean/inventory.@cli
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import type { CleanOptions } from '../types';
import {
  applyRemovals, confirmApply, collectInventory, toCsv, buildReport, classifyRow, folderSize,
} from '../../core/workspace/inventory';

function ask(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`${question} [y/N] `, (a) => { rl.close(); resolve(/^y(es)?$/i.test(a.trim())); });
  });
}

function expand(p: string): string {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : path.resolve(p);
}

/**
 * @req FR:cli-clean/inventory.@cli
 * @req FR:cli-clean/apply.scope
 * @req FR:cli-clean/apply.confirm
 */
export async function cleanCommand(options: CleanOptions): Promise<void> {
  const { rows, warnings } = collectInventory({
    root: expand(options.root ?? '.'),
    repos: options.repos,
  });
  const out = expand(options.out ?? '.xe/runs/clean-inventory.csv');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, toCsv(rows));

  const sizes: Record<string, number> = {};
  for (const r of rows) {if (classifyRow(r) === 'candidate') {sizes[r.folder] = folderSize(r.folder);}}
  for (const w of new Set(warnings)) {console.warn(`warning: ${w}`);}
  console.log(`inventory: ${rows.length} rows -> ${out}`);
  console.log(buildReport(rows, sizes, Boolean(options.apply)));

  if (!options.apply) {return;}
  const count = rows.filter((r) => classifyRow(r) === 'candidate').length;
  if (count === 0) {
    console.log('removed: 0');
    return;
  }
  const ok = await confirmApply({
    yes: Boolean(options.yes), interactive: process.stdin.isTTY === true, count, ask,
  });
  if (!ok) {
    console.log('removed: 0 (not confirmed)');
    return;
  }
  const results = applyRemovals(rows);
  for (const r of results) {console.log(`${r.status}\t${r.folder}\t${r.reason}`);}
  console.log(`removed: ${results.filter((r) => r.status === 'removed').length}`);
  console.log(`skipped: ${results.filter((r) => r.status === 'skipped').length}`);
  console.log(`failed: ${results.filter((r) => r.status === 'failed').length}`);
}
