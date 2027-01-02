import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hookSource } from '../src/host/driver/guard';

// @req FR:reactor/sweep-driver/switch.never.hook
describe('the hook of a run logs each refusal', () => {
  it('writes one line with the tool, the command cut to 300 characters, the rule, and the folder, and none for an allowed step', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hook-'));
    const file = join(dir, 'guard.cjs');
    const log = join(dir, 'logs', 'reactor.log');
    writeFileSync(file, hookSource());
    const run = (command: string) => spawnSync('node', [file], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }), encoding: 'utf8', env: { ...process.env, REACTOR_LOG_FILE: log } });
    expect(run('git status').status).toBe(0);
    expect(run(`gh pr merge 7 --squash # ${'x'.repeat(400)}`).status).toBe(2);
    const lines = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ event: 'guard.refused', where: 'run', tool: 'Bash', cwd: dir });
    expect(String(lines[0]!.command)).toHaveLength(300);
    expect(String(lines[0]!.rule)).toMatch(/merge/i);
  });
});
