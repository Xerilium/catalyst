/**
 * GitHub pull request comment action
 * @module playbooks/actions/git/pr-comment-action
 */

import { GitHubActionBase } from './base';
import type { GitHubPRCommentConfig, CommentData } from './types';
import { CatalystError } from '@core/errors';
import { withCommentMarker } from './comment-marker';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Result type for PR comment action (simplified to id and url)
 */
interface PRCommentResult {
  id: number;
  url: string;
}

/**
 * Action to add a comment to an existing GitHub pull request
 * @req FR:playbook-actions-git/pull-requests.comment
 * @req FR:playbook-actions-git/common.validation
 * @req FR:playbook-actions-git/common.result-structure
 */
export class GitHubPRCommentAction extends GitHubActionBase<GitHubPRCommentConfig, CommentData> {
  static readonly actionType = 'github-pr-comment';

  static readonly primaryProperty = 'pr';

  protected validateConfig(config: GitHubPRCommentConfig): void {
    if (typeof config.comments === 'string') {
      const raw = config.comments as string;
      if (raw.trim() === '') {
        config.comments = undefined;
      } else {
        try {
          config.comments = JSON.parse(raw);
        } catch {
          throw new CatalystError(
            '--comments is not valid JSON',
            'GitHubPRCommentConfigInvalid',
            'Pass --comments as a JSON array of {path, line, body}',
          );
        }
      }
    }
    if (!config.pr || typeof config.pr !== 'number' || config.pr <= 0) {
      throw new CatalystError(
        'PR number is required and must be a positive integer',
        'GitHubPRCommentConfigInvalid',
        'Provide a valid pull request number',
      );
    }

    const stateOnly = !!config.thread && !!config.threadState;
    if ((!config.body || config.body.trim() === '') && !stateOnly && !config.comments?.length) {
      throw new CatalystError(
        'Comment body is required and cannot be empty',
        'GitHubPRCommentConfigInvalid',
        'Provide a non-empty comment body',
      );
    }

    if (config.threadState && !config.thread) {
      throw new CatalystError(
        'threadState needs a thread',
        'GitHubPRCommentConfigInvalid',
        'Provide the review thread node ID in thread',
      );
    }
    if (config.threadState && config.threadState !== 'resolve' && config.threadState !== 'discuss') {
      throw new CatalystError(
        `Unknown threadState: ${config.threadState}`,
        'GitHubPRCommentConfigInvalid',
        'Use resolve or discuss',
      );
    }
    if (config.path !== undefined && (!config.body || config.body.trim() === '')) {
      throw new CatalystError(
        'A line comment needs a non-blank body',
        'GitHubPRCommentConfigInvalid',
        'Provide a body for the path comment',
      );
    }
    if (config.path !== undefined && (!config.path || !Number.isInteger(config.line) || (config.line as number) <= 0)) {
      throw new CatalystError(
        'A line comment needs a path and a positive line',
        'GitHubPRCommentConfigInvalid',
        'Provide both path and line',
      );
    }
    for (const c of (config.comments as Array<{ path: string; line: number; body: string }> | undefined) ?? []) {
      if (!c.path || !Number.isInteger(c.line) || c.line <= 0 || !c.body?.trim()) {
        throw new CatalystError(
          'Each line comment needs a path, a positive line and a body',
          'GitHubPRCommentConfigInvalid',
          'Fix the comments entry',
        );
      }
    }
  }

  private mark(body: string, config: GitHubPRCommentConfig): string {
    // @req FR:playbook-actions-git/github-pr-comment.marker
    return config.type ? withCommentMarker(body, { type: config.type, severity: config.severity, platform: config.aiPlatform }) : body;
  }

