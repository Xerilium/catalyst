/**
 * Script Execution Actions
 *
 * This module provides three script execution actions for Catalyst playbooks:
 *
 * - **script**: JavaScript execution in isolated VM context
 * - **bash**: Bash script execution (Unix/Linux/macOS)
 * - **powershell**: PowerShell script execution (cross-platform, requires pwsh)
 *
 * All actions support:
 * - Template interpolation ({{}} replacement before execution)
 * - Working directory configuration
 * - Timeout enforcement
 * - Comprehensive error handling with CatalystError codes
 *
 * @example
 * ```typescript
 * import { ScriptAction, BashAction, PowerShellAction } from './actions/scripts';
 *
 * // JavaScript execution
 * const scriptAction = new ScriptAction('/repo/root', { 'pr-number': 123 });
 * await scriptAction.execute({
 *   code: 'return get("pr-number") * 2;'
 * });
 *
 * // Bash execution
 * const bashAction = new BashAction('/repo/root');
 * await bashAction.execute({
 *   code: 'npm run build',
 *   env: { NODE_ENV: 'production' }
 * });
 *
 * // PowerShell execution
 * const pwshAction = new PowerShellAction('/repo/root');
 * await pwshAction.execute({
 *   code: 'npm test',
 *   env: { NODE_ENV: 'test' }
 * });
 * ```
 */

// Export types
export type { ScriptConfig, BashConfig, PowerShellConfig, ShellResult } from './types.js';

// Export error codes
export { ScriptErrorCodes, BashErrorCodes, PowerShellErrorCodes } from './errors.js';

// Export actions
export { ScriptAction } from './script-action.js';
export { BashAction } from './bash-action.js';
export { PowerShellAction } from './powershell-action.js';
