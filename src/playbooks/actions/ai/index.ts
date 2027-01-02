/**
 * AI Action exports
 *
 * Public API for the playbook-actions-ai feature.
 */

/**
 * Main action
 *
 * @req FR:playbook-actions-ai/ai-prompt.config
 * @req NFR:playbook-actions-ai/maintain.separation
 */
export { AIPromptAction } from './ai-prompt-action.js';

// Action types
export type { AIPromptConfig } from './types.js';

// Provider types and classes (re-exported from ai-provider)
export type {
  AIProvider,
  AIProviderCapability,
  AIProviderRequest,
  AIProviderResponse,
  AIUsageStats
} from '@ai/providers/index.js';
export { MockAIProvider } from '@ai/providers/index.js';

// Factory functions (re-exported from ai-provider)
export {
  createAIProvider,
  getAvailableAIProviders,
  getHeadlessProviders,
  getMockProvider,
  resetMockProvider
} from '@ai/providers/index.js';

// Provider errors (re-exported from ai-provider)
export { AIProviderErrors } from '@ai/providers/index.js';

// Utility functions
export { resolveSystemPrompt, getKnownRoles } from './roles.js';
export {
  assembleContext,
  assembleReturnInstruction,
  cleanupTempFiles,
  readOutputFile
} from './context.js';
export type { ContextAssemblyResult, ReturnInstructionResult } from './context.js';

// Action errors (ai-prompt specific)
export { AIPromptErrors } from './errors.js';
