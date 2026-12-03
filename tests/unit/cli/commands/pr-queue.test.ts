import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { matchPrQueue, resolvePrBin, runPrQueue } from '../../../../src/cli/commands/pr-queue';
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

describe('resolvePrBin', () => {
  it('takes CATALYST_PR_BIN first', () => expect(resolvePrBin({ CATALYST_PR_BIN: '/x/bin.mjs' })).toBe('/x/bin.mjs'));
  it('fails with guidance when the library is not installed', () => {
    expect(() => resolvePrBin({})).toThrow(CatalystError);
    expect(() => resolvePrBin({})).toThrow(/not installed/);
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
    delete process.env.CATALYST_PR_BIN;
    expect(() => runPrQueue([])).toThrow(CatalystError);
  });
  it('returns 1 when the bin fails to start', async () => {
    expect(await runPrQueue([], path.join(dir, 'missing.js'))).toBe(1);
  });
});
