import { describe, expect, it } from 'vitest';
import { duKB } from '../src/host/driver/worktree';

// @req FR:reactor/sweep-driver/monitor.storage
describe('storage size', () => {
  it('totals the du lines, so a folder with one unreadable file still counts', () => {
    expect(duKB('1024\t/a/worktrees\n2048\t/a/repos\n')).toBe(3072);
    expect(duKB('')).toBe(0);
  });
});
