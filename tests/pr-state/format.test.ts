/**
 * PR state format library: parse, render, merge, redact, and fit
 */
import {
  BODY_LIMIT,
  FORMAT_VERSION,
  applyPatch,
  emptyState,
  fitBody,
  isStateBody,
  parseBody,
  pointerBody,
  redact,
  renderBody,
  sameState,
} from '@/pr-state/format';
import type { PrState } from '@/pr-state/format';

import * as fs from 'fs';
import * as path from 'path';

const DOC = fs.readFileSync(path.join(__dirname, '../../.xe/features/pr-state/format.md'), 'utf8');
const state = (over: Partial<PrState> = {}): PrState => ({ ...emptyState(), ...over });

describe('format', () => {
  // @req FR:pr-state/format.@doc
  it('documents the marker, the data block, the trust rule, and the size limit', () => {
    expect(DOC).toContain('<!-- catalyst:pr-state v=');
    expect(DOC).toContain('<!-- catalyst:pr-state:data');
    expect(DOC).toMatch(/OWNER.*MEMBER.*COLLABORATOR/);
    expect(DOC).toContain('60,000');
  });

  // @req FR:pr-state/format.@markdown
  // @req FR:pr-state/format.schema
  it('starts the body with the versioned marker', () => {
    const body = renderBody(state());
    expect(body.startsWith(`<!-- catalyst:pr-state v=${FORMAT_VERSION} -->`)).toBe(true);
    expect(isStateBody(body)).toBe(true);
    expect(isStateBody('hello <!-- catalyst:pr-state v=1 -->')).toBe(false);
  });

  // @req FR:pr-state/format.view
  // @req FR:pr-state/format.view.prefix
  // @req FR:pr-state/format.view.order
  it('renders a readable view in section order', () => {
    const body = renderBody(state({
      decisions: [{ id: 'd1', text: 'Use JSON' }],
      threads: [{ id: 't1', text: 'Naming?', status: 'open', url: 'https://x/1' }],
      followUps: [{ id: 'f1', text: 'Docs', status: 'done' }],
      report: { summary: 'All green', at: '2026-12-17T00:00:00Z' },
      session: { id: 's-1', kind: 'cloud', at: '2026-12-17T00:00:00Z' },
    }));
    const view = body.split('\n').slice(1).join('\n');
    expect(view.startsWith('⚛️ [Catalyst] PR state')).toBe(true);
    const order = ['### Decisions', '### Open threads', '### Last report', '### Follow-ups', '### Session'].map((h) => body.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(body).toContain('Use JSON');
    expect(body).toContain('[Naming?](https://x/1)');
  });

  // @req FR:pr-state/format.data
  // @req FR:pr-state/format.data.truth
  // @req FR:playbook-actions-git/$pr-state
  // @req FR:playbook-actions-git/$state-item
  // @req FR:playbook-actions-git/$report
  // @req FR:playbook-actions-git/$session
  it('round-trips the state through the hidden data block and ignores the view', () => {
    const s = state({
      rev: 3,
      decisions: [{ id: 'd1', text: 'Keep it' }],
      report: { summary: 'ok', detail: 'more', at: '2026-12-17T00:00:00Z' },
      session: { id: 's-1', kind: 'cloud', url: 'https://example.com/s-1', at: '2026-12-17T00:00:00Z' },
    });
    const body = renderBody(s).replace('Keep it\n', 'Edited by a human\n');
    const parsed = parseBody(body);
    expect(parsed?.state.decisions).toEqual([{ id: 'd1', text: 'Keep it' }]);
    expect(parsed?.state.rev).toBe(3);
    expect(parsed?.state).toEqual(s);
    expect(body.trimEnd().endsWith('-->')).toBe(true);
  });

  // @req FR:pr-state/format.data.escape
  it('escapes angle brackets so data cannot end the hidden block', () => {
    const s = state({ decisions: [{ id: 'd1', text: 'a --> b <!-- c' }] });
    const body = renderBody(s);
    const data = body.slice(body.indexOf('<!-- catalyst:pr-state:data'));
    expect(data.slice(0, -3)).not.toMatch(/-->/);
    expect(data).toContain('\\u003e');
    expect(parseBody(body)?.state.decisions[0].text).toBe('a --> b <!-- c');
  });

  // @req FR:pr-state/format.version
  it('rejects a newer format version', () => {
    const body = renderBody(state()).replace(/v=1/g, 'v=2').replace('"v":1', '"v":2');
    expect(() => parseBody(body)).toThrow(/version 2/);
  });

  it('returns null for a body without the marker or data block', () => {
    expect(parseBody('just a comment')).toBeNull();
    expect(parseBody('<!-- catalyst:pr-state v=1 -->\nno data')).toBeNull();
  });

  // @req FR:pr-state/format.unknown
  // @req FR:pr-state/format.unknown.read
  it('keeps unknown fields and sections through a merge', () => {
    const s = { ...state(), custom: { a: 1 }, extra: 'x' } as PrState;
    const parsed = parseBody(renderBody(s))!.state;
    const merged = applyPatch(parsed, { decisions: [{ id: 'd', text: 't' }] });
    expect((merged as Record<string, unknown>).custom).toEqual({ a: 1 });
    expect((merged as Record<string, unknown>).extra).toBe('x');
  });
});

describe('applyPatch', () => {
  // @req FR:pr-state/process.rollout
  // @req FR:pr-state/process.rollout.nocopy
  it('shows the rollout link and keeps it through a patch', () => {
    const next = applyPatch(state(), { rollout: '.xe/rollouts/rollout-x.md' });
    expect(next.rollout).toBe('.xe/rollouts/rollout-x.md');
    expect(renderBody(next)).toContain('rollout `.xe/rollouts/rollout-x.md`');
  });

  // @req FR:playbook-actions-git/github-pr-state-set.merge
  // @req FR:playbook-actions-git/github-pr-state-set.merge.items
  // @req FR:playbook-actions-git/github-pr-state-set.merge.items.new
  it('replaces items by id and appends new ones', () => {
    const s = state({ threads: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] });
    const merged = applyPatch(s, { threads: [{ id: 'a', text: 'A2', status: 'resolved' }, { id: 'c', text: 'C' }] });
    expect(merged.threads).toEqual([
      { id: 'a', text: 'A2', status: 'resolved' },
      { id: 'b', text: 'B' },
      { id: 'c', text: 'C' },
    ]);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.merge.single
  // @req FR:playbook-actions-git/$state-patch
  // @req FR:playbook-actions-git/github-pr-state-set.merge.keep
  it('replaces report and session whole and keeps unnamed sections', () => {
    const s = state({
      decisions: [{ id: 'd', text: 'D' }],
      report: { summary: 'old', detail: 'x', at: '1' },
    });
    const merged = applyPatch(s, { report: { summary: 'new', at: '2' }, session: { id: 's', kind: 'local', at: '2' } });
    expect(merged.report).toEqual({ summary: 'new', at: '2' });
    expect(merged.session).toEqual({ id: 's', kind: 'local', at: '2' });
    expect(merged.decisions).toEqual([{ id: 'd', text: 'D' }]);
  });

  it('does not mutate its input', () => {
    const s = state({ decisions: [{ id: 'd', text: 'D' }] });
    applyPatch(s, { decisions: [{ id: 'd', text: 'E' }] });
    expect(s.decisions[0].text).toBe('D');
  });

  it('rejects an item without an id', () => {
    expect(() => applyPatch(state(), { decisions: [{ id: '', text: 'x' }] })).toThrow(/id/);
    expect(() => applyPatch(state(), { decisions: 'x' as never })).toThrow(/list/);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.idempotent
  it('yields the same state when a patch is applied twice', () => {
    const patch = { followUps: [{ id: 'f', text: 'F' }] };
    const once = applyPatch(state(), patch);
    expect(sameState(once, applyPatch(once, patch))).toBe(true);
    expect(sameState(once, applyPatch(once, { followUps: [{ id: 'f', text: 'G' }] }))).toBe(false);
  });

  it('ignores rev, updated, and truncated when it compares states', () => {
    expect(sameState(state({ rev: 1, updated: 'a', truncated: 2 }), state({ rev: 5, updated: 'b' }))).toBe(true);
  });
});

describe('redact', () => {
  // @req FR:playbook-actions-git/github-pr-state-set.redact.shapes
  it('lists each secret shape in the format doc', () => {
    for (const shape of ['ghp_', 'github_pat_', 'AKIA', 'Bearer', 'JWT', 'PRIVATE KEY', 'password']) {
      expect(DOC).toContain(shape);
    }
  });

  // @req FR:playbook-actions-git/github-pr-state-set.redact
  // @req FR:playbook-actions-git/github-pr-state-set.redact.shapes
  // @req FR:playbook-actions-git/github-pr-state-set.redact.count
  it.each([
    ['GitHub token', `ghp_${'a'.repeat(36)}`],
    ['GitHub fine-grained token', `github_pat_${'A1'.repeat(30)}`],
    ['AWS access key', 'AKIAABCDEFGHIJKLMNOP'],
    ['bearer token', 'Authorization: Bearer abc.def-ghi_jkl'],
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl'],
    ['private key', '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----'],
    ['password assignment', 'password=hunter2'],
    ['api key assignment', 'api_key: "s3cr3t-value"'],
  ])('redacts a %s', (_name, secret) => {
    const { value, count } = redact({ decisions: [{ id: 'd', text: `see ${secret} here` }] });
    const text = (value as { decisions: { text: string }[] }).decisions[0].text;
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(secret);
    expect(count).toBe(1);
  });

  it('leaves ordinary text and ids alone', () => {
    const input = { decisions: [{ id: 'token-budget', text: 'The key decision: keep secrets out' }] };
    const { value, count } = redact(input);
    expect(value).toEqual(input);
    expect(count).toBe(0);
  });
});

describe('fitBody', () => {
  const big = (n: number) => 'x'.repeat(n);

  // @req FR:playbook-actions-git/github-pr-state-set.size
  // @req NFR:playbook-actions-git/pr-state.size
  it('returns the body unchanged when it fits', () => {
    const s = state({ decisions: [{ id: 'd', text: 'small' }] });
    const fit = fitBody(s);
    expect(fit.body.length).toBeLessThanOrEqual(BODY_LIMIT);
    expect(fit.state.truncated).toBeUndefined();
  });

  // @req FR:playbook-actions-git/github-pr-state-set.size.order
  // @req FR:playbook-actions-git/github-pr-state-set.size.mark
  it('cuts report detail before resolved threads', () => {
    const s = state({
      report: { summary: 'sum', detail: big(40000), at: '1' },
      threads: [{ id: 'r', text: big(5000), status: 'resolved' }],
    });
    const fit = fitBody(s);
    expect(fit.body.length).toBeLessThanOrEqual(BODY_LIMIT);
    expect(fit.state.report?.summary).toBe('sum');
    expect(fit.state.report?.detail).toBeUndefined();
    expect(fit.state.threads).toHaveLength(1);
    expect(fit.state.truncated).toBe(1);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.size.order
  // @req FR:playbook-actions-git/github-pr-state-set.size.keep
  it('drops resolved threads, then done follow-ups, then oldest decisions, keeping open work', () => {
    const s = state({
      threads: [{ id: 'open', text: big(3000) }, { id: 'res', text: big(6000), status: 'resolved' }],
      followUps: [{ id: 'todo', text: big(3000) }, { id: 'done', text: big(6000), status: 'done' }],
      decisions: [{ id: 'old', text: big(25000) }, { id: 'new', text: big(3000) }],
      session: { id: 's', kind: 'local', at: '1' },
    });
    const fit = fitBody(s);
    expect(fit.body.length).toBeLessThanOrEqual(BODY_LIMIT);
    expect(fit.state.threads.map((t) => t.id)).toEqual(['open']);
    expect(fit.state.followUps.map((t) => t.id)).toEqual(['todo']);
    expect(fit.state.decisions.map((t) => t.id)).toEqual(['new']);
    expect(fit.state.truncated).toBe(3);
    expect(fit.state.session?.id).toBe('s');
    expect(fit.body.startsWith('<!-- catalyst:pr-state v=1 -->')).toBe(true);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.size.fail
  it('throws when open work alone is too large', () => {
    const s = state({ threads: [{ id: 'open', text: big(70000) }] });
    expect(() => fitBody(s)).toThrow(/too large/);
  });
});

describe('pointerBody', () => {
  // @req FR:playbook-actions-git/github-pr-state-set.create.race.pointer
  it('links to the older comment and is not a state body', () => {
    const body = pointerBody('https://github.com/o/r/pull/1#issuecomment-9');
    expect(body).toContain('https://github.com/o/r/pull/1#issuecomment-9');
    expect(isStateBody(body)).toBe(false);
  });
});
