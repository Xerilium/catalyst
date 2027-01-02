import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type {
  Playbook,
  PlaybookAction,
  PlaybookActionResult,
  PlaybookState
} from '@playbooks/types/index.js';
import { PlaybookProvider } from '@playbooks/registry/playbook-provider.js';
import { Engine } from '@playbooks/engine/engine.js';
import { ReturnAction } from '@playbooks/engine/actions/return-action.js';
import { TemplateEngine } from '@playbooks/template/engine.js';
import { StatePersistence } from '@playbooks/persistence/state-persistence.js';

/**
 * Mock action configuration
 */
interface MockActionConfig {
  returnValue?: unknown;
}

/**
 * Mock action for testing
 */
class MockAction implements PlaybookAction<MockActionConfig> {
  static readonly actionType = 'mock-action';

  async execute(config: MockActionConfig): Promise<PlaybookActionResult> {
    return {
      code: 'Success',
      message: 'Mock action executed',
      value: config?.returnValue ?? 'success'
    };
  }
}

// Mock template engine
class MockTemplateEngine extends TemplateEngine {
  async interpolate(template: string, context: Record<string, unknown>): Promise<string> {
    return template;
  }

  async interpolateObject(
    obj: Record<string, unknown>,
    context: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return obj;
  }
}

// Mock state persistence with in-memory storage
class MockStatePersistence extends StatePersistence {
  private nextRunNumber = 0;

  // In-memory run IDs: keeps unit tests from writing reservation files to disk
  async reserveRunId(): Promise<string> {
    this.nextRunNumber += 1;
    return `20260101-000000-${String(this.nextRunNumber).padStart(3, '0')}`;
  }

  async releaseRunId(): Promise<void> {
    // No-op for tests
  }

  private states: Map<string, PlaybookState> = new Map();

  async save(state: PlaybookState): Promise<void> {
    this.states.set(state.runId, state);
  }

  async load(runId: string): Promise<PlaybookState> {
    const state = this.states.get(runId);
    if (!state) {
      throw new Error(`State not found for runId: ${runId}`);
    }
    return state;
  }

  async archive(runId: string): Promise<void> {
    // No-op for tests
  }

  getState(runId: string): PlaybookState | undefined {
    return this.states.get(runId);
  }

  clear(): void {
    this.states.clear();
  }
}

/**
 * @req FR:playbook-engine/state.resume - Test resume capability from saved state
 * @req FR:playbook-engine/state.lifecycle - Test run state lifecycle management
 * @req NFR:playbook-engine/testability.critical-coverage - 100% coverage for resume
 */
