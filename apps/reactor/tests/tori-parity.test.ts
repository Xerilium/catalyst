import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ACTION_KINDS, type ActionKind, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { fitsAuthor, validActionsOf } from '@xerilium/catalyst-queue/valid';
import { ACT_TOOLS } from '../src/host/chat/sdk';
import { createToriActs, PROPOSALS, type ToriHostDeps } from '../src/host/driver/tori-propose';

/** How Tori reaches each action of the page: a tool she runs, or a proposal the owner confirms. No action of the page is without one. */
type Path = { tool: string } | { propose: string };
const PATH: Record<ActionKind, Path> = {
  sweep: { tool: 'request_sweep' },
  review: { tool: 'request_review' },
  assist: { tool: 'assign_to_ai' },
  refresh: { tool: 'refresh' },
  pin: { tool: 'pin_or_snooze' },
  snooze: { tool: 'pin_or_snooze' },
  done: { tool: 'pin_or_snooze' },
  'run-now': { tool: 'start_anyway' },
  approve: { propose: 'approve' },
  'approve-merge': { propose: 'approve-merge' },
  'request-changes': { propose: 'request-changes' },
  autopilot: { propose: 'autopilot' },
  loop: { propose: 'loop' },
  'loop-autopilot': { propose: 'loop-autopilot' },
  ready: { propose: 'ready' },
  live: { propose: 'live' },
  blocker: { propose: 'blocker' },
  priority: { propose: 'priority' },
  stretch: { propose: 'stretch' },
  'assign-me': { propose: 'assign-me' },
  'hand-off': { propose: 'hand-off' },
  'assign-back': { propose: 'assign-back' },
  're-request-review': { propose: 're-request-review' },
};

const row = (mine: boolean): QueueRow => ({ url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 't', action: 'approve', reason: '', detail: { mine } } as unknown as QueueRow);

const deps = (mine: boolean | undefined) => {
  const acts: { key: string; body: { kind: string } }[] = [];
  const raised: unknown[] = [];
  const d: ToriHostDeps = {
    act: async (key, body) => { acts.push({ key, body: body as { kind: string } }); },
    setComment: () => undefined, refreshPr: async () => undefined, rebuild: async () => undefined, answer: async () => ({ status: 200 }), resolveThreads: async () => undefined,
    startAnyway: () => undefined, comment: async () => undefined, close: async () => undefined, setting: () => undefined,
    decisions: { open: () => undefined, raise: (x) => { raised.push(x); } }, label: (k) => k, id: () => 'x',
    ...(mine === undefined ? {} : { mine: async () => mine }),
  };
  return { d, acts, raised };
};

