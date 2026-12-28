/**
 * PR state comment format: parse, render, merge, redact, and fit to size.
 * Pure functions with no I/O.
 * @module pr-state/format
 */

import { CatalystError } from '../core/errors';

/** Format version this library writes and the newest it reads */
// @req FR:pull-request-workflow/state.marker
export const FORMAT_VERSION = 1;

/** Largest body a writer produces, below GitHub's 65,536-character comment limit */
// @req FR:playbook-actions-git/github-pr-state-set.size
// @req NFR:playbook-actions-git/pr-state.size
export const BODY_LIMIT = 60000;

const MARKER = (v: number) => `<!-- catalyst:pr-state v=${v} -->`;
const MARKER_PATTERN = /^<!-- catalyst:pr-state v=(\d+) -->/;
const DATA_OPEN = '<!-- catalyst:pr-state:data';
const DATA_PATTERN = /<!-- catalyst:pr-state:data\n([\s\S]*?)\n-->/;
const REDACTED = '[REDACTED]';

// @req FR:playbook-actions-git/$state-item
export interface StateItem {
  id: string;
  text: string;
  status?: 'open' | 'resolved' | 'done';
  url?: string;
}

// @req FR:playbook-actions-git/$report
export interface Report {
  summary: string;
  detail?: string;
  at: string;
}

// @req FR:playbook-actions-git/$session
export interface Session {
  id: string;
  kind: 'local' | 'cloud';
  url?: string;
  at: string;
}

/** The step a PR is in */
export const PHASES = ['review', 'update', 'waiting', 'ready'] as const;
export type Phase = (typeof PHASES)[number];

/** How the last sweep pass ended */
export const SWEEP_OUTCOMES = ['reviewed', 'updated', 'clean', 'skipped', 'blocked'] as const;

// @req FR:playbook-actions-git/$last-sweep
export interface LastSweep {
  at: string;
  outcome: (typeof SWEEP_OUTCOMES)[number];
  head?: string;
}

// @req FR:playbook-actions-git/$pr-state
// @req FR:pull-request-workflow/state.schema
export interface PrState {
  v: number;
  rev: number;
  status: 'open' | 'closed';
  updated?: string;
  truncated?: number;
  /** Repository path of the rollout file that holds the run state */
  rollout?: string;
  decisions: StateItem[];
  threads: StateItem[];
  // @req FR:pull-request-workflow/state.blockers
  blockers: StateItem[];
  followUps: StateItem[];
  report?: Report;
  session?: Session;
  /** The step the PR is in */
  // @req FR:pull-request-workflow/state.phase
  phase?: Phase;
  /** Opaque ID of the agent or person who acts next */
  // @req FR:pull-request-workflow/state.owner
  owner?: string;
  // @req FR:pull-request-workflow/state.sweep
  lastSweep?: LastSweep;
  [unknown: string]: unknown;
}

// @req FR:playbook-actions-git/$state-patch
export interface StatePatch {
  decisions?: StateItem[];
  threads?: StateItem[];
  blockers?: StateItem[];
  followUps?: StateItem[];
  report?: Report;
  session?: Session;
  phase?: Phase;
  owner?: string;
  lastSweep?: LastSweep;
  [unknown: string]: unknown;
}

const LIST_SECTIONS = ['decisions', 'threads', 'blockers', 'followUps'] as const;
type ListSection = (typeof LIST_SECTIONS)[number];

/** Fields only the writer sets; a patch cannot change them */
const WRITER_FIELDS = new Set(['v', 'rev', 'updated', 'truncated']);

/** A new, empty, open state */
// @req FR:playbook-actions-git/github-pr-state-get.empty
export function emptyState(): PrState {
  return { v: FORMAT_VERSION, rev: 0, status: 'open', decisions: [], threads: [], blockers: [], followUps: [] };
}

/** True when a comment body starts with the state marker */
// @req FR:pull-request-workflow/state.marker
export function isStateBody(body: string): boolean {
  return MARKER_PATTERN.test(body);
}

/**
 * Read the state from a comment body. Returns null when the body has no marker or no data block.
 */
// @req FR:pull-request-workflow/state.data.truth
// @req FR:pull-request-workflow/state.version
// @req FR:pull-request-workflow/state.unknown.read
export function parseBody(body: string): { version: number; state: PrState } | null {
  const marker = body.match(MARKER_PATTERN);
  if (!marker) {
    return null;
  }
  const version = Number(marker[1]);
  if (version > FORMAT_VERSION) {
    throw new CatalystError(
      `PR state format version ${version} is newer than this Catalyst supports (${FORMAT_VERSION})`,
      'PRStateVersionUnsupported',
      'Upgrade @xerilium/catalyst to read this PR state',
    );
  }
  const data = body.match(DATA_PATTERN);
  if (!data) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(data[1]);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  return { version, state: normalize(raw as Record<string, unknown>) };
}

