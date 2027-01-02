/**
 * I/O Actions for Playbook Workflows
 *
 * This module exports HTTP, file, and console logging operations for playbook
 * workflows, enabling API integration, file management, and diagnostic output.
 */

// Type exports
export type {
  HttpBaseConfig,
  HttpBodyConfig,
  HttpGetConfig,
  HttpPostConfig,
  HttpPutConfig,
  HttpPatchConfig,
  FileReadConfig,
  FileWriteConfig,
  FileDeleteConfig,
  FileExistsConfig,
  FileListConfig,
  DirRemoveConfig,
  FileListRelativeTo,
  LogConfig,
  HttpResponse,
  FileWriteResult,
  LogResult,
  DisplayConfig,
  DisplayResult
} from './types.js';

// HTTP action exports
export { HttpActionBase } from './http/base-http-action.js';
export { HttpGetAction } from './http/get-action.js';
export { HttpPostAction } from './http/post-action.js';
export { HttpPutAction } from './http/put-action.js';
export { HttpPatchAction } from './http/patch-action.js';

// File action exports
export { FileReadAction } from './file/read-action.js';
export { FileWriteAction } from './file/write-action.js';
export { FileDeleteAction } from './file/delete-action.js';
export { FileExistsAction } from './file/exists-action.js';
export { FileListAction } from './file/list-action.js';
export { DirRemoveAction } from './file/dir-remove-action.js';

// Console action exports
export {
  LogActionBase,
  type LogLevel,
  LogErrorAction,
  LogWarningAction,
  LogInfoAction,
  LogVerboseAction,
  LogDebugAction,
  LogTraceAction,
  DisplayAction
} from './console/index.js';

// Utility exports
export {
  executeWithRetry,
  isRetryableHttpError
} from './utils/retry.js';
export { withTimeout } from './utils/timeout.js';
export {
  isSensitiveHeader,
  maskSensitiveHeaders,
  maskSensitiveUrlParams
} from './utils/masking.js';
export {
  defaultStatusValidator,
  validateResponseStatus
} from './utils/validation.js';
export {
  validatePath,
  isSafePath
} from './utils/path-validation.js';
export { atomicWrite } from './utils/atomic-write.js';
export { addFrontMatter } from './utils/front-matter.js';
