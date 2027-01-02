/**
 * Document loading for check rules.
 * @req FR:cli-check/spec.input
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { Document } from './types.js';
import { glob } from 'glob';
import { MAX_OUTPUT_BYTES } from '../core/limits.js';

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

/** Where to read the pull request from. */
export interface PullRequestSource {
  /** `gh` executable; default `gh` */
  gh?: string;
  /** GitHub Actions event payload; default `GITHUB_EVENT_PATH` */
  eventPath?: string;
}

interface PullRequestInfo {
  title: string;
  ready: boolean;
}

/**
 * The pull request from the GitHub Actions event payload. CI checks out a detached merge commit, where `gh pr view` finds nothing.
 * Undefined when there is no payload or it is not a pull request event.
 */
function readEventPullRequest(eventPath: string | undefined): PullRequestInfo | undefined {
  if (!eventPath || !fs.existsSync(eventPath)) {return undefined;}
  try {
    const pr = (JSON.parse(fs.readFileSync(eventPath, 'utf-8')) as { pull_request?: { title?: string; draft?: boolean; state?: string } }).pull_request;
    return pr ? { title: pr.title ?? '', ready: pr.state === 'open' && pr.draft !== true } : undefined;
  } catch {
    return undefined;
  }
}

/** The pull request for the current branch from one `gh pr view` call; undefined when gh fails or finds nothing. */
function readGhPullRequest(root: string, gh: string): PullRequestInfo | undefined {
  try {
    const out = execFileSync(gh, ['pr', 'view', '--json', 'title,isDraft,state'], {
      cwd: root,
      encoding: 'utf-8',
      maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15000,
    });
    if (!out.trim()) {return undefined;}
    const pr = JSON.parse(out) as { title?: string; isDraft?: boolean; state?: string };
    return { title: pr.title ?? '', ready: pr.state === 'OPEN' && pr.isDraft !== true };
  } catch {
    return undefined;
  }
}

/**
 * The pull request for the current branch, as a document: its title, plus whether it is ready to merge.
 * Undefined when there is no pull request or `gh` is missing, unauthenticated, or offline.
 * @req FR:cli-check/pr-title.input
 * @req FR:cli-check/pr-title.skip
 * @req FR:cli-check/rollout.input
 */
export function loadPullRequest(root: string, { gh = 'gh', eventPath = process.env.GITHUB_EVENT_PATH }: PullRequestSource = {}): Document | undefined {
  const pr = readEventPullRequest(eventPath) ?? readGhPullRequest(root, gh);
  const title = pr?.title.replace(/\r?\n$/, '');
  return pr && title ? { path: PULL_REQUEST_PATH, content: title, scopes: loadFeatureIds(root), pullRequestReady: pr.ready } : undefined;
}

/**
 * Git-tracked `.xe/rollouts/rollout-*.md` files except the blueprint rollout, sorted by path. Untracked rollouts are out of scope.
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

/** Largest file a code rule reads, in bytes. */
const MAX_CODE_BYTES = 1024 * 1024;

/** Scan paths for code rules: the traceability paths from config-settings. */
export interface CodePaths {
  code: string[];
  test: string[];
  exclude: string[];
}

/** A plain folder becomes a recursive glob; a pattern passes through. */
function toGlob(entry: string): string {
  return /[*?{]/.test(entry) ? entry : `${entry.replace(/\/+$/, '')}/**`;
}

/**
 * Git-tracked text files under the traceability code and test paths, minus its excludes, sorted by path. Any language, no extension list.
 * @req FR:cli-check/code.input
 */
export async function loadTrackedCode(root: string, paths: CodePaths): Promise<Document[]> {
  let listed: string;
  try {
    listed = execFileSync('git', ['ls-files'], {
      cwd: root,
      encoding: 'utf-8',
      maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return [];
  }
  const tracked = new Set(listed.split(/\r?\n/).filter(Boolean));
  const matched = await glob([...paths.code, ...paths.test].map(toGlob), {
    cwd: root,
    ignore: paths.exclude,
    nodir: true,
    dot: true,
    posix: true,
  });
  const docs: Document[] = [];
  for (const p of matched.filter((m) => tracked.has(m)).sort((a, b) => a.localeCompare(b))) {
    const file = path.join(root, p);
    if (!fs.existsSync(file) || fs.statSync(file).size > MAX_CODE_BYTES) {continue;}
    const content = fs.readFileSync(file, 'utf-8');
    if (content.includes('\0')) {continue;}
    docs.push({ path: p, content });
  }
  return docs;
}