/** Fill required fields so readers can rely on them; keep every other field */
// @req FR:pull-request-workflow/state.unknown
function normalize(raw: Record<string, unknown>): PrState {
  const state = { ...emptyState(), ...raw } as PrState;
  for (const key of LIST_SECTIONS) {
    if (!Array.isArray(state[key])) {
      state[key] = [];
    }
  }
  if (state.status !== 'closed') {
    state.status = 'open';
  }
  state.rev = Number.isInteger(state.rev) ? state.rev : 0;
  return state;
}

/** Render the full comment body: marker, readable view, then the hidden data block */
// @req FR:pull-request-workflow/state.view
// @req FR:pull-request-workflow/state.data
export function renderBody(state: PrState): string {
  return [MARKER(FORMAT_VERSION), renderView(state), renderData(state)].join('\n');
}

// @req FR:pull-request-workflow/state.data.escape
function renderData(state: PrState): string {
  const json = JSON.stringify(state).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `${DATA_OPEN}\n${json}\n-->`;
}

/** One line per item, so an item can never break the list */
function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ');
}

function itemLine(item: StateItem, checkbox: boolean): string {
  const text = item.url ? `[${oneLine(item.text)}](${item.url})` : oneLine(item.text);
  if (!checkbox) {
    return `- ${text}`;
  }
  return `- [${item.status === 'resolved' || item.status === 'done' ? 'x' : ' '}] ${text}`;
}

function listView(items: StateItem[], checkbox: boolean): string {
  return items.length ? items.map((i) => itemLine(i, checkbox)).join('\n') : '- None';
}

