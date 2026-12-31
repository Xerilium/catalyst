/**
 * Write the PR state comment
 * @module playbooks/actions/git/pr-state-set-action
 */

import { GitHubActionBase } from './base';
import type { GitHubPRStateSetConfig } from './types';
import { PRStateStore } from './pr-state-store';
import type { StateComment } from './pr-state-store';
import { validatePR } from './pr-state-get-action';
import { applyPatch, emptyState, fitBody, parseBody, pointerBody, redact, sameState } from '../../../pr-state/format';
import type { PrState, StatePatch } from '../../../pr-state/format';
import { CatalystError } from '@core/errors';

/** Most write attempts before the action gives up */
// @req FR:playbook-actions-git/github-pr-state-set.concurrency.retry
const MAX_ATTEMPTS = 3;

/** The state as written, the comment, and what the write did */
export interface PRStateWriteResult {
  state: PrState;
  id: number;
  url: string;
  changed: boolean;
  redacted: number;
}

function invalidConfig(message: string): CatalystError {
  return new CatalystError(message, 'GitHubPRStateConfigInvalid', 'Pass the patch as a JSON object');
}

/** Patch as an object, from an object or a JSON string */
function toPatch(patch: GitHubPRStateSetConfig['patch']): StatePatch {
  if (patch === undefined || patch === null || patch === '') {
    return {};
  }
  let value: unknown = patch;
  if (typeof patch === 'string') {
    try {
      value = JSON.parse(patch);
    } catch {
      throw invalidConfig('Patch is not valid JSON');
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidConfig('Patch must be a JSON object');
  }
  return value as StatePatch;
}

/**
 * Action to merge a patch into a pull request's state comment
 */
export class GitHubPRStateSetAction extends GitHubActionBase<GitHubPRStateSetConfig, PRStateWriteResult> {
  // @req FR:playbook-actions-git/github-pr-state-set.@action
  static readonly actionType = 'github-pr-state-set';

  static readonly primaryProperty = 'pr';

  // @req FR:playbook-actions-git/common.validation
  protected validateConfig(config: GitHubPRStateSetConfig): void {
    validatePR(config.pr);
    if (Object.keys(toPatch(config.patch)).length === 0) {
      throw invalidConfig('Patch is required');
    }
  }

  /** Leave the patch out of the debug log; it may hold content that must not be logged */
  // @req NFR:playbook-actions-git/pr-state.secrets
  // @req NFR:playbook-actions-git/security.no-token-logging
  protected describeConfig(config: GitHubPRStateSetConfig): string {
    return JSON.stringify({ pr: config.pr, repository: config.repository });
  }

  // @req NFR:playbook-actions-git/pr-state.secrets
  protected describeResult(value: unknown): unknown {
    const { id, changed, redacted, state } = value as PRStateWriteResult;
    return { id, changed, redacted, rev: state.rev };
  }

  // @req FR:playbook-actions-git/github-pr-state-set.concurrency
  // @req FR:playbook-actions-git/github-pr-state-set.concurrency.verify
  protected async executeGitHubOperation(config: GitHubPRStateSetConfig): Promise<PRStateWriteResult> {
    const repository = config.repository || (await this.getCurrentRepository());
    const store = new PRStateStore((args, input) => this.executeGh(args, undefined, input), repository, config.pr);
    // @req FR:playbook-actions-git/github-pr-state-set.redact
    const { value: patch, count: redacted } = redact(toPatch(config.patch));
    // @req FR:playbook-actions-git/github-pr-state-set.close
    const close = store.closed();

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const current = store.list()[0];
      const base = current ? PRStateStore.stateOf(current) : emptyState();
      const next = applyPatch(base, patch);
      if (close) {
        next.status = 'closed';
      }

      // @req FR:playbook-actions-git/github-pr-state-set.idempotent
      if (current && sameState(base, next)) {
        return { state: base, id: current.id, url: current.html_url, changed: false, redacted };
      }

      // @req FR:playbook-actions-git/github-pr-state-set.revision
      next.rev = base.rev + 1;
      next.updated = new Date().toISOString();
      // @req FR:playbook-actions-git/github-pr-state-set.size
      const { state, body } = fitBody(next);

      if (!current) {
        // @req FR:playbook-actions-git/github-pr-state-set.create
        const created = store.create(body);
        const oldest = store.list()[0];
        if (oldest && oldest.id !== created.id) {
          // @req FR:playbook-actions-git/github-pr-state-set.create.race
          // @req FR:playbook-actions-git/github-pr-state-set.create.race.pointer
          store.edit(created.id, pointerBody(oldest.html_url));
          continue;
        }
        return { state, id: created.id, url: created.html_url, changed: true, redacted };
      }

      if (store.read(current.id).updated_at !== current.updated_at) {
        continue;
      }
      // @req FR:playbook-actions-git/github-pr-state-set.close.keep
      store.edit(current.id, body);
      if (this.landed(store.read(current.id), state)) {
        return { state, id: current.id, url: current.html_url, changed: true, redacted };
      }
    }
    throw new CatalystError(
      `Could not write PR state after ${MAX_ATTEMPTS} attempts; other writers kept changing it`,
      'GitHubPRStateConflict',
      'Wait a moment and write again',
    );
  }

  /** True when the comment holds the revision this writer wrote */
  private landed(comment: StateComment, state: PrState): boolean {
    const read = parseBody(comment.body)?.state;
    return read !== undefined && read.rev === state.rev && read.updated === state.updated;
  }

  protected getSuccessMessage(data: PRStateWriteResult): string {
    return data.changed ? `Wrote PR state rev ${data.state.rev}` : 'PR state already up to date';
  }

  // @req FR:playbook-actions-git/github-pr-state-set.output
  // @req FR:playbook-actions-git/github-pr-state-set.redact.count
  // @req FR:playbook-actions-git/common.result-structure
  protected formatResultValue(data: PRStateWriteResult): PRStateWriteResult {
    return data;
  }
}
