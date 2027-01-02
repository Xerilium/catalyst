/**
 * Tests for PlaybookRunAction
 *
 * These tests MUST fail initially (no implementation yet) following TDD principles.
 */

import { PlaybookRunAction } from '@playbooks/actions/controls/playbook-run-action.js';
import type { StepExecutor } from '@playbooks/types/action.js';
import type { PlaybookActionResult, PlaybookStep } from '@playbooks/types/index.js';
import type { PlaybookRunConfig } from '@playbooks/actions/controls/types.js';
import type { Playbook } from '@playbooks/types/playbook.js';
import type { Mock, Mocked } from 'vitest';

/**
 * @req FR:playbook-actions-controls/composition.playbook-action
 * @req FR:playbook-actions-controls/composition.playbook-action.base-class
 * @req FR:playbook-actions-controls/composition.playbook-action.loading
 * @req FR:playbook-actions-controls/composition.playbook-action.execution
 * @req FR:playbook-actions-controls/composition.playbook-action.circular-detection
 * @req FR:playbook-actions-controls/composition.playbook-action.recursion-limit
 * @req FR:playbook-actions-controls/composition.playbook-action.outputs
 * @req FR:playbook-actions-controls/composition.playbook-action.validation
 * @req FR:playbook-actions-controls/execution.nested-steps.call-stack
 * @req NFR:playbook-actions-controls/testability.isolation
 */