  /**
   * Reply in a review thread and/or set its state, by thread node ID
   * @req FR:playbook-actions-git/github-pr-comment.thread
   * @req FR:playbook-actions-git/github-pr-comment.thread-resolve
   * @req FR:playbook-actions-git/github-pr-comment.thread-discuss
   */
  private threadOperation(config: GitHubPRCommentConfig): CommentData {
    const thread = config.thread as string;
    let result: CommentData = { id: 0, url: '', body: '', createdAt: '' };
    if (config.body && config.body.trim() !== '') {
      const query = 'mutation($t:ID!,$b:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$t,body:$b}){comment{databaseId url body createdAt}}}';
      const out = this.executeGh(['api', 'graphql', '-f', `query=${query}`, '-f', `t=${thread}`, '-f', `b=${this.mark(config.body, config)}`]);
      const c = this.parseJSON<any>(out)?.data?.addPullRequestReviewThreadReply?.comment ?? {};
      result = { id: c.databaseId ?? 0, url: c.url ?? '', body: c.body ?? '', createdAt: c.createdAt ?? '' };
    }
    if (config.threadState) {
      const mutation = config.threadState === 'resolve' ? 'resolveReviewThread' : 'unresolveReviewThread';
      const query = `mutation($t:ID!){${mutation}(input:{threadId:$t}){thread{id isResolved}}}`;
      this.executeGh(['api', 'graphql', '-f', `query=${query}`, '-f', `t=${thread}`]);
    }
    return result;
  }

  /**
   * Post line comments as one review
   * @req FR:playbook-actions-git/github-pr-comment.line
   */
  private async lineOperation(config: GitHubPRCommentConfig): Promise<CommentData> {
    const repo = config.repository ?? (await this.getCurrentRepository());
    const comments = [
      ...(config.path !== undefined ? [{ path: config.path, line: config.line as number, body: config.body }] : []),
      ...((config.comments as Array<{ path: string; line: number; body: string; type?: string; severity?: string }> | undefined) ?? []),
    ].map((c) => ({ path: c.path, line: c.line, side: 'RIGHT', body: this.mark(c.body, { ...config, type: ('type' in c && c.type) || config.type, severity: ('severity' in c && c.severity) || config.severity }) }));
    const payload: Record<string, unknown> = { event: 'COMMENT', comments };
    if (config.commit) {payload.commit_id = config.commit;}
    if (config.path === undefined && config.body?.trim()) {payload.body = this.mark(config.body, config);}
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-review-'));
    const file = path.join(dir, 'review.json');
    try {
      fs.writeFileSync(file, JSON.stringify(payload));
      const out = this.executeGh(['api', `repos/${repo}/pulls/${config.pr}/reviews`, '--input', file]);
      const r = this.parseJSON<any>(out);
      return { id: r.id, url: r.html_url ?? r.url ?? '', body: r.body ?? '', createdAt: r.submitted_at ?? '' };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  protected async executeGitHubOperation(
    config: GitHubPRCommentConfig,
  ): Promise<CommentData> {
    if (config.thread) {return this.threadOperation(config);}
    if (config.path !== undefined || config.comments?.length) {return this.lineOperation(config);}
    const repoFlag = await this.getRepoFlag(config.repository);
    const body = this.mark(config.body, config);
    const command = `gh pr comment ${config.pr} ${repoFlag} --body ${this.escapeShellArg(body)}`;

    // gh pr comment outputs only the comment URL; use gh api to get structured data
    const commentUrl = this.executeCommand(command);
    const { commentId, repoOwner, repoName } = this.extractCommentIdFromUrl(commentUrl);
    const apiCommand = `gh api repos/${repoOwner}/${repoName}/issues/comments/${commentId}`;
    const output = this.executeCommand(apiCommand);
    const rawData = this.parseJSON<any>(output);

    return {
      id: rawData.id,
      url: rawData.html_url || rawData.url,
      body: rawData.body,
      createdAt: rawData.created_at || rawData.createdAt,
    };
  }

  protected getSuccessMessage(_data: CommentData): string {
    return `Added comment to PR`;
  }

  protected formatResultValue(data: CommentData): PRCommentResult {
    return {
      id: data.id,
      url: data.url,
    };
  }

  // Override execute to provide better success message with PR number
  async execute(config: GitHubPRCommentConfig) {
    // Playbook inputs arrive as empty strings when unset
    const c = config as any;
    for (const k of ['thread', 'threadState', 'path', 'line', 'type', 'severity', 'aiPlatform']) {if (c[k] === '') {delete c[k];}}
    if (typeof c.line === 'string') {c.line = Number(c.line);}
    if (Array.isArray(c.comments) && c.comments.length === 0) {delete c.comments;}
    const result = await super.execute(config);
    if (result.code === 'Success') {
      result.message = `Added comment to PR #${config.pr}`;
    }
    return result;
  }
}
