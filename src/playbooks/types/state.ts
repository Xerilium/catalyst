import type { Playbook } from "./playbook.js";
import type { ExecutionOptions } from "../engine/execution-context.js";
import type { CheckpointResponse } from "../engine/checkpoint-prompter.js";
import { CatalystError } from "@core/errors.js";

/**
 * A structured log entry captured during playbook execution
 *
 * @req FR:playbook-definition/types.state.logs
 */
export interface LogEntry {
  /** Step name that produced the log entry */
  step: string;

  /** ISO 8601 timestamp when the log was captured */
  timestamp: string;

  /** Log level */
  level: "error" | "warning" | "info" | "verbose" | "debug" | "trace" | "display";

  /** Component that logged the message */
  source: string;

  /** Operation that was performed */
  action: string;

  /** Message that was logged */
  message: string;

  /** Optional structured data */
  data?: Record<string, unknown>;
}

/**
 * Playbook execution state
 *
 * Represents a serializable snapshot of playbook execution progress.
 * This state is persisted to disk and can be used to resume execution
 * after interruption.
 *
 * @req FR:playbook-definition/types.state.interface
 * @req FR:playbook-definition/types.state.variables
 *
 * @example
 * ```typescript
 * const state: PlaybookState = {
 *   playbookName: 'user-onboarding',
 *   executionOptions: { mode: 'normal', autonomous: false },
 *   runId: '20251128-143022-001',
 *   startTime: '2025-11-28T14:30:22Z',
 *   status: 'running',
 *   currentStepName: 'send-welcome-email',
 *   inputs: { 'user-email': 'alice@example.com' },
 *   variables: {
 *     'user-email': 'alice@example.com',
 *     'user-id': 123
 *   },
 *   completedSteps: ['validate-email', 'create-account']
 * };
 * ```
 */
export interface PlaybookState {
  /** Name of playbook being executed */
  playbookName: string;

  /**
   * Execution options active for this run
   *
   * Captures the execution configuration used when the playbook was started.
   * Persisted so run history reflects what mode/flags were active.
   * Optional for backward compatibility with existing saved states.
   *
   * @req FR:playbook-engine/state.persistence
   */
  executionOptions?: ExecutionOptions;

  /**
   * Unique run identifier
   *
   * Format: YYYYMMDD-HHMMSS-nnn
   * Example: 20251128-143022-001
   */
  runId: string;

  /**
   * Execution start timestamp in ISO 8601 format
   *
   * Example: 2025-11-28T14:30:22Z
   */
  startTime: string;

  /**
   * Current run status
   *
   * - 'running': Execution in progress
   * - 'paused': Execution paused (can be resumed)
   * - 'completed': Execution finished successfully
   * - 'failed': Execution failed with error
   */
  status: "running" | "paused" | "completed" | "failed";

  /**
   * Name of step currently being executed
   *
   * This is the step that will execute next when resuming.
   */
  currentStepName: string;

  /**
   * Path of the step currently executing, including nested steps
   *
   * Equals `currentStepName` for top-level steps. Nested steps append
   * `[block]/{name}` per level (e.g., `check[1]/ask`), where `block` counts
   * nested step blocks run by the parent step. Unique per step run, so
   * checkpoints in the same control block don't share responses.
   */
  currentStepPath?: string;

  /**
   * Validated input parameters with kebab-case keys
   *
   * These are the input values provided when the playbook was started,
   * after validation against the input parameter definitions.
   */
  inputs: Record<string, unknown>;

  /**
   * All variables including inputs, var assignments, and step outputs
   *
   * The variables map provides unified lookup for the template engine.
   * It includes:
   * - All inputs (copied at start)
   * - Variables assigned via 'var' action
   * - Step outputs (added using step name as key)
   */
  variables: Record<string, unknown>;

  /**
   * Names of successfully completed steps
   *
   * Used to skip already-completed steps when resuming execution.
   */
  completedSteps: string[];

  /**
   * Checkpoint responses keyed by step name
   *
   * Stores the full user response for each checkpoint so resume can return
   * the exact response without re-prompting.
   *
   * @req FR:playbook-engine/actions.builtin.checkpoint.persistence
   * @req FR:playbook-engine/actions.builtin.checkpoint.resume
   */
  checkpointResponses?: Record<string, CheckpointResponse>;

  /**
   * Error details when run has failed
   *
   * Persisted so that failed run files contain actionable diagnostic information.
   * Only present when status is 'failed'.
   *
   * @req FR:playbook-engine/state.error-capture
   */
  error?: {
    code: string;
    message: string;
    guidance: string;
  };

  /**
   * Log entries captured during execution
   *
   * Each log action (log-info, log-debug, log-error, etc.) appends a LogEntry
   * to this array. Stored separately from variables for structured access.
   * Optional for backward compatibility with existing saved states.
   *
   * @req FR:playbook-definition/types.state.logs
   */
  logs?: LogEntry[];
}

/**
 * Runtime playbook execution context
 *
 * Extends PlaybookState with non-serializable runtime data. This is passed
 * to the playbook engine but NOT to individual action execute() methods.
 *
 * @req FR:playbook-definition/types.state.context
 *
 * @example
 * ```typescript
 * const context: PlaybookContext = {
 *   ...state,  // All PlaybookState properties
 *   playbook: {
 *     name: 'user-onboarding',
 *     description: 'Onboard new users',
 *     owner: 'Product',
 *     steps: [...]
 *   }
 * };
 * ```
 */
export interface PlaybookContext extends PlaybookState {
  /**
   * Playbook definition being executed
   *
   * This is runtime-only data and is NOT persisted to disk.
   * It provides the engine access to the playbook structure during execution.
   */
  playbook: Playbook;
}

/**
 * Error class for state persistence operations
 *
 * Thrown when state save, load, or archive operations fail.
 *
 * @example
 * ```typescript
 * throw new StateError(
 *   'Failed to save state for run 20251128-143022-001',
 *   'StateSaveFailed',
 *   'Check disk space and permissions',
 *   originalError
 * );
 * ```
 */
export class StateError extends CatalystError {
  /**
   * Create a new StateError
   *
   * @param message - Human-readable error message
   * @param code - Error code (e.g., 'StateSaveFailed', 'StateLoadFailed')
   * @param guidance - Actionable guidance for resolving the error
   * @param cause - Original error that caused this error (optional)
   */
  constructor(message: string, code: string, guidance: string, cause?: Error) {
    super(message, code, guidance, cause);
  }
}
