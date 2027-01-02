/**
 * Logging module — leveled logging with contextual resolution across all Catalyst features.
 *
 * @example
 * ```typescript
 * import { LogManager, ConsoleLogger, LogLevel } from '@core/logging/index.js';
 *
 * // Configure the framework default at application startup
 * LogManager.setFramework(new ConsoleLogger(LogLevel.debug));
 *
 * // Any code calls current() to get the logger appropriate for its context
 * LogManager.current().info('Processing playbook', 'start', 'Starting');
 *
 * // Higher-level code can substitute the logger for an operation
 * await LogManager.scope(new ConsoleLogger(LogLevel.info), async () => {
 *   // Code here (sync or async) sees the substituted logger via current()
 * });
 * ```
 */

export { LogLevel } from './types.js';
export type { Logger } from './types.js';
export { LogManager } from './log-manager.js';
export { ConsoleLogger } from './console-logger.js';
export {
  LOG_LEVEL_CONFIG,
  LOG_OUTPUT_CONFIG,
  ANSI_COLORS,
  buildLogPrefix,
  getColorCode,
  getMaxTextLength,
  getLogPrefixWidth,
} from './config.js';
export type { LogLevelConfig, LogOutputConfig, ColorName } from './config.js';
