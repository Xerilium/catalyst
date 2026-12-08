/** Schedule file parsing and validation. */

import * as path from 'path';
import * as yaml from 'js-yaml';
import type { CatchUp, Check, RetryCause, Schedule, Scope, Trigger } from './types';
import { parseCron } from './cron';
import { parseDuration } from './duration';

export interface ParseResult {
  schedule?: Schedule;
  errors: string[];
  warnings: string[];
}

const KNOWN = new Set([
  'id', 'description', 'enabled', 'tz', 'on', 'check', 'playbook', 'catch-up', 'max-age', 'timeout', 'retry', 'host', 'env',
]);
const CHECK_KEYS = new Set(['script', 'playbook', 'timeout']);
const PLAYBOOK_KEYS = new Set(['path', 'inputs', 'ai', 'cwd']);
const RETRY_KEYS = new Set(['max', 'backoff', 'on']);
const MIN_EVERY_MS = 5 * 60_000;
const MAX_CHECK_MS = 10 * 60_000;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Parse one schedule file. Never throws; problems come back as `errors`.
 *
 * @req FR:playbook-triggers/config.@yaml
 * @req FR:playbook-triggers/config.input
 * @req FR:playbook-triggers/config.id
 * @req FR:playbook-triggers/config.invalid
 * @req FR:playbook-triggers/config.unknown-keys
 * @req FR:playbook-triggers/config.cwd.warn
 * @req FR:playbook-triggers/config.triggers
 * @req FR:playbook-triggers/config.triggers.unknown
 * @req FR:playbook-triggers/config.check
 * @req FR:playbook-triggers/config.check.timeout
 * @req FR:playbook-triggers/config.script-path
 * @req FR:playbook-triggers/config.secrets
 * @req FR:playbook-triggers/config.ai-check
 * @req FR:playbook-triggers/config.output
 * @req FR:playbook-triggers/trigger.every.minimum
 */