// @req FR:pull-request-workflow/state.view.prefix
// @req FR:pull-request-workflow/state.view.order
// @req FR:pull-request-workflow/state.header
function renderView(state: PrState): string {
  const head = [`⚛️ [Catalyst] PR state · ${state.status} · rev ${state.rev}`];
  if (state.updated) {
    head.push(`updated ${state.updated}`);
  }
  if (state.phase) {
    head.push(`phase ${state.phase}`);
  }
  if (state.owner) {
    head.push(`owner ${oneLine(state.owner)}`);
  }
  if (state.truncated) {
    head.push(`${state.truncated} items cut to fit`);
  }
  if (state.rollout) {
    head.push(`rollout \`${oneLine(state.rollout)}\``);
  }
  const report = state.report
    ? [`${oneLine(state.report.summary)} (${state.report.at})`, ...(state.report.detail ? ['', state.report.detail] : [])].join('\n')
    : 'None';
  const sweep = state.lastSweep
    ? `${state.lastSweep.outcome} (${state.lastSweep.at})${state.lastSweep.head ? ` at \`${state.lastSweep.head.slice(0, 7)}\`` : ''}`
    : 'None';
  const session = state.session
    ? `${state.session.kind} session ${state.session.url ? `[${state.session.id}](${state.session.url})` : state.session.id} (${state.session.at})`
    : 'None';
  return [
    head.join(' · '),
    '',
    '### Decisions',
    '',
    listView(state.decisions, false),
    '',
    '### Open threads',
    '',
    listView(state.threads, true),
    '',
    '### Blockers',
    '',
    listView(state.blockers, true),
    '',
    '### Last report',
    '',
    report,
    '',
    '### Follow-ups',
    '',
    listView(state.followUps, true),
    '',
    '### Last sweep',
    '',
    sweep,
    '',
    '### Session',
    '',
    session,
    '',
  ].join('\n');
}

function invalid(message: string): CatalystError {
  return new CatalystError(message, 'PRStatePatchInvalid', 'Fix the patch; run `catalyst pr state --help` for its shape');
}

function checkItems(key: string, items: unknown): StateItem[] {
  if (!Array.isArray(items)) {
    throw invalid(`Patch field "${key}" must be a list of items`);
  }
  for (const item of items) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id || item.id.length > 100) {
      throw invalid(`Each "${key}" item needs an id of 1-100 characters`);
    }
    if (typeof item.text !== 'string') {
      throw invalid(`Item "${item.id}" in "${key}" needs a text string`);
    }
  }
  return items as StateItem[];
}

// @req FR:playbook-actions-git/github-pr-state-set.validate
function checkDriverField(key: string, value: unknown): void {
  if (key === 'phase' && !(PHASES as readonly unknown[]).includes(value)) {
    throw invalid(`Patch field "phase" must be one of: ${PHASES.join(', ')}`);
  }
  if (key === 'owner' && (typeof value !== 'string' || value.length < 1 || value.length > 100)) {
    throw invalid('Patch field "owner" must be a string of 1-100 characters');
  }
  if (key === 'lastSweep') {
    const sweep = value as Partial<LastSweep> | null;
    const ok =
      !!sweep &&
      typeof sweep === 'object' &&
      !Array.isArray(sweep) &&
      typeof sweep.at === 'string' &&
      (SWEEP_OUTCOMES as readonly unknown[]).includes(sweep.outcome) &&
      (sweep.head === undefined || typeof sweep.head === 'string');
    if (!ok) {
      throw invalid(`Patch field "lastSweep" needs "at" and an "outcome" of: ${SWEEP_OUTCOMES.join(', ')}`);
    }
  }
}

/** Merge a patch into a state, section by section. Returns a new state. */
// @req FR:playbook-actions-git/github-pr-state-set.merge
export function applyPatch(state: PrState, patch: StatePatch): PrState {
  const next = structuredClone(state);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || WRITER_FIELDS.has(key)) {
      continue;
    }
    if ((LIST_SECTIONS as readonly string[]).includes(key)) {
      next[key as ListSection] = upsert(next[key as ListSection], checkItems(key, value));
    } else {
      checkDriverField(key, value);
      // @req FR:playbook-actions-git/github-pr-state-set.merge.single
      next[key] = structuredClone(value);
    }
  }
  // @req FR:playbook-actions-git/github-pr-state-set.merge.keep
  return next;
}

// @req FR:playbook-actions-git/github-pr-state-set.merge.items
// @req FR:playbook-actions-git/github-pr-state-set.merge.items.new
function upsert(current: StateItem[], items: StateItem[]): StateItem[] {
  const out = [...current];
  for (const item of items) {
    const at = out.findIndex((x) => x.id === item.id);
    if (at >= 0) {
      out[at] = structuredClone(item);
    } else {
      out.push(structuredClone(item));
    }
  }
  return out;
}

/** JSON with sorted keys, so equal content compares equal */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/** True when two states hold the same content, ignoring the writer fields */
// @req FR:playbook-actions-git/github-pr-state-set.idempotent
export function sameState(a: PrState, b: PrState): boolean {
  const strip = (s: PrState) => Object.fromEntries(Object.entries(s).filter(([k]) => !WRITER_FIELDS.has(k)));
  return stable(strip(a)) === stable(strip(b));
}

/** Secret shapes, matched in order */
// @req FR:playbook-actions-git/github-pr-state-set.redact.shapes
const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{22,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
];

/** `name: value` or `name=value`, where the name ends in a secret word */
const ASSIGNMENT_PATTERN = /\b([A-Za-z0-9_-]*(?:password|passwd|secret|token|key))(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi;

function redactString(text: string): { text: string; count: number } {
  let count = 0;
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, () => {
      count++;
      return REDACTED;
    });
  }
  out = out.replace(ASSIGNMENT_PATTERN, (match, name: string, sep: string, value: string) => {
    if (value.includes(REDACTED)) {
      return match;
    }
    count++;
    return `${name}${sep}${REDACTED}`;
  });
  return { text: out, count };
}

/** Replace secrets in every string of a value. Returns the new value and how many it replaced. */
// @req FR:playbook-actions-git/github-pr-state-set.redact
// @req FR:playbook-actions-git/github-pr-state-set.redact.count
export function redact<T>(value: T): { value: T; count: number } {
  let count = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const r = redactString(v);
      count += r.count;
      return r.text;
    }
    if (Array.isArray(v)) {
      return v.map(walk);
    }
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return { value: walk(value) as T, count };
}

/**
 * Shorten a state until its body fits the size budget. Open work, the session, and the marker always stay.
 */
// @req FR:playbook-actions-git/github-pr-state-set.size
// @req FR:playbook-actions-git/github-pr-state-set.size.order
// @req FR:playbook-actions-git/github-pr-state-set.size.keep
// @req FR:playbook-actions-git/github-pr-state-set.size.mark
// @req FR:playbook-actions-git/github-pr-state-set.size.fail
export function fitBody(state: PrState): { state: PrState; body: string } {
  const s = structuredClone(state);
  delete s.truncated;
  let body = renderBody(s);
  if (body.length <= BODY_LIMIT) {
    return { state: s, body };
  }
  let cut = 0;
  const fits = () => {
    s.truncated = cut;
    body = renderBody(s);
    return body.length <= BODY_LIMIT;
  };
  if (s.report?.detail !== undefined) {
    delete s.report.detail;
    cut++;
    if (fits()) {
      return { state: s, body };
    }
  }
  const drops: [ListSection, (i: StateItem) => boolean][] = [
    ['threads', (i) => i.status === 'resolved'],
    ['blockers', (i) => i.status === 'resolved'],
    ['followUps', (i) => i.status === 'done'],
    ['decisions', () => true],
  ];
  for (const [key, droppable] of drops) {
    let at = s[key].findIndex(droppable);
    while (at >= 0) {
      s[key].splice(at, 1);
      cut++;
      if (fits()) {
        return { state: s, body };
      }
      at = s[key].findIndex(droppable);
    }
  }
  throw new CatalystError(
    `PR state is too large: ${body.length} characters after cutting, limit ${BODY_LIMIT}`,
    'PRStateTooLarge',
    'Resolve or shorten open threads and follow-ups, then write again',
  );
}

/** Body for a newer duplicate state comment: a link to the state comment that wins */
// @req FR:playbook-actions-git/github-pr-state-set.create.race.pointer
export function pointerBody(url: string): string {
  return `⚛️ [Catalyst] PR state moved to ${url}`;
}