describe('PlaybookRunAction', () => {
  let mockStepExecutor: Mocked<StepExecutor>;
  let mockLoadPlaybook: Mock<(...args: [string]) => Promise<Playbook | undefined>>;

  beforeEach(() => {
    mockStepExecutor = {
      executeSteps: vi.fn(),
      getCallStack: vi.fn(),
      getVariable: vi.fn(),
      setVariable: vi.fn()
    };

    mockLoadPlaybook = vi.fn();
  });

  describe('configuration validation', () => {
    it('should throw error when name is missing', async () => {
      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config = {
        inputs: { test: 'value' }
      } as any;

      await expect(action.execute(config)).rejects.toMatchObject({ code: 'PlaybookRunConfigInvalid' });
    });

    it('should throw error when name is empty string', async () => {
      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: '',
        inputs: {}
      };

      await expect(action.execute(config)).rejects.toMatchObject({ code: 'PlaybookRunConfigInvalid' });
    });

    it('should throw error when config is not an object', async () => {
      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config = 'invalid' as any;

      await expect(action.execute(config)).rejects.toMatchObject({ code: 'PlaybookRunConfigInvalid' });
    });
  });

  describe('playbook execution with inputs', () => {
    it('should execute child playbook with provided inputs', async () => {
      const childPlaybook: Playbook = {
        name: 'test-playbook',
        description: 'Test playbook',
        owner: 'test',
        inputs: [],
        steps: [
          { action: 'bash', config: { code: 'echo test' } }
        ]
      };

      mockLoadPlaybook.mockResolvedValue(childPlaybook);
      mockStepExecutor.getCallStack.mockReturnValue([]);
      mockStepExecutor.executeSteps.mockResolvedValue([
        { code: 'Success', message: 'Step completed', value: { result: 'success' } }
      ]);

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'test-playbook',
        inputs: { param1: 'value1', param2: 42 }
      };

      const result = await action.execute(config);

      expect(mockLoadPlaybook).toHaveBeenCalledWith('test-playbook');
      expect(mockStepExecutor.executeSteps).toHaveBeenCalledWith(
        childPlaybook.steps,
        { param1: 'value1', param2: 42 }
      );
      expect(result.code).toBe('Success');
      expect(result.value).toEqual({ result: 'success' });
    });

    it('should execute child playbook without inputs', async () => {
      const childPlaybook: Playbook = {
        name: 'simple-playbook',
        description: 'Simple playbook',
        owner: 'test',
        inputs: [],
        steps: [{ action: 'bash', config: { code: 'echo hello' } }]
      };

      mockLoadPlaybook.mockResolvedValue(childPlaybook);
      mockStepExecutor.getCallStack.mockReturnValue([]);
      mockStepExecutor.executeSteps.mockResolvedValue([
        { code: 'Success', message: 'Done' }
      ]);

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'simple-playbook'
      };

      const result = await action.execute(config);

      expect(mockStepExecutor.executeSteps).toHaveBeenCalledWith(
        childPlaybook.steps,
        {}
      );
      expect(result.code).toBe('Success');
    });
  });

  describe('playbook not found error', () => {
    it('should throw error when playbook is not found', async () => {
      mockLoadPlaybook.mockResolvedValue(undefined);
      mockStepExecutor.getCallStack.mockReturnValue([]); // No circular reference

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'non-existent-playbook'
      };

      await expect(action.execute(config)).rejects.toMatchObject({
        code: 'PlaybookNotFound',
        message: expect.stringContaining('non-existent-playbook')
      });
    });
  });

  describe('circular reference detection', () => {
    it('should throw error when circular reference is detected', async () => {
      // Simulate a call stack where the playbook being called is already in the stack
      mockStepExecutor.getCallStack.mockReturnValue(['playbook-a', 'playbook-b']);

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'playbook-a' // Already in call stack
      };

      await expect(action.execute(config)).rejects.toMatchObject({
        code: 'CircularPlaybookReference',
        message: expect.stringContaining('playbook-a -> playbook-b -> playbook-a')
      });
    });

    it('should allow execution when no circular reference', async () => {
      const childPlaybook: Playbook = {
        name: 'child-playbook',
        description: 'Child',
        owner: 'test',
        inputs: [],
        steps: [{ action: 'bash', config: { code: 'echo test' } }]
      };

      mockLoadPlaybook.mockResolvedValue(childPlaybook);
      mockStepExecutor.getCallStack.mockReturnValue(['parent-playbook']);
      mockStepExecutor.executeSteps.mockResolvedValue([{ code: 'Success' }]);

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'child-playbook' // NOT in call stack
      };

      const result = await action.execute(config);

      expect(result.code).toBe('Success');
    });
  });

  describe('recursion depth limit', () => {
    it('should throw error when recursion depth limit is exceeded', async () => {
      // Simulate a call stack with 10 playbooks (max depth)
      const deepCallStack = Array.from({ length: 10 }, (_, i) => `playbook-${i}`);
      mockStepExecutor.getCallStack.mockReturnValue(deepCallStack);

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'another-playbook'
      };

      await expect(action.execute(config)).rejects.toMatchObject({
        code: 'MaxRecursionDepthExceeded',
        message: expect.stringContaining('10')
      });
    });

    it('should allow execution when under recursion depth limit', async () => {
      const childPlaybook: Playbook = {
        name: 'child',
        description: 'Child',
        owner: 'test',
        inputs: [],
        steps: [{ action: 'bash', config: { code: 'echo test' } }]
      };

      mockLoadPlaybook.mockResolvedValue(childPlaybook);
      mockStepExecutor.getCallStack.mockReturnValue(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']); // 9 playbooks
      mockStepExecutor.executeSteps.mockResolvedValue([{ code: 'Success' }]);

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'child'
      };

      const result = await action.execute(config);

      expect(result.code).toBe('Success');
    });
  });

  describe('output value extraction', () => {
    it('should return value from last step result', async () => {
      const childPlaybook: Playbook = {
        name: 'test',
        description: 'Test',
        owner: 'test',
        inputs: [],
        steps: [
          { action: 'bash', config: { code: 'echo step1' } },
          { action: 'bash', config: { code: 'echo step2' } }
        ]
      };

      mockLoadPlaybook.mockResolvedValue(childPlaybook);
      mockStepExecutor.getCallStack.mockReturnValue([]);
      mockStepExecutor.executeSteps.mockResolvedValue([
        { code: 'Success', value: { step: 1 } },
        { code: 'Success', value: { step: 2, output: 'final' } }
      ]);

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'test'
      };

      const result = await action.execute(config);

      expect(result.value).toEqual({ step: 2, output: 'final' });
    });

    it('should return empty object when no steps executed', async () => {
      const childPlaybook: Playbook = {
        name: 'empty',
        description: 'Empty',
        owner: 'test',
        inputs: [],
        steps: []
      };

      mockLoadPlaybook.mockResolvedValue(childPlaybook);
      mockStepExecutor.getCallStack.mockReturnValue([]);
      mockStepExecutor.executeSteps.mockResolvedValue([]);

      const action = new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook);
      const config: PlaybookRunConfig = {
        name: 'empty'
      };

      const result = await action.execute(config);

      expect(result.value).toEqual({});
    });
  });

  describe('metadata', () => {
    it('should have actionType set to playbook', () => {
      expect(PlaybookRunAction.actionType).toBe('playbook');
    });

    it('should have primaryProperty set to name', () => {
      expect(PlaybookRunAction.primaryProperty).toBe('name');
    });
  });

  describe('returned code and message', () => {
    const child: Playbook = { name: 'c', description: 'c', owner: 'o', inputs: [], steps: [] };

    function run(results: PlaybookActionResult[]) {
      mockStepExecutor.executeSteps.mockResolvedValue(results);
      mockStepExecutor.getCallStack.mockReturnValue([]);
      mockLoadPlaybook.mockResolvedValue(child);
      return new PlaybookRunAction(mockStepExecutor, mockLoadPlaybook).execute({ name: 'c' });
    }

    it('exposes returned code and message', async () => {
      const r = await run([{ code: 'Merged', message: 'ok', value: { n: 1 }, returned: true }]);
      expect(r.value).toEqual({ n: 1, code: 'Merged', message: 'ok' });
    });

    it('lets an explicit output named code win', async () => {
      const r = await run([{ code: 'A', message: 'm', value: { code: 'B' }, returned: true }]);
      expect(r.value).toEqual({ code: 'B', message: 'm' });
    });

    it('adds nothing without a return', async () => {
      const r = await run([{ code: 'Success', message: 'x', value: { n: 1 } }]);
      expect(r.value).toEqual({ n: 1 });
    });
  });
});
