/**
 * Playbook Engine
 *
 * Workflow execution orchestration engine providing step sequencing,
 * composition, checkpoints, and resume capabilities.
 *
 * @module engine
 */

export { Engine } from './engine.js';
export { ErrorHandler } from './error-handler.js';
export { LockManager } from './lock-manager.js';
export type { ExecutionOptions, ExecutionResult } from './execution-context.js';
export type { RunLock, ResourceLock } from './lock-manager.js';
export {
  validatePlaybookStructure,
  validateInputs,
  validateOutputs,
  applyInputDefaults,
  coerceInputTypes
} from './validators.js';

// Re-export PlaybookProvider for action/playbook management
export { PlaybookProvider } from '../registry/playbook-provider.js';
export type { ActionConstructor } from '../registry/playbook-provider.js';

// Export built-in actions
export { VarAction } from './actions/var-action.js';
export { ReturnAction } from './actions/return-action.js';
export { CheckpointAction } from './actions/checkpoint-action.js';
