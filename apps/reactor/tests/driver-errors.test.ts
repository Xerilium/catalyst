import { describe, expect, it } from 'vitest';
import { crashed, errorLine } from '../src/host/driver/errors';

/** The output of `catalyst pr` that ended on an uncaught exception, as Node.js prints it. */
const CRASH = [
  'Reading PR 1213...',
  '/home/u/.npm/_npx/1/node_modules/@xerilium/catalyst/dist/cli.js:812',
  '      throw new Error(`gh api failed: ${stderr}`);',
  '            ^',
  '',
  'Error: gh api failed: HTTP 502 Bad Gateway',
  '    at run (/home/u/.npm/_npx/1/node_modules/@xerilium/catalyst/dist/cli.js:812:13)',
  '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5) {',
  '  code: 1,',
  "  stderr: 'HTTP 502 Bad Gateway'",
  '}',
  '',
  'Node.js v22.17.0',
].join('\n');

describe('errorLine', () => {
  // @req FR:reactor/sweep-driver/status.history.plain
  it('says the first line that names the error, with no stack frames, no Node.js footer, and no stray braces', () => {
    expect(errorLine(CRASH)).toBe('Error: gh api failed: HTTP 502 Bad Gateway.');
    expect(crashed(CRASH)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/status.history.plain
  it('says nothing for the tail that the old notice showed, so the notice falls back to the exit code', () => {
    expect(errorLine('}\nNode.js v22.17.0')).toBeUndefined();
    expect(errorLine('}\n\nNode.js v22.17.0\n')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/status.history.plain
  it('names a JSON parse crash and a plain error line, and keeps the last plain line when no line names an error', () => {
    expect(errorLine('undefined:1\n{"a":\n     ^\n\nSyntaxError: Unexpected end of JSON input\n    at JSON.parse (<anonymous>)\n\nNode.js v22.17.0')).toBe('SyntaxError: Unexpected end of JSON input.');
    expect(errorLine('Checking PR 7\nerror: PR 7 is closed')).toBe('error: PR 7 is closed.');
    expect(errorLine('Checking PR 7\nThe base branch moved.\n')).toBe('The base branch moved.');
    expect(crashed('The base branch moved.')).toBe(false);
  });
  it('cuts a long line', () => {
    expect(errorLine(`Error: ${'x'.repeat(400)}`)!.length).toBe(200);
  });
});
