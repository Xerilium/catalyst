import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { matchPrQueue, resolveQueueBin, runPrQueue } from '../../../../src/cli/commands/pr-queue';
import { CatalystError } from '../../../../src/core/errors';

describe('matchPrQueue', () => {
  // @req FR:reactor/queue/list.@cli
  it('matches `pr queue` and returns the flags after it', () => {
    expect(matchPrQueue(['pr', 'queue', '--json'])).toEqual(['--json']);
    expect(matchPrQueue(['pr', 'queue', '--md', '--config', 'p.json'])).toEqual(['--md', '--config', 'p.json']);
    expect(matchPrQueue(['--json', 'pr', 'queue'])).toEqual(['--json']);
  });
  // @req FR:reactor/queue/list.@cli.route
  it('never matches the reconcile command', () => {
    expect(matchPrQueue(['pr'])).toBeNull();
    expect(matchPrQueue(['pr', '331'])).toBeNull();
    expect(matchPrQueue(['pr', '--all'])).toBeNull();
    expect(matchPrQueue(['pr', '--dry-run', 'needs-work'])).toBeNull();
    expect(matchPrQueue(['check'])).toBeNull();
  });
});

describe('resolveQueueBin', () => {
  // @req FR:reactor/queue/list.@cli.bin
  it('takes CATALYST_QUEUE_BIN from the Genesis environment config', () => {
    const saved = process.env.CATALYST_QUEUE_BIN;
    process.env.CATALYST_QUEUE_BIN = '/x/bin.mjs';
    try { expect(resolveQueueBin()).toBe('/x/bin.mjs'); } finally { if (saved === undefined) delete process.env.CATALYST_QUEUE_BIN; else process.env.CATALYST_QUEUE_BIN = saved; }
  });
  it('fails with guidance when the library is not installed', () => {
    expect(() => resolveQueueBin('')).toThrow(CatalystError);
    expect(() => resolveQueueBin('')).toThrow(/not installed/);
  });
});

describe('runPrQueue', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-queue-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('runs the bin with `queue` and the flags, and returns its exit code', async () => {
    const bin = path.join(dir, 'bin.js');
    fs.writeFileSync(bin, `process.exit(process.argv.slice(2).join(' ') === 'queue --json' ? 7 : 1);`);
    expect(await runPrQueue(['--json'], bin)).toBe(7);
  });
  it('throws the install guidance when no library is found', () => {
    const saved = process.env.CATALYST_QUEUE_BIN;
    delete process.env.CATALYST_QUEUE_BIN;
    try { expect(() => runPrQueue([])).toThrow(CatalystError); } finally { if (saved !== undefined) process.env.CATALYST_QUEUE_BIN = saved; }
  });
  it('returns 1 when the bin fails to start', async () => {
    expect(await runPrQueue([], path.join(dir, 'missing.js'))).toBe(1);
  });
});