describe('Engine.resume', () => {
  let engine: Engine;
  let templateEngine: MockTemplateEngine;
  let statePersistence: MockStatePersistence;
  let provider: PlaybookProvider;

  beforeEach(() => {
    // Reset singleton and create fresh provider for each test
    PlaybookProvider.resetInstance();
    provider = PlaybookProvider.getInstance();

    // Register mock action
    provider.registerAction('mock-action', MockAction);
    provider.registerAction('return', ReturnAction);

    templateEngine = new MockTemplateEngine();
    statePersistence = new MockStatePersistence();
    engine = new Engine(templateEngine, statePersistence);
  });

  afterEach(() => {
    // Clean up provider state
    provider.clearAll();
    PlaybookProvider.resetInstance();
  });

  it('should resume from saved state', async () => {
    const playbook: Playbook = {
      name: 'test-playbook',
      description: 'Test playbook',
      owner: 'Engineer',
      steps: [
        { name: 'step-one', action: 'mock-action', config: { returnValue: 'value-1' } },
        { name: 'step-two', action: 'mock-action', config: { returnValue: 'value-2' } }
      ]
    };

    // Run playbook partially (we'll simulate stopping after step 1)
    const result1 = await engine.run(playbook);

    // Get the saved state
    const state = statePersistence.getState(result1.runId);
    expect(state).toBeDefined();
    expect(state?.completedSteps).toEqual(['step-one', 'step-two']);

    // Modify state to simulate stopping after step 1
    if (state) {
      state.completedSteps = ['step-one'];
      state.status = 'paused';
      await statePersistence.save(state);
    }

    // Resume execution
    const result2 = await engine.resume(result1.runId, playbook);

    expect(result2.status).toBe('completed');
    expect(result2.stepsExecuted).toBe(1); // Only step-two was executed
    expect(result2.runId).toBe(result1.runId);

    const finalState = statePersistence.getState(result1.runId);
    expect(finalState?.completedSteps).toEqual(['step-one', 'step-two']);
  });

  /** @req FR:playbook-engine/execution.result-code */
  it('should stop and report the returned code, message, and outputs when a resumed run returns', async () => {
    const playbook: Playbook = {
      name: 'test-playbook',
      description: 'Test playbook',
      owner: 'Engineer',
      steps: [
        { name: 'step-one', action: 'mock-action', config: {} },
        {
          name: 'step-two',
          action: 'return',
          config: { code: 'Merged', message: 'PR merged', outputs: { pr: 7 } }
        },
        { name: 'step-three', action: 'mock-action', config: {} }
      ]
    };

    const result1 = await engine.run(playbook);
    expect(result1.code).toBe('Merged');

    // Simulate a pause after step one (a paused run has no early return yet)
    const state = statePersistence.getState(result1.runId) as PlaybookState & { earlyReturn?: unknown };
    state.completedSteps = ['step-one'];
    state.status = 'paused';
    delete state.earlyReturn;
    await statePersistence.save(state);

    const result2 = await engine.resume(result1.runId, playbook);

    expect(result2.status).toBe('completed');
    expect(result2.code).toBe('Merged');
    expect(result2.message).toBe('PR merged');
    expect(result2.outputs).toEqual({ pr: 7 });
    expect(result2.stepsExecuted).toBe(1);
    expect(statePersistence.getState(result1.runId)?.completedSteps).toEqual(['step-one', 'step-two']);
  });

  it('should skip completed steps on resume', async () => {
    const playbook: Playbook = {
      name: 'test-playbook',
      description: 'Test playbook',
      owner: 'Engineer',
      steps: [
        { name: 'step-1', action: 'mock-action', config: {} },
        { name: 'step-2', action: 'mock-action', config: {} },
        { name: 'step-3', action: 'mock-action', config: {} }
      ]
    };

    // Run and get state
    const result1 = await engine.run(playbook);
    const state = statePersistence.getState(result1.runId);

    // Modify state to simulate stopping after step 2
    if (state) {
      state.completedSteps = ['step-1', 'step-2'];
      state.status = 'paused';
      await statePersistence.save(state);
    }

    // Resume - should only execute step-3
    const result2 = await engine.resume(result1.runId, playbook);

    expect(result2.status).toBe('completed');
    expect(result2.stepsExecuted).toBe(1);
  });

  it('should fail if state not found', async () => {
    const playbook: Playbook = {
      name: 'test-playbook',
      description: 'Test playbook',
      owner: 'Engineer',
      steps: [
        { action: 'mock-action', config: {} }
      ]
    };

    const result = await engine.resume('nonexistent-run-id', playbook);

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('ResumeFailed');
  });

  it('should fail if playbook name mismatch', async () => {
    const playbook1: Playbook = {
      name: 'playbook-one',
      description: 'First playbook',
      owner: 'Engineer',
      steps: [
        { action: 'mock-action', config: {} }
      ]
    };

    const playbook2: Playbook = {
      name: 'playbook-two',
      description: 'Second playbook',
      owner: 'Engineer',
      steps: [
        { action: 'mock-action', config: {} }
      ]
    };

    // Run playbook1
    const result1 = await engine.run(playbook1);

    // Try to resume with playbook2
    const result2 = await engine.resume(result1.runId, playbook2);

    expect(result2.status).toBe('failed');
    expect(result2.error?.code).toBe('PlaybookIncompatible');
  });

  it('should validate state structure', async () => {
    const playbook: Playbook = {
      name: 'test-playbook',
      description: 'Test playbook',
      owner: 'Engineer',
      steps: [
        { action: 'mock-action', config: {} }
      ]
    };

    // Create corrupted state
    const corruptedState: any = {
      runId: 'corrupted-run',
      // Missing required fields
    };
    await statePersistence.save(corruptedState);

    const result = await engine.resume('corrupted-run', playbook);

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('StateCorrupted');
  });
});