export function parseSchedule(input: { file: string; text: string; scope: Scope }): ParseResult {
  const { file, text, scope } = input;
  const errors: string[] = [];
  const warnings: string[] = [];
  const err = (field: string, msg: string): void => { errors.push(`${file}: ${field} ${msg}`); };

  let doc: unknown;
  try {
    doc = yaml.load(text, { schema: yaml.JSON_SCHEMA });
  } catch (e) {
    return { errors: [`${file}: invalid YAML: ${(e as Error).message.split('\n')[0]}`], warnings };
  }
  if (!isObject(doc)) { return { errors: [`${file}: expected a YAML mapping`], warnings }; }

  for (const key of Object.keys(doc)) {
    if (!KNOWN.has(key)) { err(key, 'is not a supported field'); }
  }

  const noUnknown = (field: string, obj: Record<string, unknown>, known: Set<string>): void => {
    for (const key of Object.keys(obj)) {
      if (!known.has(key)) { err(`${field}.${key}`, 'is not a supported field'); }
    }
  };

  const duration = (field: string, value: unknown, fallback: string): number => {
    try { return parseDuration(String(value ?? fallback)); } catch (e) { err(field, (e as Error).message); return 0; }
  };

  // id
  const base = path.basename(file).replace(/\.ya?ml$/, '');
  if (typeof doc.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(doc.id)) {
    err('id', 'must be kebab-case');
  } else if (doc.id !== base) {
    err('id', `"${doc.id}" must equal the file name "${base}"`);
  }

  if (doc.enabled !== undefined && typeof doc.enabled !== 'boolean') { err('enabled', 'must be true or false'); }
  if (doc.tz !== undefined) {
    try { new Intl.DateTimeFormat('en', { timeZone: String(doc.tz) }); } catch { err('tz', `"${doc.tz}" is not an IANA time zone`); }
  }

  // on
  const on: Trigger[] = [];
  if (!Array.isArray(doc.on) || doc.on.length === 0) {
    err('on', 'needs at least one trigger');
  } else {
    doc.on.forEach((raw, i) => {
      const where = `on[${i}]`;
      if (!isObject(raw) || Object.keys(raw).length !== 1) { err(where, 'must hold exactly one of cron, every, at'); return; }
      const [type, value] = Object.entries(raw)[0];
      try {
        if (type === 'cron') {
          parseCron(String(value));
          on.push({ cron: String(value) });
        } else if (type === 'every') {
          if (parseDuration(String(value)) < MIN_EVERY_MS) { throw new Error('interval must be at least 5m'); }
          on.push({ every: String(value) });
        } else if (type === 'at') {
          if (!/(Z|[+-]\d{2}:\d{2})$/.test(String(value)) || Number.isNaN(Date.parse(String(value)))) {
            throw new Error('needs an ISO 8601 instant with an offset, like 2026-11-12T09:00-08:00');
          }
          on.push({ at: String(value) });
        } else {
          err(where, `trigger "${type}" is not supported; use cron, every, or at`);
        }
      } catch (e) {
        err(where, `${type}: ${(e as Error).message}`);
      }
    });
  }

  // check
  let check: Check | undefined;
  if (doc.check !== undefined) {
    const g = doc.check;
    if (!isObject(g) || (typeof g.script !== 'string') === (typeof g.playbook !== 'string')) {
      err('check', 'must name exactly one of script or playbook');
    } else {
      noUnknown('check', g, CHECK_KEYS);
      if (g.timeout !== undefined && duration('check.timeout', g.timeout, '30s') > MAX_CHECK_MS) { err('check.timeout', 'must be at most 10m'); }
      if (typeof g.script === 'string') {
        const clean = path.posix.normalize(g.script.replace(/\\/g, '/'));
        if (scope === 'repo' && (path.posix.isAbsolute(clean) || !clean.startsWith('.xe/') || clean.split('/').includes('..'))) {
          err('check.script', 'must stay inside the repo\'s .xe/ folder');
        }
        check = { script: g.script, ...(g.timeout !== undefined ? { timeout: String(g.timeout) } : {}) };
      } else {
        check = { playbook: String(g.playbook), ...(g.timeout !== undefined ? { timeout: String(g.timeout) } : {}) };
      }
    }
  }

  // playbook
  if (doc.playbook !== undefined && !isObject(doc.playbook)) { err('playbook', 'must be a mapping'); }
  const pbRaw = isObject(doc.playbook) ? doc.playbook : {};
  noUnknown('playbook', pbRaw, PLAYBOOK_KEYS);
  if (typeof pbRaw.path !== 'string' || pbRaw.path === '') { err('playbook.path', 'is required'); }
  if (pbRaw.cwd !== undefined && scope !== 'user') { err('playbook.cwd', 'is allowed in user scope only'); }
  if (pbRaw.ai !== undefined && typeof pbRaw.ai !== 'boolean') { err('playbook.ai', 'must be true or false'); }
  let inputs: Record<string, string> | undefined;
  if (pbRaw.inputs !== undefined) {
    if (!isObject(pbRaw.inputs)) { err('playbook.inputs', 'must be a mapping'); } else {
      inputs = Object.fromEntries(Object.entries(pbRaw.inputs).map(([k, v]) => [k, String(v)]));
    }
  }

  // scalars
  const catchUp = (doc['catch-up'] ?? 'latest') as string;
  if (!['none', 'latest', 'all'].includes(catchUp)) { err('catch-up', 'must be none, latest, or all'); }
  const maxAgeMs = duration('max-age', doc['max-age'], '6h');
  const timeoutMs = duration('timeout', doc.timeout, '1h');

  if (doc.retry !== undefined && !isObject(doc.retry)) { err('retry', 'must be a mapping like { max: 0 }'); }
  const retryRaw = isObject(doc.retry) ? doc.retry : {};
  noUnknown('retry', retryRaw, RETRY_KEYS);
  const max = retryRaw.max === undefined ? 2 : Number(retryRaw.max);
  if (!Number.isInteger(max) || max < 0) { err('retry.max', 'must be a whole number, 0 or more'); }
  const backoffMs = duration('retry.backoff', retryRaw.backoff, '5m');
  const retryOn = (retryRaw.on ?? ['error', 'timeout']) as unknown;
  if (!Array.isArray(retryOn) || retryOn.some((c) => c !== 'error' && c !== 'timeout')) {
    err('retry.on', 'must list error, timeout, or both');
  }

  if (doc.host !== undefined && typeof doc.host !== 'string') { err('host', 'must be a string'); }

  const env: string[] = [];
  if (doc.env !== undefined) {
    if (!Array.isArray(doc.env)) { err('env', 'must be a list of variable names'); } else {
      doc.env.forEach((name, i) => {
        if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
          err(`env[${i}]`, 'must be a bare variable name; values never go in schedule files');
        } else { env.push(name); }
      });
    }
  }

  if (scope === 'user' && typeof pbRaw.path === 'string' && pbRaw.cwd === undefined && !/[\\/]/.test(pbRaw.path)) {
    warnings.push(`${file}: playbook path "${pbRaw.path}" is a bare name and playbook.cwd is not set; Catalyst looks for it in your home folder, so set playbook.cwd or use a path`);
  }

  if (pbRaw.ai === true && check === undefined) {
    warnings.push(`${file}: playbook.ai is true with no check; every run time would start the AI`);
  }

  if (errors.length > 0) { return { errors, warnings }; }

  const schedule: Schedule = {
    id: doc.id as string,
    ...(typeof doc.description === 'string' ? { description: doc.description } : {}),
    enabled: doc.enabled !== false,
    ...(doc.tz !== undefined ? { tz: String(doc.tz) } : {}),
    on,
    ...(check ? { check } : {}),
    playbook: {
      path: pbRaw.path as string,
      ...(inputs ? { inputs } : {}),
      ...(pbRaw.ai !== undefined ? { ai: pbRaw.ai as boolean } : {}),
      ...(pbRaw.cwd !== undefined ? { cwd: String(pbRaw.cwd) } : {}),
    },
    catchUp: catchUp as CatchUp,
    maxAgeMs,
    timeoutMs,
    retry: { max, backoffMs, on: retryOn as RetryCause[] },
    ...(typeof doc.host === 'string' ? { host: doc.host } : {}),
    env,
    scope,
  };
  return { schedule, errors, warnings };
}
