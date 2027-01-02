import { describe, expect, it } from 'vitest';
import { runEnv, WORKERS_NOTE } from '../src/host/driver/safety';

// @req FR:reactor/sweep-driver/run.workers
describe('test workers of a run', () => {
  it('caps them in the environment and tells the agent', () => {
    expect(runEnv({})).toMatchObject({ VITEST_MAX_WORKERS: '2', VITEST_MAX_FORKS: '2', VITEST_MAX_THREADS: '2' });
    expect(runEnv({ VITEST_MAX_WORKERS: '8' }).VITEST_MAX_WORKERS).toBe('8');
    expect(WORKERS_NOTE).toContain('--maxWorkers=2');
  });
});
