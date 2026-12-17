/**
 * Run selected rules over the documents in scope.
 * @req FR:cli-check/check.execute
 */

import * as fs from 'fs';
import * as path from 'path';
import { loadPullRequestTitle, loadSpecs, loadTrackedCode, loadTrackedRollouts } from './documents';
import { loadConfig } from '../core/config';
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
  /** Reads the pull request title document; defaults to `gh pr view` */
  loadPullRequest?: (root: string) => Document | undefined;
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
export async function runChecks({ root, feature, patterns, fix, loadPullRequest = loadPullRequestTitle }: CheckRequest): Promise<CheckResult> {
  const config = await loadSeverityConfig(root);
  const specs = loadSpecs(root, feature);
  const rollouts = feature ? [] : loadTrackedRollouts(root);
  const active = selectRules(patterns)
    .map((rule) => ({ rule, severity: resolveSeverity(rule.id, config) }))
    .filter((r): r is { rule: Rule; severity: Exclude<Severity, 'disable'> } => r.severity !== 'disable');

  // Code files and the pull request title load only when a selected rule needs them, and never under a feature filter.
  // @req FR:cli-check/code.filter
  const code =
    !feature && active.some((r) => r.rule.documents === 'code')
      ? await loadTrackedCode(root, (await loadConfig(root)).traceability.paths)
      : [];

  // @req FR:cli-check/pr-title.filter
  const needsPr = !feature && active.some((r) => r.rule.documents === 'pull-request');
  const loaded = needsPr ? loadPullRequest(root) : undefined;
  // @req FR:cli-check/pr-title.scope.allow
  const pullRequest = loaded && {
    ...loaded,
    scopes: [...(loaded.scopes ?? []), ...(needsPr ? (await loadConfig(root)).check.prTitleScopes : [])],
  };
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
