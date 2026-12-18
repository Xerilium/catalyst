/**
 * Base class for GitHub playbook actions
 * @module playbooks/actions/git/base
 */

// @req FR:playbook-actions-git/common.validation
// @req FR:playbook-actions-git/common.result-structure
// @req FR:playbook-actions-git/errors.graceful-failure
// @req FR:playbook-actions-git/errors.access-validation
// @req NFR:playbook-actions-git/performance.validation-speed
// @req NFR:playbook-actions-git/performance.timeouts
// @req NFR:playbook-actions-git/performance.operation-speed
// @req NFR:playbook-actions-git/security.input-validation
// @req NFR:playbook-actions-git/security.no-token-logging
// @req NFR:playbook-actions-git/security.no-sensitive-errors
// @req NFR:playbook-actions-git/reliability.resource-cleanup
// @req NFR:playbook-actions-git/reliability.no-token-leakage

import { execFileSync, execSync } from 'child_process';
import type { PlaybookAction, PlaybookActionResult } from '../../types/action';
import {
  GitHubError,
  GitHubAuthError,
  GitHubNotFoundError,
  GitHubPermissionError,
  GitHubRateLimitError,
  GitHubNetworkError,
  GitHubOutputTooLargeError,
} from './errors';
import { CatalystError } from '@core/errors';
import { LogManager } from '@core/logging';
import { MAX_OUTPUT_BYTES } from '@core/limits';

/**
 * Time limit for a command that reads one response (15 seconds)
 */
const DEFAULT_TIMEOUT = 15000;

/**
 * Time limit for a `gh` call that reads every page of a list in one run (5 minutes).
 * A PR with many comments, reviews, or files needs many requests, so it gets more time.
 */
const PAGINATED_TIMEOUT = 5 * 60 * 1000;

/**
 * Time limit in milliseconds for a `gh` call, given its argument list or its shell command string
 */
// @req FR:playbook-actions-git/github-pr-get.large-pr.timeout
function commandTimeout(command: string | readonly string[]): number {
  const paginated = typeof command === 'string' ? /(^|\s)--paginate(\s|$)/.test(command) : command.includes('--paginate');
  return paginated ? PAGINATED_TIMEOUT : DEFAULT_TIMEOUT;
}

/**
 * Abstract base class for all GitHub actions
 * Provides GitHub CLI execution and error handling
 */
