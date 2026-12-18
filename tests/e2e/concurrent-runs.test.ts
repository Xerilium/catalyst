/**
 * E2E test for concurrent `catalyst run` processes sharing one working directory
 *
 * Regression test for #416: processes that started in the same millisecond got
 * the same run ID, so one run archived the shared state file out from under the others.
 *
 * @group e2e
 */

import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';

const launcher = path.resolve('dist/launchers/catalyst.js');

// Enough parallel starts to collide reliably on the pre-fix code (5 of 5 runs failed at 16, 3 of 5 at 6)
const RUN_COUNT = 16;

interface RunResult {
  code: number | null;
  output: string;
}

function runPlaybook(playbookPath: string, cwd: string): Promise<RunResult> {
  return new Promise(resolve => {
    const child = spawn('node', [launcher, 'run', playbookPath], { cwd });
    let output = '';
    child.stdout.on('data', d => (output += d));
    child.stderr.on('data', d => (output += d));
    child.on('close', code => resolve({ code, output }));
  });
}

describe('Concurrent playbook runs', () => {
  let workDir: string;
  let playbookPath: string;

  beforeAll(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-concurrent-'));
    playbookPath = path.join(workDir, 'concurrent.yaml');
    fs.writeFileSync(
      playbookPath,
      'name: concurrent\n' +
        'description: Return immediately\n' +
        'owner: test\n' +
        'steps:\n' +
        '  - return:\n' +
        '      done: true\n'
    );
  });

  afterAll(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  /**
   * @req FR:playbook-definition/persistence.run-id
   * @req FR:playbook-definition/persistence.archive
   */
  it('should complete and archive every run when many start at once in one directory', async () => {
    const results = await Promise.all(
      Array.from({ length: RUN_COUNT }, () => runPlaybook(playbookPath, workDir))
    );

    const failures = results.filter(r => r.code !== 0);
    expect(failures.map(f => f.output)).toEqual([]);

    // Every run got its own archive file
    const historyRoot = path.join(workDir, '.xe', 'runs', 'history');
    const archived: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.startsWith('run-')) archived.push(full);
      }
    };
    walk(historyRoot);
    expect(archived).toHaveLength(RUN_COUNT);
  }, 60000);
});
