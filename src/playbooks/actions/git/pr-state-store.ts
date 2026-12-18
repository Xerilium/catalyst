/**
 * GitHub I/O for the PR state comment: list, find, read, create, and edit.
 * Uses only the GitHub API, so it works without a local checkout.
 * @module playbooks/actions/git/pr-state-store
 */

import { CatalystError } from '@core/errors';
import { isStateBody, parseBody } from '../../../pr-state/format';
import type { PrState } from '../../../pr-state/format';

/** Runs `gh` with an argument list and optional stdin; returns stdout */
export type GhRunner = (args: string[], input?: string) => string;

/** The fields of a GitHub issue comment the store uses */
export interface StateComment {
  id: number;
  body: string;
  author_association: string;
  user: { login: string; type: string } | null;
  created_at: string;
  updated_at: string;
  html_url: string;
}

const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

// @req FR:playbook-actions-git/github-pr-state-get.find.trusted
function trusted(c: StateComment): boolean {
  return TRUSTED.has(c.author_association) || c.user?.type === 'Bot';
}

function parse<T>(output: string): T {
  try {
    return JSON.parse(output) as T;
  } catch {
    throw new CatalystError('Unexpected output from GitHub CLI', 'GitHubPRStateFailed', 'Check `gh` is installed and signed in');
  }
}

/** Store bound to one pull request */
// @req FR:playbook-actions-git/github-pr-state-get.remote
// @req FR:playbook-actions-git/github-pr-state-set.remote
export class PRStateStore {
  constructor(
    private readonly gh: GhRunner,
    private readonly repository: string,
    private readonly pr: number,
  ) {}

  /** Trusted state comments, oldest first */
  // @req FR:playbook-actions-git/github-pr-state-get.find
  list(): StateComment[] {
    const pages = parse<StateComment[][]>(
      this.gh(['api', `repos/${this.repository}/issues/${this.pr}/comments`, '--paginate', '--slurp']),
    );
    return pages
      .flat()
      .filter((c) => isStateBody(c.body ?? '') && trusted(c))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
  }

  /** True when the PR is merged or closed */
  // @req FR:playbook-actions-git/github-pr-state-get.closed
  closed(): boolean {
    return this.gh(['api', `repos/${this.repository}/pulls/${this.pr}`, '--jq', '.state']).trim() === 'closed';
  }

  read(id: number): StateComment {
    return parse<StateComment>(this.gh(['api', `repos/${this.repository}/issues/comments/${id}`]));
  }

  create(body: string): StateComment {
    return parse<StateComment>(
      this.gh(['api', `repos/${this.repository}/issues/${this.pr}/comments`, '-X', 'POST', '--input', '-'], JSON.stringify({ body })),
    );
  }

  edit(id: number, body: string): StateComment {
    return parse<StateComment>(
      this.gh(['api', `repos/${this.repository}/issues/comments/${id}`, '-X', 'PATCH', '--input', '-'], JSON.stringify({ body })),
    );
  }

  /** State held by a comment; an unreadable data block is an error, so a write never replaces it blindly */
  static stateOf(c: StateComment): PrState {
    const parsed = parseBody(c.body);
    if (!parsed) {
      throw new CatalystError(
        `PR state comment ${c.html_url} has no readable data block`,
        'PRStateUnreadable',
        'Fix or remove the hidden data block in that comment, then try again',
      );
    }
    return parsed.state;
  }
}
