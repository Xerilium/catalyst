/**
 * Document loading for check rules.
 * @req FR:cli-check/spec.input
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { Document } from './types';
import { CODE_EXTENSIONS } from './rules/code';
import { MAX_OUTPUT_BYTES } from '../core/limits';

/** Match a feature ID against an exact ID or a `*` / `?` glob. */
export function featureMatcher(pattern: string | undefined): (id: string) => boolean {
  if (!pattern) {return () => true;}
  if (!/[*?]/.test(pattern)) {return (id) => id === pattern;}
  const regex = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return (id) => regex.test(id);
}

/**
 * Every `.xe/features/**\/spec.md` whose feature ID matches `feature`, sorted by path.
 * @req FR:cli-check/check.input
 */
export function loadSpecs(root: string, feature?: string): Document[] {
  const featuresDir = path.join(root, '.xe', 'features');
  const matches = featureMatcher(feature);
  const docs: Document[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name === 'spec.md') {
        const id = path.relative(featuresDir, dir).split(path.sep).join('/');
        if (matches(id)) {
          docs.push({
            path: path.relative(root, full).split(path.sep).join('/'),
            content: fs.readFileSync(full, 'utf-8'),
          });
        }
      }
    }
  };
  if (fs.existsSync(featuresDir)) {walk(featuresDir);}
  return docs.sort((a, b) => a.path.localeCompare(b.path));
}

const PULL_REQUEST_PATH = 'pull-request';

/** Feature IDs: every directory under `.xe/features` that holds a `spec.md`, nested IDs included. */
export function loadFeatureIds(root: string): string[] {
  return loadSpecs(root).map((d) => d.path.replace(/^\.xe\/features\//, '').replace(/\/spec\.md$/, ''));
}

/**
 * The title of the pull request attached to the current branch, as a document.
 * Undefined when there is no pull request or `gh` is missing, unauthenticated, or offline.
 * @req FR:cli-check/pr-title.input
 * @req FR:cli-check/pr-title.skip
 */
export function loadPullRequestTitle(root: string, gh = 'gh'): Document | undefined {
  try {
    const out = execFileSync(gh, ['pr', 'view', '--json', 'title', '--jq', '.title'], {
      cwd: root,
      encoding: 'utf-8',
      maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15000,
    });
    const title = out.replace(/\r?\n$/, '');
    return title ? { path: PULL_REQUEST_PATH, content: title, scopes: loadFeatureIds(root) } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Git-tracked `.xe/rollouts/rollout-*.md` files except the blueprint rollout, sorted by path. Untracked rollouts are legitimate scratch.
 * @req FR:cli-check/rollout.input
 */
export function loadTrackedRollouts(root: string): Document[] {
  let listed: string;
  try {
    listed = execFileSync('git', ['ls-files', '--', '.xe/rollouts/rollout-*.md'], {
      cwd: root,
      encoding: 'utf-8',
      maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return [];
  }
  return listed
    .split(/\r?\n/)
    .filter((p) => p && !p.endsWith('/rollout-blueprint.md') && fs.existsSync(path.join(root, p)))
    .sort((a, b) => a.localeCompare(b))
    .map((p) => ({ path: p, content: fs.readFileSync(path.join(root, p), 'utf-8') }));
}

const SKIPPED_CODE = /(^|\/)(node_modules|fixtures|dist|coverage)\/|\.d\.[cm]?ts$/;

/**
 * Git-tracked source and test files in a language the code rules read, sorted by path. Declaration, fixture, and dependency files are skipped.
 * @req FR:cli-check/code.input
 */
export function loadTrackedCode(root: string): Document[] {
  let listed: string;
  try {
    listed = execFileSync('git', ['ls-files', '--', ...CODE_EXTENSIONS.map((e) => `*.${e}`)], {
      cwd: root,
      encoding: 'utf-8',
      maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return [];
  }
  return listed
    .split(/\r?\n/)
    .filter((p) => p && !SKIPPED_CODE.test(p) && fs.existsSync(path.join(root, p)))
    .sort((a, b) => a.localeCompare(b))
    .map((p) => ({ path: p, content: fs.readFileSync(path.join(root, p), 'utf-8') }));
}
