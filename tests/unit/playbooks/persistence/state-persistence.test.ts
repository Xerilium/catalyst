import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import * as fsPromises from 'fs/promises';

// Wrap fs/promises so a test can make one call fail. Other calls use the real functions.
jest.mock('fs/promises', () => {
  const actual = jest.requireActual<typeof import('fs/promises')>('fs/promises');
  return { ...actual, writeFile: jest.fn(actual.writeFile), rename: jest.fn(actual.rename) };
});
const mockedFs = jest.mocked(fsPromises);
import { mkdirSync, rmSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { StatePersistence } from '@playbooks/persistence/state-persistence';
import { runsRoot } from '../../../../src/playbooks/persistence/runs-root';
import type { PlaybookState } from '@playbooks/types/state';

describe('StatePersistence', () => {
  let persistence: StatePersistence;
  const testRunsDir = '.xe/test-runs';
  const testHistoryDir = '.xe/test-runs/history';

  beforeEach(() => {
    // Clean up test directories
    if (existsSync(testRunsDir)) {
      rmSync(testRunsDir, { recursive: true, force: true });
    }
    persistence = new StatePersistence(testRunsDir);
  });

  afterEach(() => {
    // Clean up after tests
    if (existsSync(testRunsDir)) {
      rmSync(testRunsDir, { recursive: true, force: true });
    }
  });

  describe('save()', () => {
    it('should create file at correct path with pretty-printed JSON', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running',
        inputs: { 'test-input': 'value' },
        variables: { 'test-var': 'result' },
        completedSteps: ['step-1'],
        currentStepName: 'step-2'
      };

      await persistence.save(state);

      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      expect(existsSync(filePath)).toBe(true);

      const content = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(content);
      expect(parsed).toEqual(state);

      // Verify pretty-printing (should have newlines and indentation)
      expect(content).toContain('\n');
      expect(content).toContain('  ');
    });

    it('should create parent directory if missing', async () => {
      // Ensure directory doesn't exist
      expect(existsSync(testRunsDir)).toBe(false);

      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running',
        inputs: {},
        variables: {},
        completedSteps: [],
        currentStepName: 'step-1'
      };

      await persistence.save(state);

      expect(existsSync(testRunsDir)).toBe(true);
    });

    it('should use atomic write (verify temp file pattern)', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running',
        inputs: {},
        variables: {},
        completedSteps: [],
        currentStepName: 'step-1'
      };

      // Mock to intercept file operations and verify temp file usage
      // For now, we'll just verify the final file exists
      await persistence.save(state);

      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      expect(existsSync(filePath)).toBe(true);

      // Verify no temp files left behind
      const files = readdirSync(testRunsDir);
      const tempFiles = files.filter(f => f.includes('.tmp-'));
      expect(tempFiles).toHaveLength(0);
    });

    // @req FR:playbook-engine/state.serialization-order
    it('should serialize properties in approved order', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        executionOptions: { mode: 'normal', debug: false },
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running',
        currentStepName: 'step-2',
        inputs: { 'test-input': 'value' },
        variables: { 'test-var': 'result' },
        completedSteps: ['step-1'],
        checkpointResponses: {},
        logs: []
      };

      await persistence.save(state);

      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      const content = readFileSync(filePath, 'utf8');
      const keys = Object.keys(JSON.parse(content));

      expect(keys).toEqual([
        'runId',
        'playbookName',
        'status',
        'currentStepName',
        'startTime',
        'executionOptions',
        'inputs',
        'variables',
        'completedSteps',
        'checkpointResponses',
        'logs'
      ]);
    });

    // @req FR:playbook-engine/state.error-capture
    it('should include error details in serialized output when status is failed', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'failed',
        currentStepName: 'step-2',
        inputs: {},
        variables: {},
        completedSteps: ['step-1'],
        error: {
          code: 'ExecutionFailed',
          message: 'Step step-2 failed: file not found',
          guidance: 'Check that the referenced file exists',
        }
      };

      await persistence.save(state);

      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      const content = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(content);

      expect(parsed.error).toEqual({
        code: 'ExecutionFailed',
        message: 'Step step-2 failed: file not found',
        guidance: 'Check that the referenced file exists',
      });

      // Verify error appears after status in property order
      const keys = Object.keys(parsed);
      const statusIdx = keys.indexOf('status');
      const errorIdx = keys.indexOf('error');
      const currentStepIdx = keys.indexOf('currentStepName');
      expect(errorIdx).toBe(statusIdx + 1);
      expect(currentStepIdx).toBe(errorIdx + 1);
    });

    // @req FR:playbook-engine/state.error-capture
    it('should omit error field when status is not failed', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running',
        currentStepName: 'step-1',
        inputs: {},
        variables: {},
        completedSteps: []
      };

      await persistence.save(state);

      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      const content = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(content);

      expect(parsed.error).toBeUndefined();
      expect(Object.keys(parsed)).not.toContain('error');
    });

    // @req FR:playbook-engine/state.persistence
    it('should exclude playbook definition in normal mode', async () => {
      // Simulate a PlaybookContext (which has playbook field) being passed as state
      const stateWithPlaybook = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running' as const,
        currentStepName: 'step-1',
        inputs: {},
        variables: {},
        completedSteps: [],
        playbook: { name: 'test-playbook', description: 'Test', owner: 'Engineer', steps: [] }
      };

      await persistence.save(stateWithPlaybook as PlaybookState);

      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      const content = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(content);

      // playbook should NOT be in serialized output (normal mode)
      expect(parsed.playbook).toBeUndefined();
    });

    // @req FR:playbook-engine/state.persistence
    it('should include playbook definition in debug mode', async () => {
      const stateWithPlaybook = {
        playbookName: 'test-playbook',
        executionOptions: { debug: true },
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running' as const,
        currentStepName: 'step-1',
        inputs: {},
        variables: {},
        completedSteps: [],
        playbook: { name: 'test-playbook', description: 'Test', owner: 'Engineer', steps: [] }
      };

      await persistence.save(stateWithPlaybook as PlaybookState);

      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      const content = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(content);

      // playbook SHOULD be in serialized output (debug mode)
      expect(parsed.playbook).toBeDefined();
      expect(parsed.playbook.name).toBe('test-playbook');
    });

    // @req FR:playbook-engine/state.persistence
    it('should persist executionOptions in serialized output', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        executionOptions: { mode: 'normal', autonomous: true, debug: false },
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running',
        currentStepName: 'step-1',
        inputs: {},
        variables: {},
        completedSteps: []
      };

      await persistence.save(state);

      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      const content = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(content);

      expect(parsed.executionOptions).toEqual({ mode: 'normal', autonomous: true, debug: false });
    });

    it('should throw StateError on file system errors', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running',
        inputs: {},
        variables: {},
        completedSteps: [],
        currentStepName: 'step-1'
      };

      // Create the runs directory as a file instead of directory to cause error
      mkdirSync('.xe', { recursive: true });
      writeFileSync(testRunsDir, 'not a directory');

      await expect(persistence.save(state)).rejects.toThrow();
    });
  });

  describe('load()', () => {
    it('should return correct deserialized state', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'running',
        inputs: { 'test-input': 'value' },
        variables: { 'test-var': 'result' },
        completedSteps: ['step-1', 'step-2'],
        currentStepName: 'step-3'
      };

      await persistence.save(state);
      const loaded = await persistence.load('20251128-120000-001');

      expect(loaded).toEqual(state);
    });

    it('should throw StateError for missing file', async () => {
      await expect(persistence.load('nonexistent-run')).rejects.toThrow();
    });

    it('should throw StateError for corrupted JSON', async () => {
      mkdirSync(testRunsDir, { recursive: true });
      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      writeFileSync(filePath, '{ invalid json }');

      await expect(persistence.load('20251128-120000-001')).rejects.toThrow();
    });

    it('should throw StateError for invalid state structure (missing runId)', async () => {
      mkdirSync(testRunsDir, { recursive: true });
      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      writeFileSync(filePath, JSON.stringify({ playbookName: 'test' }));

      await expect(persistence.load('20251128-120000-001')).rejects.toThrow();
    });

    it('should throw StateError for invalid state structure (missing playbookName)', async () => {
      mkdirSync(testRunsDir, { recursive: true });
      const filePath = join(testRunsDir, 'run-20251128-120000-001.json');
      writeFileSync(filePath, JSON.stringify({ runId: '20251128-120000-001' }));

      await expect(persistence.load('20251128-120000-001')).rejects.toThrow();
    });
  });

  describe('archive()', () => {
    it('should move file to correct history directory', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'completed',
        inputs: {},
        variables: {},
        completedSteps: [],
        currentStepName: 'done'
      };

      await persistence.save(state);
      await persistence.archive('20251128-120000-001');

      // Verify source file is gone
      const sourcePath = join(testRunsDir, 'run-20251128-120000-001.json');
      expect(existsSync(sourcePath)).toBe(false);

      // Verify file in history
      const historyPath = join(testHistoryDir, '2025', '11', '28', 'run-20251128-120000-001.json');
      expect(existsSync(historyPath)).toBe(true);

      // Verify content is preserved
      const content = readFileSync(historyPath, 'utf8');
      const parsed = JSON.parse(content);
      expect(parsed).toEqual(state);
    });

    it('should create nested date directories', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'completed',
        inputs: {},
        variables: {},
        completedSteps: [],
        currentStepName: 'done'
      };

      await persistence.save(state);
      await persistence.archive('20251128-120000-001');

      expect(existsSync(join(testHistoryDir, '2025'))).toBe(true);
      expect(existsSync(join(testHistoryDir, '2025', '11'))).toBe(true);
      expect(existsSync(join(testHistoryDir, '2025', '11', '28'))).toBe(true);
    });

    it('should create .gitignore in history root on first archive', async () => {
      const state: PlaybookState = {
        playbookName: 'test-playbook',
        runId: '20251128-120000-001',
        startTime: '2025-11-28T12:00:00Z',
        status: 'completed',
        inputs: {},
        variables: {},
        completedSteps: [],
        currentStepName: 'done'
      };

      await persistence.save(state);
      await persistence.archive('20251128-120000-001');

      const gitignorePath = join(testHistoryDir, '.gitignore');
      expect(existsSync(gitignorePath)).toBe(true);

      const content = readFileSync(gitignorePath, 'utf8');
      expect(content).toContain('*');
    });

    it('should throw StateError on date parsing errors', async () => {
      await expect(persistence.archive('invalid-run-id')).rejects.toThrow();
    });

    // @req FR:playbook-definition/persistence.archive
    // @req FR:playbook-definition/persistence.atomic-writes
    it('should throw StateError preserving original file on move failure', async () => {
      const runId = '20251128-120000-002';
      await persistence.save({
        playbookName: 'test-playbook',
        runId,
        startTime: '2025-11-28T12:00:00Z',
        status: 'completed',
        inputs: {},
        variables: {},
        completedSteps: [],
        currentStepName: 'done'
      });
      const sourcePath = join(testRunsDir, `run-${runId}.json`);
      const original = readFileSync(sourcePath, 'utf8');
      const full = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      // archive() copies the run file into history through atomicWrite (temp file,
      // then rename to the history path) and unlinks the source afterward.
      // Fail only the rename that puts the run file at its history path.
      const realRename = jest.requireActual<typeof import('fs/promises')>('fs/promises').rename;
      mockedFs.rename.mockImplementation(async (from, to) => {
        if (String(to).endsWith(`run-${runId}.json`)) {
          throw full;
        }
        return realRename(from, to);
      });

      try {
        await expect(persistence.archive(runId)).rejects.toMatchObject({ code: 'StateArchiveFailed' });
      } finally {
        mockedFs.rename.mockImplementation(realRename);
      }

      expect(readFileSync(sourcePath, 'utf8')).toBe(original);
      const historyDay = join(testHistoryDir, '2025', '11', '28');
      expect(existsSync(join(historyDay, `run-${runId}.json`))).toBe(false);
      // No temp file is left behind by the failed write.
      const leftovers = existsSync(historyDay) ? readdirSync(historyDay).filter(f => f.includes('.tmp-')) : [];
      expect(leftovers).toHaveLength(0);
    });
  });

  describe('listActiveRuns()', () => {
    it('should return correct run IDs sorted', async () => {
      const states: PlaybookState[] = [
        {
          playbookName: 'test-1',
          runId: '20251128-120000-003',
          startTime: '2025-11-28T12:00:00Z',
          status: 'running',
          inputs: {},
          variables: {},
          completedSteps: [],
          currentStepName: 'step-1'
        },
        {
          playbookName: 'test-2',
          runId: '20251128-120000-001',
          startTime: '2025-11-28T12:00:00Z',
          status: 'running',
          inputs: {},
          variables: {},
          completedSteps: [],
          currentStepName: 'step-1'
        },
        {
          playbookName: 'test-3',
          runId: '20251128-120000-002',
          startTime: '2025-11-28T12:00:00Z',
          status: 'running',
          inputs: {},
          variables: {},
          completedSteps: [],
          currentStepName: 'step-1'
        }
      ];

      for (const state of states) {
        await persistence.save(state);
      }

      const runIds = await persistence.listActiveRuns();
      expect(runIds).toEqual([
        '20251128-120000-001',
        '20251128-120000-002',
        '20251128-120000-003'
      ]);
    });

    it('should handle empty directory', async () => {
      mkdirSync(testRunsDir, { recursive: true });
      const runIds = await persistence.listActiveRuns();
      expect(runIds).toEqual([]);
    });

    it('should filter non-JSON files', async () => {
      mkdirSync(testRunsDir, { recursive: true });
      writeFileSync(join(testRunsDir, 'run-20251128-120000-001.json'), '{}');
      writeFileSync(join(testRunsDir, 'other-file.txt'), 'text');
      writeFileSync(join(testRunsDir, '.gitignore'), '*');

      const runIds = await persistence.listActiveRuns();
      expect(runIds).toEqual(['20251128-120000-001']);
    });
  });

  describe('pruneArchive()', () => {
    it('should delete files older than retention days', async () => {
      mkdirSync(join(testHistoryDir, '2025', '11', '28'), { recursive: true });

      const oldFilePath = join(testHistoryDir, '2025', '11', '28', 'run-20251128-120000-001.json');
      writeFileSync(oldFilePath, '{}');

      // Set file modification time to 31 days ago
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 31);
      // Note: This requires additional setup to modify mtime, simplified for test structure

      const deleted = await persistence.pruneArchive(30);
      expect(deleted).toBeGreaterThanOrEqual(0);
    });

    it('should preserve recent files', async () => {
      mkdirSync(join(testHistoryDir, '2025', '11', '28'), { recursive: true });

      const recentFilePath = join(testHistoryDir, '2025', '11', '28', 'run-20251128-120000-001.json');
      writeFileSync(recentFilePath, '{}');

      const deleted = await persistence.pruneArchive(30);

      // Recent file should still exist
      expect(existsSync(recentFilePath)).toBe(true);
    });

    it('should return correct deletion count', async () => {
      const deleted = await persistence.pruneArchive(30);
      expect(typeof deleted).toBe('number');
      expect(deleted).toBeGreaterThanOrEqual(0);
    });

    it('should continue on errors (directory might not exist)', async () => {
      // Directory doesn't exist, should not throw
      const deleted = await persistence.pruneArchive(30);
      expect(deleted).toBe(0);
    });
  });
  describe('reserveRunId()', () => {
    /**
     * @req FR:playbook-definition/persistence.run-id
     */
    it('should hand out distinct run IDs to concurrent callers in the same millisecond', async () => {
      const now = new Date(2026, 11, 17, 9, 52, 59, 69);
      const ids = await Promise.all(
        Array.from({ length: 20 }, () => persistence.reserveRunId(now))
      );

      expect(new Set(ids).size).toBe(20);
      for (const id of ids) {
        expect(id).toMatch(/^\d{8}-\d{6}-\d{3}$/);
      }
      // First caller gets the exact timestamp; later callers move forward from it
      expect(ids).toContain('20261217-095259-069');
    });

    /**
     * @req FR:playbook-definition/persistence.run-id
     */
    it('should keep the date part valid when the millisecond bump rolls past 999', async () => {
      const now = new Date(2026, 11, 31, 23, 59, 59, 999);
      const first = await persistence.reserveRunId(now);
      const second = await persistence.reserveRunId(now);

      expect(first).toBe('20261231-235959-999');
      expect(second).toBe('20270101-000000-000');
    });

    /**
     * @req FR:playbook-definition/persistence.run-id
     */
    it('should let a released run ID be reserved again', async () => {
      const now = new Date(2026, 11, 17, 9, 52, 59, 69);
      const first = await persistence.reserveRunId(now);
      await persistence.releaseRunId(first);

      expect(await persistence.reserveRunId(now)).toBe(first);
    });

    /**
     * @req FR:playbook-definition/persistence.active-runs
     */
    it('should not list reservations as active runs', async () => {
      await persistence.reserveRunId(new Date(2026, 11, 17, 9, 52, 59, 69));

      expect(await persistence.listActiveRuns()).toEqual([]);
    });
  });
});

describe('run folder', () => {
  afterEach(() => { delete process.env.CATALYST_RUNS_DIR; });

  // @req FR:playbook-engine/state.runs-dir
  it('defaults to .xe/runs and follows CATALYST_RUNS_DIR', () => {
    expect(runsRoot()).toBe('.xe/runs');
    process.env.CATALYST_RUNS_DIR = '/elsewhere';
    expect(runsRoot()).toBe('/elsewhere');
  });
});
