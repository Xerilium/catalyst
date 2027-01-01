import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { QueueFacts } from '@xerilium/catalyst-queue/schema';
import type { MilestoneFacts } from '@xerilium/catalyst-queue/suggestions';
import { createSuggestionRoutes, createSuggestions } from '../src/host/suggestions';

const HOUR = 3_600_000;
const pending = (comments = 1) => [{ repo: 'acme/app', number: 1, pendingReview: { url: 'https://github.com/acme/app/pull/1#pullrequestreview-9', body: '', comments: Array(comments).fill({ path: 'a', body: 'secret' }) } }] as unknown as QueueFacts[];
const undated: MilestoneFacts = { number: 3, title: 'Later', openPrs: 1 };
const late: MilestoneFacts = { number: 2, title: 'v1', dueOn: '2026-01-01T07:00:00Z', openPrs: 1 };

const setup = (over: Partial<Parameters<typeof createSuggestions>[0]> = {}) => {
  const file = join(mkdtempSync(join(tmpdir(), 'reactor-sugg-')), 'suggestions.json');
  let time = Date.parse('2026-12-30T12:00:00Z');
  let facts = pending();
  let milestones = new Map([['acme/app', [late, undated]]]);
  const read = vi.fn(async () => milestones);
  const make = () => createSuggestions({ file, now: () => time, repos: () => ['acme/app'], facts: () => facts, milestones: read, ...over });
  return { file, read, make, s: make(), tick: (ms: number) => { time += ms; }, setFacts: (f: QueueFacts[]) => { facts = f; }, setMilestones: (m: Map<string, MilestoneFacts[]>) => { milestones = m; } };
};
const ids = async (s: ReturnType<typeof createSuggestions>) => (await s.list()).map((x) => x.id);

describe('the suggestions of the host', () => {
  // @req FR:reactor/followups/facts.rules
  it('lists the milestones, and no task for a pending review', async () => {
    expect(await ids(setup().s)).toEqual(['milestone-overdue:acme/app:2', 'milestone-undated:acme/app:3']);
  });

  // @req FR:reactor/followups/facts.milestone.read
  it('reads the milestones once an hour', async () => {
    const t = setup();
    await t.s.list();
    await t.s.list();
    expect(t.read).toHaveBeenCalledTimes(1);
    t.tick(HOUR + 1);
    await t.s.list();
    expect(t.read).toHaveBeenCalledTimes(2);
  });

  // @req FR:reactor/followups/facts.milestone.read
  it('keeps the last read when GitHub fails', async () => {
    const t = setup();
    await t.s.list();
    t.read.mockRejectedValue(new Error('offline'));
    t.tick(HOUR + 1);
    await t.s.list();
    expect(await ids(t.s)).toHaveLength(2);
    expect(await ids(setup({ milestones: async () => { throw new Error('offline'); } }).s)).toEqual([]);
  });

  // @req FR:reactor/followups/facts.dismiss
  it('keeps a dismissal over a restart, until the facts change', async () => {
    const t = setup();
    await t.s.list();
    expect(t.s.dismiss('milestone-undated:acme/app:3')).toBe(true);
    expect(t.s.dismiss('milestone-overdue:acme/app:2')).toBe(true);
    expect(t.s.dismiss('nothing')).toBe(false);
    const again = t.make();
    expect(await ids(again)).toEqual([]);
    t.setMilestones(new Map([['acme/app', [{ ...late, dueOn: '2026-02-01T07:00:00Z' }, { ...undated, title: 'Next' }]]]));
    t.tick(HOUR + 1);
    await again.list();
    expect(await ids(again)).toEqual(['milestone-overdue:acme/app:2', 'milestone-undated:acme/app:3']);
  });

  // @req FR:reactor/followups/facts.review.none
  it('saves no text of a review', async () => {
    const t = setup();
    await t.s.list();
    t.s.dismiss('milestone-overdue:acme/app:2');
    expect(readFileSync(t.file, 'utf8')).not.toContain('secret');
  });

  // @req FR:reactor/followups/facts.show
  // @req FR:reactor/followups/facts.dismiss
  it('answers over HTTP, and takes a dismissal by POST only', async () => {
    const routes = createSuggestionRoutes(setup().s);
    const server = createServer((req, res) => { void routes.handle(req, res, new URL(req.url!, 'http://x').pathname).then((done) => { if (!done) { res.statusCode = 418; res.end(); } }); });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/driver/suggestions`;
    try {
      expect(((await (await fetch(base)).json()) as { items: unknown[] }).items).toHaveLength(2);
      expect((await fetch(`${base}/dismiss`)).status).toBe(405);
      expect((await fetch(`${base}/dismiss`, { method: 'POST', body: JSON.stringify({ id: 'none' }) })).status).toBe(404);
      expect((await fetch(`${base}/dismiss`, { method: 'POST', body: JSON.stringify({ id: 'milestone-undated:acme/app:3' }) })).status).toBe(200);
      expect(((await (await fetch(base)).json()) as { items: unknown[] }).items).toHaveLength(1);
    } finally { server.close(); }
  });
});
