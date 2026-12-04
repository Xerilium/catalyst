/**
 * CLI type definitions
 * @req FR:cli.entry
 */

/**
 * Global CLI options available to all commands
 */
export interface CLIOptions {
  /** Suppress all output except errors */
  quiet?: boolean;
  /** Output in compact JSON format (for piping) */
  json?: boolean;
  /** Emit debug-level logs (set when the global log level reaches debug) */
  debug?: boolean;
}

/**
 * Options specific to the run command
 */
export interface RunOptions extends CLIOptions {
  /** Key-value inputs for the playbook */
  input?: string[];
  /** Preview playbook steps without executing */
  whatIf?: boolean;
}

/**
 * Options specific to the traceability command
 * @req FR:cli-engine/traceability.execute
 */
export interface TraceabilityOptions extends CLIOptions {
  /** Minimum priority level (P1-P5) */
  minPriority?: string;
  /** Expand truncated lists in detail view */
  verbose?: boolean;
}

/**
 * Options specific to the deps command
 * @req FR:cli-engine/deps.execute
 */
export interface DepsOptions extends CLIOptions {
  /** Output format: text, json, mermaid */
  format?: 'text' | 'json' | 'mermaid';
  /** Show reverse dependencies */
  reverse?: boolean;
}

/**
 * Options specific to the index command
 * @req FR:cli-engine/index.execute
 */
export interface IndexOptions extends CLIOptions {
  // Inherits `quiet` from CLIOptions; no command-specific options yet.
}

/**
 * Options specific to the check command
 * @req FR:cli-check/check.@cli
 */
export interface CheckOptions extends CLIOptions {
  /** Comma-separated rule IDs or `{namespace}.*` wildcards */
  rules?: string;
  /** Apply rule fixes before reporting */
  fix?: boolean;
}

/**
 * Options specific to the schedule command
 * @req FR:playbook-triggers/cli.@cli
 */
export interface ScheduleOptions extends CLIOptions {
  /** Target every schedule (pause, resume) or every registration (uninstall) */
  all?: boolean;
  /** Approve the OS entry without asking (install) */
  yes?: boolean;
  /** Internal: state scope key (exec) */
  scope?: string;
  /** Internal: run key (exec) */
  key?: string;
  /** Internal: slot instant in ms (exec) */
  slot?: string;
}
