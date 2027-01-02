import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand, hookSource } from '../src/host/driver/guard';
import { decide, hardRule } from '../src/host/chat/guard';

/** The mutation an agent writes to resolve a review thread. */
const MUTATION = `gh api graphql -f query='mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}' -f id=PRRT_kwDOabc123`;
const WITH_SUB = `${MUTATION} && gh api graphql -f query='query{viewer{login}}'`;
const none = () => undefined;

// @req FR:reactor/sweep-driver/resolve.guard
describe('resolveReviewThread through every layer of the guard', () => {
  it('passes the run guard, alone and in a chain', () => {
    expect(checkCommand(MUTATION, none)).toBeUndefined();
    expect(checkCommand(WITH_SUB, none)).toBeUndefined();
  });
  it('passes the chat guard', () => {
    expect(hardRule('Bash', { command: MUTATION })).toBeUndefined();
    expect(decide('Bash', { command: MUTATION }, {})).toBeUndefined();
  });
  it('passes the hook file a session runs, as written at start', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hook-'));
    const file = join(dir, 'guard.cjs');
    writeFileSync(file, hookSource());
    const run = (command: string) => spawnSync('node', [file], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }), encoding: 'utf8' });
    expect(run(MUTATION).status).toBe(0);
    expect(run(WITH_SUB).status).toBe(0);
    // The guard still blocks what it must: a label change and a branch delete.
    expect(run('gh api repos/o/r/issues/1/labels -f labels[]=x').status).toBe(2);
    expect(run('gh api -X DELETE repos/o/r/git/refs/heads/x').status).toBe(2);
    expect(execFileSync('node', ['-e', '0'])).toBeDefined();
  });
});

// @req FR:reactor/sweep-driver/resolve.guard
describe('the guard stamp', () => {
  it('stamps the file, and tells when a start rewrites rules that differ', async () => {
    const { installHook, guardStamp } = await import('../src/host/driver/guard');
    const writes: string[] = [];
    const seen: [string | undefined, string][] = [];
    let disk: string | undefined;
    const fs = await import('node:fs');
    const dir = mkdtempSync(join(tmpdir(), 'hook-'));
    const file = join(dir, 'guard.cjs');
    installHook(file, (f, t) => { writes.push(t); fs.writeFileSync(f, t); }, (was, now) => seen.push([was, now]));
    disk = fs.readFileSync(file, 'utf8');
    expect(disk).toContain(`guard ${guardStamp()}`);
    expect(seen).toEqual([[undefined, guardStamp()]]);
    // An old file with other rules reports the change; the same rules report nothing.
    fs.writeFileSync(file, disk.replace(guardStamp(), '00000000'));
    installHook(file, (f, t) => fs.writeFileSync(f, t), (was, now) => seen.push([was, now]));
    installHook(file, (f, t) => fs.writeFileSync(f, t), (was, now) => seen.push([was, now]));
    expect(seen).toEqual([[undefined, guardStamp()], ['00000000', guardStamp()]]);
  });
});