export abstract class GitHubActionBase<TConfig, TResult>
  implements PlaybookAction<TConfig>
{
  /** Shared by every action: the current repository does not change mid-run, so look it up once per directory. */
  private static readonly repositoryCache = new Map<string, string>();

  /**
   * Execute the GitHub action
   * Orchestrates: validation → operation → error mapping → result formatting
   */
  async execute(config: TConfig): Promise<PlaybookActionResult> {
    const logger = LogManager.framework();
    const actionName = this.getActionName();

    try {
      // Step 1: Validate configuration
      this.validateConfig(config);
      logger.debug('GitHubAction', 'Execute', `${actionName} executing`, { config: this.describeConfig(config) });

      // Step 2: Execute GitHub operation
      const data = await this.executeGitHubOperation(config);

      // Step 3: Format success response
      const successMessage = this.getSuccessMessage(data);
      const resultValue = this.formatResultValue(data);
      logger.verbose('GitHubAction', 'Execute', `${actionName} completed`, { message: successMessage });
      logger.trace('GitHubAction', 'Execute', `${actionName} result`, { value: this.describeResult(resultValue) });

      return {
        code: 'Success',
        message: successMessage,
        value: resultValue,
      };
    } catch (error: any) {
      // Handle validation errors
      if (error instanceof CatalystError) {
        logger.debug('GitHubAction', 'Execute', `${actionName} validation failed`, { code: error.code, message: error.message });
        return {
          code: error.code,
          error,
        };
      }

      // Handle GitHub errors
      if (error instanceof GitHubError) {
        logger.debug('GitHubAction', 'Execute', `${actionName} failed`, { errorCode: error.code, message: error.message });
        return {
          code: this.mapErrorCode(error),
          error: this.mapError(error),
        };
      }

      // Unexpected error
      logger.debug('GitHubAction', 'Execute', `${actionName} unexpected error`, { error: error.message || String(error) });
      return {
        code: this.getActionName() + 'Failed',
        error: new CatalystError(
          `Unexpected error: ${error.message || String(error)}`,
          this.getActionName() + 'Failed',
          'Check the error details and try again',
        ),
      };
    }
  }

  /**
   * Config text for the debug log. Override to leave out content that must not be logged.
   */
  protected describeConfig(config: TConfig): string {
    return JSON.stringify(config);
  }

  /**
   * Result value for the trace log. Override to leave out content that must not be logged.
   */
  protected describeResult(value: unknown): unknown {
    return value;
  }

  /**
   * Execute a GitHub CLI command
   */
  protected executeCommand(command: string): string {
    const logger = LogManager.framework();
    logger.trace('GitHubAction', 'ExecuteCommand', 'Executing CLI command', { command: command.substring(0, 100) });

    const timeout = commandTimeout(command);
    try {
      const output = execSync(command, {
        encoding: 'utf-8',
        timeout,
        maxBuffer: MAX_OUTPUT_BYTES,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      logger.trace('GitHubAction', 'ExecuteCommand', 'CLI completed', { outputLength: output.length });
      return output.trim();
    } catch (error: any) {
      logger.trace('GitHubAction', 'ExecuteCommand', 'CLI failed', { error: error.message });
      throw this.mapExecutionError(error, timeout);
    }
  }

  /**
   * Run the GitHub CLI with an argument list, without a shell, so values need
   * no quoting and the command works on Windows without bash. `env` replaces
   * the inherited environment for this one call. `input` goes to stdin, for
   * request bodies too large for the command line.
   */
  protected executeGh(args: string[], env?: NodeJS.ProcessEnv, input?: string): string {
    const logger = LogManager.framework();
    logger.trace('GitHubAction', 'ExecuteGh', 'Executing CLI command', { args: args.slice(0, 3).join(' ') });

    const timeout = commandTimeout(args);
    try {
      const output = execFileSync('gh', args, {
        encoding: 'utf-8',
        timeout,
        maxBuffer: MAX_OUTPUT_BYTES,
        stdio: ['pipe', 'pipe', 'pipe'],
        ...(env ? { env } : {}),
        ...(input !== undefined ? { input } : {}),
      });
      return String(output ?? '').trim();
    } catch (error: any) {
      logger.trace('GitHubAction', 'ExecuteGh', 'CLI failed', { error: error.message });
      throw this.mapExecutionError(error, timeout);
    }
  }

  /**
   * Map execution errors to GitHubError types. `timeout` is the time limit in milliseconds the command ran under.
   */
  protected mapExecutionError(error: any, timeout?: number): GitHubError {
    const message = error.message || String(error);

    // GitHub CLI not installed
    if (error.code === 'ENOENT') {
      return new GitHubNetworkError(
        'GitHub CLI (gh) not found',
        'Install the GitHub CLI from https://cli.github.com and run: gh auth login',
        error,
      );
    }

    // Output larger than the buffer (spawnSync/execFileSync: ENOBUFS; exec: ERR_CHILD_PROCESS_STDIO_MAXBUFFER)
    if (error.code === 'ENOBUFS' || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || message.includes('ENOBUFS')) {
      return new GitHubOutputTooLargeError(
        'GitHub CLI output exceeded the buffer limit (' + MAX_OUTPUT_BYTES / (1024 * 1024) + ' MB)',
        'This is not a network problem. Reduce the data requested or report a Catalyst bug with the command that failed',
        error,
      );
    }

    // Resource already exists (e.g. creating a duplicate label)
    if (message.includes('already exists')) {
      return new GitHubError('already_exists', message, 'Use a different name or edit the existing resource', error);
    }

    // Authentication errors
    if (
      message.includes('Not logged in') ||
      message.includes('not logged in') ||
      message.includes('auth login')
    ) {
      return new GitHubAuthError(
        'GitHub authentication required',
        'Run: gh auth login',
        error,
      );
    }

    // Not found errors
    if (
      message.includes('not found') ||
      message.includes('could not resolve') ||
      message.includes('Not Found')
    ) {
      return new GitHubNotFoundError(
        'GitHub resource not found',
        'Check that the repository, issue, or PR exists',
        error,
      );
    }

    // Permission errors
    if (
      message.includes('permission') ||
      message.includes('not accessible') ||
      message.includes('Forbidden')
    ) {
      return new GitHubPermissionError(
        'Insufficient permissions for GitHub operation',
        'Check your access token scopes and repository permissions',
        error,
      );
    }

    // Rate limit errors
    if (message.includes('rate limit') || message.includes('API rate limit')) {
      return new GitHubRateLimitError(
        'GitHub API rate limit exceeded',
        'Wait before retrying or use a different authentication token',
        error,
      );
    }

    // Timeout errors
    if (error.code === 'ETIMEDOUT' || message.includes('timed out')) {
      return new GitHubNetworkError(
        'GitHub CLI command timed out' + (timeout ? ` after ${timeout / 1000} seconds` : ''),
        'Check your network connection and try again. If this happens again on a large pull request or list, report a Catalyst bug with the command that failed',
        error,
      );
    }

    // Generic network/execution errors
    return new GitHubNetworkError(
      `GitHub CLI command failed: ${message}`,
      'Check your network connection and GitHub CLI installation',
      error,
    );
  }

  /**
   * Parse JSON response from GitHub CLI
   */
  protected parseJSON<T>(output: string): T {
    try {
      return JSON.parse(output) as T;
    } catch (error: any) {
      throw new GitHubError(
        'json_parse_error',
        'Failed to parse JSON response from GitHub CLI',
        'This may indicate an issue with the GitHub CLI installation',
        error,
      );
    }
  }

  /**
   * Get the current repository context (cached)
   */
  protected async getCurrentRepository(): Promise<string> {
    const key = process.cwd();
    const cached = GitHubActionBase.repositoryCache.get(key);
    if (cached) {
      return cached;
    }

    const output = this.executeCommand('gh repo view --json nameWithOwner');
    const data = this.parseJSON<{ nameWithOwner: string }>(output);
    GitHubActionBase.repositoryCache.set(key, data.nameWithOwner);
    return data.nameWithOwner;
  }

  /**
   * Extract issue/PR number from a GitHub URL returned by `gh create` commands.
   *
   * Only accepts URLs matching the expected GitHub pattern
   * (e.g. https://github.com/owner/repo/issues/42 or /pull/7).
   * Rejects arbitrary strings to avoid misinterpreting unexpected output.
   */
  protected extractNumberFromUrl(url: string): number {
    const match = url
      .trim()
      .match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:issues|pull)\/(\d+)$/);
    if (!match) {
      throw new GitHubError(
        'parse_error',
        `Unexpected output from GitHub CLI (expected an issue/PR URL): ${url}`,
        'This may indicate a change in GitHub CLI output format',
      );
    }
    return parseInt(match[1], 10);
  }

  /**
   * Extract comment ID from a GitHub comment URL returned by `gh comment` commands.
   *
   * Only accepts URLs matching the expected GitHub comment pattern
   * (e.g. https://github.com/owner/repo/issues/18#issuecomment-4109518383).
   * Rejects arbitrary strings to avoid misinterpreting unexpected output.
   */
  protected extractCommentIdFromUrl(url: string): { commentId: number; repoOwner: string; repoName: string } {
    const match = url
      .trim()
      .match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:issues|pull)\/\d+#issuecomment-(\d+)$/);
    if (!match) {
      throw new GitHubError(
        'parse_error',
        `Unexpected output from GitHub CLI (expected a comment URL): ${url}`,
        'This may indicate a change in GitHub CLI output format',
      );
    }
    return {
      repoOwner: match[1],
      repoName: match[2],
      commentId: parseInt(match[3], 10),
    };
  }

  /**
   * Escape shell arguments for safe command execution
   */
  protected escapeShellArg(arg: string): string {
    // Replace single quotes with '\'' and wrap in single quotes
    return `'${arg.replace(/'/g, "'\\''")}'`;
  }

  /**
   * Build repository flag for commands
   */
  protected async getRepoFlag(repository?: string): Promise<string> {
    if (repository) {
      return `-R ${this.escapeShellArg(repository)}`;
    }
    // Use current repository context
    const repo = await this.getCurrentRepository();
    return `-R ${this.escapeShellArg(repo)}`;
  }

  /**
   * Validate action configuration
   * Should throw CatalystError with action-specific error code if invalid
   */
  protected abstract validateConfig(config: TConfig): void;

  /**
   * Execute the GitHub operation
   * Returns result data or throws GitHubError
   */
  protected abstract executeGitHubOperation(config: TConfig): Promise<TResult>;

  /**
   * Format success message from result data
   */
  protected abstract getSuccessMessage(data: TResult): string;

  /**
   * Get the action name for error code prefixing
   * Default implementation extracts from class name (e.g., "GitHubIssueCreateAction" → "GitHubIssueCreate")
   */
  protected getActionName(): string {
    const className = this.constructor.name;
    // Remove "Action" suffix if present
    return className.endsWith('Action') ? className.slice(0, -6) : className;
  }

  /**
   * Format result value for PlaybookActionResult
   * Default implementation returns data as-is, but subclasses can override
   */
  protected formatResultValue(data: TResult): unknown {
    return data;
  }

  /**
   * Map GitHubError to action-specific error code
   */
  protected mapErrorCode(error: GitHubError): string {
    const actionName = this.getActionName();

    if (error instanceof GitHubAuthError) {
      return actionName + 'AuthenticationFailed';
    } else if (error instanceof GitHubNotFoundError) {
      return actionName + 'NotFound';
    } else if (error instanceof GitHubPermissionError) {
      return actionName + 'PermissionDenied';
    } else if (error instanceof GitHubRateLimitError) {
      return actionName + 'RateLimitExceeded';
    } else if (error instanceof GitHubOutputTooLargeError) {
      return actionName + 'OutputTooLarge';
    } else if (error instanceof GitHubNetworkError) {
      return actionName + 'NetworkError';
    } else {
      return actionName + 'Failed';
    }
  }

  /**
   * Map GitHubError to CatalystError with preserved guidance
   */
  protected mapError(error: GitHubError): CatalystError {
    const code = this.mapErrorCode(error);

    return new CatalystError(
      error.message,
      code,
      error.guidance || 'Check the error details and try again',
      error,
    );
  }
}
