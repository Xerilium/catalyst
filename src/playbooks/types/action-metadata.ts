/**
 * Action metadata type definitions
 *
 * Defines metadata structure for playbook actions including dependencies,
 * YAML shorthand configuration, and JSON schemas for validation.
 */

import type { PlaybookActionDependencies } from './dependencies.js';

/**
 * JSON Schema object (draft-07 compatible)
 *
 * Represents a JSON Schema for validating action configuration.
 * Used by playbook-yaml feature to generate YAML JSON Schema.
 *
 * @req FR:playbook-definition/schema.typescript-json-schema
 */
export interface JSONSchemaObject {
  /** Schema version */
  $schema?: string;
  /** Schema type (object, string, number, etc.) */
  type?: string | string[];
  /** Object properties */
  properties?: Record<string, JSONSchemaObject>;
  /** Required property names */
  required?: string[];
  /** Property descriptions */
  description?: string;
  /** Additional properties allowed */
  additionalProperties?: boolean | JSONSchemaObject;
  /** Schema title */
  title?: string;
  /** Enum values */
  enum?: unknown[];
  /** Array item schema */
  items?: JSONSchemaObject | JSONSchemaObject[];
  /** Pattern for string validation */
  pattern?: string;
  /** Minimum value */
  minimum?: number;
  /** Maximum value */
  maximum?: number;
  /** Any other valid JSON Schema properties */
  [key: string]: unknown;
}

/**
 * Action metadata
 *
 * Combines all metadata for a playbook action type:
 * - actionType: Explicit action type identifier (required)
 * - className: TypeScript class name for runtime instantiation (required)
 * - dependencies: External CLI tools and environment variables required
 * - primaryProperty: Property name for YAML shorthand syntax
 * - configSchema: JSON Schema for action configuration validation
 *
 * @req FR:playbook-definition/catalog.metadata
 * @req FR:playbook-definition/schema.typescript-json-schema
 *
 * @example
 * ```typescript
 * const bashMetadata: ActionMetadata = {
 *   actionType: 'bash',
 *   className: 'BashAction',
 *   primaryProperty: 'code',
 *   dependencies: {
 *     cli: [{
 *       name: 'bash',
 *       versionCommand: 'bash --version',
 *       platforms: ['linux', 'darwin']
 *     }]
 *   },
 *   configSchema: {
 *     type: 'object',
 *     properties: {
 *       code: { type: 'string', description: 'Bash script to execute' },
 *       env: { type: 'object', description: 'Environment variables' }
 *     },
 *     required: ['code']
 *   }
 * };
 * ```
 */
export interface ActionMetadata {
  /**
   * Explicit action type identifier
   *
   * The kebab-case identifier used in YAML and the ACTION_REGISTRY.
   * Declared explicitly on the action class via `static readonly actionType`.
   *
   * @example 'bash', 'github-issue-create', 'http-get'
   */
  actionType: string;

  /**
   * TypeScript class name for runtime instantiation
   *
   * The name of the exported class that implements this action.
   * Used by the playbook engine to dynamically instantiate actions at runtime
   * without requiring hard-coded import statements.
   *
   * @example 'BashAction', 'GitHubIssueCreateAction', 'HttpGetAction'
   */
  className: string;

  /**
   * Primary property name for YAML shorthand syntax
   *
   * Enables compact YAML syntax where a string value maps to this property:
   * ```yaml
   * # Shorthand (if primaryProperty = 'code')
   * - bash: echo "hello"
   *
   * # Equivalent to full syntax
   * - bash:
   *     code: echo "hello"
   * ```
   */
  primaryProperty?: string;

  /**
   * External dependencies required by this action 
   *
   * Includes CLI tools and environment variables that must be present
   * for the action to execute successfully.
   */
  dependencies?: PlaybookActionDependencies;

  /**
   * JSON Schema for action configuration
   *
   * Defines the structure and validation rules for this action's config object.
   * Generated from TypeScript config interfaces using typescript-json-schema.
   */
  configSchema?: JSONSchemaObject;

  /**
   * Default isolation mode for nested step execution
   *
   * Controls whether variables set by nested steps propagate back to the parent scope.
   * Only applicable to actions that extend PlaybookActionWithSteps.
   *
   * - `false` (shared scope): Variables propagate back to parent (default for if, for-each)
   * - `true` (isolated): Variables do NOT propagate back (default for playbook action)
   *
   * Users can override this default via `isolated` property on the step config.
   * Engine enforces isolation - actions cannot bypass this security boundary.
   */
  isolated?: boolean;

  /**
   * Property paths in config that contain nested step arrays
   *
   * Used by the YAML transformer to recursively transform nested steps,
   * and by the engine to skip template interpolation on step arrays.
   * Only applicable to actions that execute nested steps (control flow actions).
   *
   * Supports dot-notation paths with `[]` to drill into array elements:
   * - `"then"` — `config.then` is a `PlaybookStep[]`
   * - `"catch[].steps"` — `config.catch` is an array, each element's `.steps` is a `PlaybookStep[]`
   *
   * @example
   * - `if` action: `['then', 'else']`
   * - `for-each` action: `['steps']`
   * - `try` action: `['steps', 'catch[].steps', 'finally']`
   */
  nestedStepProperties?: string[];
}
