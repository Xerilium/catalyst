/**
 * Run selected rules over the documents in scope.
 * @req FR:cli-check/check.execute
 */

import * as fs from 'fs';
import * as path from 'path';
import { loadPullRequest as loadPullRequestDocument, loadSpecs, loadTrackedCode, loadTrackedRollouts } from './documents';
import { loadConfig } from '../core/config';
import { loadCanonical } from './canonical';
import { selectRules } from './registry';
import { loadSeverityConfig, resolveSeverity } from './severity';
import type { Document, Finding, Rule, Severity } from './types';

export interface CheckRequest {
  root: string;
  /** Feature ID, or `*` / `?` glob; all features when omitted */
  feature?: string;
  /** Rule IDs or `{namespace}.*` wildcards; all rules when omitted */
  patterns?: string[];
  /** Apply fixes from fixable rules before reporting */
  fix?: boolean;
  /** Reads the pull request document; defaults to the GitHub Actions event payload, else `gh pr view` */
  loadPullRequest?: (root: string) => Document | undefined;
  /** Current UTC date, `YYYY-MM-DD`; defaults to now */
  today?: string;
}

export interface CheckResult {
  /** Documents in scope */
  documents: number;
  /** Sorted by file, line, then rule */
  findings: Finding[];
}

/**
 * @req FR:cli-check/severity.disable
 * @req FR:cli-check/check.fix
 * @req FR:cli-check/check.fix.report
 */
export async function runChecks({
  root,
  feature,
  patterns,
  fix,
  loadPullRequest = (r) => loadPullRequestDocument(r),
  today = new Date().toISOString().slice(0, 10),
}: CheckRequest): Promise<CheckResult> {
  const config = await loadSeverityConfig(root);
  const specs = loadSpecs(root, feature);
  const rollouts = feature ? [] : loadTrackedRollouts(root);
  const active = selectRules(patterns)
    .map((rule) => ({ rule, severity: resolveSeverity(rule.id, config, rule.defaultSeverity) }))
    .filter((r): r is { rule: Rule; severity: Exclude<Severity, 'disable'> } => r.severity !== 'disable');

  // Code files and the pull request title load only when a selected rule needs them, and never under a feature filter.
  // @req FR:cli-check/code.filter
  const code =
    !feature && active.some((r) => r.rule.documents === 'code')
      ? await loadTrackedCode(root, (await loadConfig(root)).traceability.paths)
      : [];

  // @req FR:cli-check/ui.canonical.input
  if (code.length > 0 && active.some((r) => r.rule.id === 'ui.canonical')) {
    const canonical = loadCanonical((await loadConfig(root)).check.canonical);
    for (const doc of code) {doc.canonical = canonical;}
  }

  // The pull request loads once, for its title or for the ready state that rollout rules read.
  // @req FR:cli-check/pr-title.filter
  const needsTitle = !feature && active.some((r) => r.rule.documents === 'pull-request');
  const needsReady = rollouts.length > 0 && active.some((r) => r.rule.documents === 'rollout');
  const loaded = needsTitle || needsReady ? loadPullRequest(root) : undefined;
  // @req FR:cli-check/pr-title.scope.allow
  const pullRequest = needsTitle && loaded ? { ...loaded, scopes: [...(loaded.scopes ?? []), ...(await loadConfig(root)).check.prTitleScopes] } : undefined;
  // @req FR:cli-check/rollout.input
  for (const doc of rollouts) {
    doc.pullRequestReady = loaded?.pullRequestReady === true;
    doc.today = today;
  }
  const docsByKind = { spec: specs, rollout: rollouts, 'pull-request': pullRequest ? [pullRequest] : [], code };

  if (fix) {
    for (const { rule } of active) {
      if (!rule.fix) {continue;}
      for (const doc of docsByKind[rule.documents]) {
        const fixed = rule.fix(doc);
        if (fixed !== doc.content) {
          fs.writeFileSync(path.join(root, doc.path), fixed);
          doc.content = fixed;
        }
      }
    }
  }

  const findings: Finding[] = [];
  for (const { rule, severity } of active) {
    for (const doc of docsByKind[rule.documents]) {
      for (const f of rule.check(doc)) {
        findings.push({ file: doc.path, line: f.line, rule: rule.id, severity, text: f.text });
      }
    }
  }
  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule));
  return { documents: specs.length + rollouts.length, findings };
}
