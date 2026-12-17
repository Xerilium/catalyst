/**
 * `catalyst pr report`: record, or print, what an AI review found about one PR.
 */

import * as fs from 'fs';
import type { CLIOptions } from '../types';
import { CatalystError } from '../../core/errors';
import { defaultDeps, readRecords, reportsFile, sameHead, writeRecords, type PrActDeps, type Records } from './pr';

export interface PrReportOptions extends CLIOptions {
  /** JSON file that holds the record to save. */
  set?: string;
}

const invalid = (message: string): CatalystError => new CatalystError(message, 'InvalidInput', 'Usage: catalyst pr report <number> [--set <file>] [--json]');

/** Fields that hold one string, with the exclusive word limit of each. */
const TEXT_LIMITS: Record<string, number> = { why: 20, context: 20, problem: 20, proposal: 20 };
/** Fields that hold a list of strings, with the exclusive word limit of each item. */
const LIST_LIMITS: Record<string, number> = { items: 10, steps: 10 };
const PLAIN_TEXT = ['ask', 'server', 'holder', 'group'] as const;

const words = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

/**
 * Check one record against the PrReport data model. Throws on the first problem.
 * @req FR:cli-pr-report/$pr-report
 * @req FR:cli-pr-report/report.words
 * @req FR:cli-pr-report/report.exit
 */
export function validateReport(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {throw invalid('The record must be a JSON object.');}
  const rec = input as Record<string, unknown>;
  if (rec.verdict !== 'approve' && rec.verdict !== 'changes') {throw invalid('verdict must be "approve" or "changes".');}
  for (const [k, max] of Object.entries(TEXT_LIMITS)) {
    const v = rec[k];
    if (v === undefined) {continue;}
    if (typeof v !== 'string') {throw invalid(`${k} must be a string.`);}
    if (words(v) >= max) {throw invalid(`${k} has ${words(v)} words. Use fewer than ${max}.`);}
  }
  for (const [k, max] of Object.entries(LIST_LIMITS)) {
    const v = rec[k];
    if (v === undefined) {continue;}
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {throw invalid(`${k} must be a list of strings.`);}
    const long = (v as string[]).find((x) => words(x) >= max);
    if (long !== undefined) {throw invalid(`${k} has an item of ${words(long)} words. Use fewer than ${max}.`);}
  }
  for (const k of PLAIN_TEXT) {
    if (rec[k] !== undefined && typeof rec[k] !== 'string') {throw invalid(`${k} must be a string.`);}
  }
  if (rec.eta !== undefined && (typeof rec.eta !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(rec.eta) || Number.isNaN(Date.parse(rec.eta)))) {
    throw invalid('eta must be an ISO 8601 date.');
  }
  if (rec.answered !== undefined && typeof rec.answered !== 'boolean') {throw invalid('answered must be true or false.');}
  return rec;
}

/**
 * Save or print the report of one PR.
 * @req FR:cli-pr-report/report.@cli
 * @req FR:cli-pr-report/report.input
 * @req FR:cli-pr-report/report.input.record
 * @req FR:cli-pr-report/report.head
 * @req FR:cli-pr-report/report.stale
 * @req FR:cli-pr-report/report.store
 * @req FR:cli-pr-report/report.store.atomic
 * @req FR:cli-pr-report/report.store.other
 * @req FR:cli-pr-report/report.print
 * @req FR:cli-pr-report/report.exit
 */
export async function prReportCommand(numberArg: string, options: PrReportOptions = {}, deps: PrActDeps = defaultDeps(options)): Promise<void> {
  if (!/^\d+$/.test(numberArg)) {throw invalid(`Invalid PR number: "${numberArg}"`);}
  const n = numberArg;

  let view: { headRefOid?: string; url?: string };
  try { view = JSON.parse(await deps.exec('gh', ['pr', 'view', n, '--json', 'headRefOid,url'])) as typeof view; } catch (e) {
    throw new CatalystError(`Cannot read PR ${n}: ${(e as Error).message}`, 'PrReportFailed', 'Run from the PR repo checkout, signed in to gh.');
  }
  const repo = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(view.url ?? '')?.[1];
  const head = view.headRefOid?.toLowerCase();
  if (!repo || !head) {throw new CatalystError(`Cannot tell the repo or head of PR ${n}.`, 'PrReportFailed', 'Run from the PR repo checkout.');}
  const key = `${repo}#${n}`;
  const file = reportsFile(deps);
  const show = (v: unknown): string => JSON.stringify(v, null, options.json ? undefined : 2);

  if (options.set === undefined) {
    const rec = readRecords(file)[key];
    if (!rec) {deps.print('{}'); return;}
    deps.print(show(sameHead(rec.headSha, head) ? rec : { ...rec, stale: true }));
    return;
  }

  let raw: unknown;
  try { raw = JSON.parse(fs.readFileSync(options.set, 'utf8')); } catch (e) { throw invalid(`Cannot read the record file "${options.set}": ${(e as Error).message}`); }
  const rec: Record<string, unknown> = { ...validateReport(raw), headSha: head };
  // The queue reads `state` and `owner`; keep them when given and default `state` so the record stays readable.
  if (typeof rec.state !== 'string') {rec.state = 'reviewed';}
  const records = readRecords(file);
  records[key] = rec as Records[string];
  writeRecords(file, records);
  deps.print(show(rec));
}