describe('Tori parity with the actions of the page', () => {
  // @req FR:reactor/chat/tori.parity
  it('gives every action of the page a path for Tori', () => {
    expect(Object.keys(PATH).sort()).toEqual([...ACTION_KINDS].sort());
    const toolNames = ACT_TOOLS.map((t) => t.name);
    for (const [kind, p] of Object.entries(PATH)) {
      if ('tool' in p) expect(toolNames, kind).toContain(p.tool);
      else expect(PROPOSALS as readonly string[], kind).toContain(p.propose);
    }
    // The valid actions of any row are all covered.
    for (const mine of [true, false]) for (const k of validActionsOf(row(mine))) expect(PATH[k], k).toBeDefined();
  });

  // @req FR:reactor/chat/tori.parity
  it('runs every tool of Tori in the chat, and lists each one in the prompt of the chat', () => {
    const chat = readFileSync(join(__dirname, '..', 'src/host/chat/chat.ts'), 'utf8');
    const ctx = readFileSync(join(__dirname, '..', 'src/host/chat/context.ts'), 'utf8');
    for (const t of ACT_TOOLS) { expect(chat, t.name).toContain(`case '${t.name}'`); expect(ctx, t.name).toContain(t.name); }
  });

  // @req FR:reactor/chat/tori.parity
  // @req FR:reactor/queue/valid.author
  it('lets a proposal through only when the author fits, the same rule as the list of valid actions', async () => {
    for (const mine of [true, false]) {
      for (const kind of ['approve', 'request-changes', 'autopilot', 'loop', 'loop-autopilot'] as const) {
        const { d, raised } = deps(mine);
        const r = await createToriActs(d).propose(kind, 'o/r#1', kind === 'request-changes' ? { text: 'Fix it.' } : undefined);
        expect(r.ok, `${kind} mine=${mine}`).toBe(fitsAuthor(kind, mine));
        expect(raised.length).toBe(r.ok ? 1 : 0);
        // The row offers the action to the owner exactly when it fits.
        const offered = validActionsOf(row(mine)).includes(kind);
        if (kind !== 'autopilot' && kind !== 'loop-autopilot') expect(offered, kind).toBe(fitsAuthor(kind, mine));
        if (!r.ok) expect(r.message).toMatch(/^Blocked: /);
      }
    }
  });

  // @req FR:reactor/chat/tori.parity
  it('runs a confirmed proposal and each quick action through the one host path with the guard, and never a kind the page does not know', async () => {
    const { d, acts } = deps(undefined);
    const t = createToriActs(d);
    await t.sweep('o/r#1'); await t.review('o/r#1'); await t.assign('o/r#1', 'x'); await t.pin('o/r#1'); await t.snooze('o/r#1'); await t.done('o/r#1');
    for (const kind of ['approve', 'request-changes', 'autopilot', 'loop', 'loop-autopilot'] as const) await t.confirm({ kind, key: 'o/r#1', text: 'Text.' } as never);
    for (const kind of ['ready', 'live', 'blocker', 'priority', 'stretch', 'assign-me', 'assign-back', 're-request-review'] as const) await t.confirm({ kind, key: 'o/r#1', text: '' } as never);
    await t.confirm({ kind: 'hand-off', key: 'o/r#1', text: 'someone' } as never);
    expect(acts.map((a) => a.body.kind)).toEqual(['sweep', 'review', 'assist', 'pin', 'snooze', 'done', 'approve', 'request-changes', 'autopilot', 'loop', 'loop-autopilot', 'ready', 'live', 'blocker', 'priority', 'stretch', 'assign-me', 'assign-back', 're-request-review', 'hand-off']);
    expect((acts.at(-1)!.body as unknown as { assignee: string }).assignee).toBe('someone');
    for (const a of acts) expect(ACTION_KINDS as readonly string[]).toContain(a.body.kind);
  });

  // @req FR:reactor/chat/tori.parity
  it('still refuses merge, any other label, push, and a permission change at any text', async () => {
    const { d } = deps(false);
    for (const kind of ['merge', 'label', 'add-label', 'push', 'permission-mode', 'delete', 'force-push']) {
      const r = await createToriActs(d).propose(kind, 'o/r#1');
      expect(r.ok, kind).toBe(false);
    }
    void vi;
  });
});

describe('the proposals of the owner-only actions', () => {
  // @req FR:reactor/chat/tori.parity
  it('raises a card for each, and runs nothing until the owner confirms; a hand-off needs the person', async () => {
    for (const kind of ['ready', 'live', 'blocker', 'priority', 'stretch', 'assign-me', 'assign-back', 're-request-review']) {
      const { d, raised, acts } = deps(true);
      const r = await createToriActs(d).propose(kind, 'o/r#1');
      expect(r.ok, kind).toBe(true);
      expect(raised, kind).toHaveLength(1);
      expect(acts, kind).toEqual([]);
    }
    const none = deps(true);
    expect((await createToriActs(none.d).propose('hand-off', 'o/r#1')).ok).toBe(false);
    const some = deps(true);
    expect((await createToriActs(some.d).propose('hand-off', 'o/r#1', { assignee: 'someone' })).ok).toBe(true);
  });
});
