// @req FR:playbook-actions-io/http.post-action.implementation
// @req NFR:playbook-actions-io/maintainability.single-responsibility

import { HttpActionBase } from './base-http-action.js';
import type { HttpPostConfig } from '../types.js';

/**
 * HTTP POST action
 *
 * Executes HTTP POST requests with request body support, retry logic,
 * timeout enforcement, and comprehensive error handling.
 *
 * @example
 * ```typescript
 * const action = new HttpPostAction();
 * const result = await action.execute({
 *   url: 'https://api.example.com/users',
 *   headers: { 'Authorization': 'Bearer token' },
 *   body: { email: 'user@example.com', name: 'User' },
 *   timeout: 30000,
 *   retries: 3
 * });
 * ```
 */
export class HttpPostAction extends HttpActionBase<HttpPostConfig> {
  static readonly actionType = 'http-post';
  readonly method = 'POST';
}
