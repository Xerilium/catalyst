import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GROUP_ORDER, GROUP_TREE, QUEUED_SUBS, isNeedsMe, type GroupId, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { QueuePage } from '../src';
import { LATEST, NONE, counted, countOf, decisionKind, groupOfRow, groupRows, idOfRow, layers, listRows, pinnedCount, DECISION_SUBS, subgroups, type Sel } from '../src/board';
import { needsCount } from '../src/rail';
import { mk, NOW, ready, rig } from './rig';

/** A small seeded generator, so a failure names its seed. */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const REPOS = ['acme/app', 'acme/web', 'acme/api', 'zed/lib'];
const MILESTONES = ['v1', 'v2', undefined];

/** One generated board: rows in every group, some with a queued sub, a decision kind, a milestone, and a repeated PR. */
function board(seed: number): QueueRow[] {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const n = 1 + Math.floor(r() * 40);
  const rows: QueueRow[] = [];
  for (let i = 1; i <= n; i++) {
    const group = pick(GROUP_ORDER);
    const ms = pick(MILESTONES);
    const row = mk(i, group, {
      ...(ms ? { milestone: { name: ms } } : {}),
      ...(r() < 0.2 ? { latest: true } : {}),
      ...(group === 'pending' ? { queued: { sub: pick(QUEUED_SUBS) } } : {}),
      ...(group === 'decision' ? { question: r() < 0.5 ? { header: 'Q', questions: [] } : undefined, ...(r() < 0.5 ? {} : {}) } : {}),
    } as never, { repo: pick(REPOS), collection: pick(['Core', 'Other']) });
    rows.push(row);
    // A PR that arrives twice, as when it is both queued and running, in two groups.
    if (r() < 0.12) rows.push({ ...row, group: pick(GROUP_ORDER) });
  }
  return rows;
}
const sels = (r: () => number): Sel[] => {
  const pickSome = <T,>(a: readonly T[]): T[] => a.filter(() => r() < 0.4);
  return [
    { repos: [], milestones: [], search: '' },
    { repos: pickSome(REPOS), milestones: [], search: '' },
    { repos: [], milestones: pickSome([...MILESTONES.filter(Boolean) as string[], LATEST, NONE]), search: '' },
    { repos: pickSome(REPOS), milestones: pickSome(['v1', LATEST, NONE]), search: r() < 0.3 ? 'Subject 1' : '' },
  ];
};

/**
 * A count is the PRs in its list, from one function: for every board and selection a parent is the sum of its leaves, no PR is in two leaves, and the rail agrees with the list.
 * @req FR:reactor/board-page/filter.counts.one-source
 */
describe('the counts of the board tree', () => {
  it('holds on 500 seeded boards and every selection: node = rows it shows = sum of its children, and a PR is in one leaf', () => {
    const bad: string[] = [];
    for (let seed = 1; seed <= 500; seed++) {
      const rows = board(seed);
      const r = rng(seed * 7919);
      for (const [si, sel] of sels(r).entries()) for (const needs of [false, true]) {
        const at = `seed ${seed} sel ${si} needs ${needs}`;
        const shown = listRows(rows, sel);
        const groups = groupRows(shown, needs);
        // A PR is in exactly one leaf.
        const ids = groups.flatMap((g) => g.rows.map(idOfRow));
        if (new Set(ids).size !== ids.length) bad.push(`${at}: a PR sits in two leaves`);
        // A leaf counts the rows it shows.
        for (const g of groups) if (countOf(g.rows) !== g.rows.length) bad.push(`${at}: leaf ${g.id} counts ${countOf(g.rows)} but shows ${g.rows.length}`);
        // A parent is the sum of its leaves.
        for (const l of layers(groups)) if ('parent' in l && l.parent) {
          const sum = l.groups.reduce((s, k) => s + countOf(k.rows), 0);
          if (l.count !== sum) bad.push(`${at}: parent ${l.id} counts ${l.count}, its leaves sum to ${sum}`);
          if (!GROUP_TREE[l.id].length) bad.push(`${at}: parent ${l.id} has no leaves`);
        }
        // The sub-groups of a group sum to the group.
        const pending = groups.find((g) => g.id === 'pending');
        if (pending) { const s = QUEUED_SUBS.reduce((n, k) => n + countOf(pending.rows.filter((x) => (x.detail?.queued?.sub ?? 'update') === k)), 0); if (s !== countOf(pending.rows)) bad.push(`${at}: Queued for AI ${countOf(pending.rows)} but its subs sum to ${s}`); }
        const decision = groups.find((g) => g.id === 'decision');
        const subs = decision ? subgroups(decision.rows, DECISION_SUBS, decisionKind) : undefined;
        if (decision && subs && subs.reduce((n, k) => n + countOf(k.rows), 0) !== countOf(decision.rows)) bad.push(`${at}: Needs decision does not equal its subs`);
        // The rail and the list agree: the Needs me tile is the Needs me leaves, and the count is every leaf but Pinned and Snoozed.
        if (!needs && !sel.search) {
          const leaves = groupRows(listRows(rows, sel), false);
          const want = leaves.filter((g) => g.id !== 'snoozed' && g.id !== 'pinned').reduce((n, g) => n + countOf(g.rows), 0);
          if (countOf(counted(rows, sel)) !== want) bad.push(`${at}: the rail counts ${countOf(counted(rows, sel))}, the list shows ${want}`);
          const nm = leaves.filter((g) => isNeedsMe(g.id)).reduce((n, g) => n + countOf(g.rows), 0);
          if (needsCount(rows, sel) !== nm) bad.push(`${at}: Needs me tile ${needsCount(rows, sel)}, list ${nm}`);
        }
        // Pinned: alone it shows only the pinned PRs; with Needs me they add to the Needs me list. Every count matches its list.
        const pin = { ...sel, pinned: true, needs };
        const list = groupRows(listRows(rows, pin), needs);
        const total = list.reduce((n, g) => n + countOf(g.rows), 0);
        if (!needs && list.some((g) => g.id !== 'pinned')) bad.push(`${at}: Pinned alone shows a row that is not pinned`);
        if (pinnedCount(rows, pin) !== total) bad.push(`${at}: Pinned tile ${pinnedCount(rows, pin)}, list ${total}`);
        const unpinned = (gs: typeof list) => gs.filter((g) => g.id !== 'snoozed' && g.id !== 'pinned').reduce((n, g) => n + countOf(g.rows), 0);
        const header = needs ? unpinned(list) : total;
        if (countOf(counted(rows, pin)) !== header) bad.push(`${at}: with Pinned the header counts ${countOf(counted(rows, pin))}, the list shows ${header}`);
        const nmPin = unpinned(groupRows(listRows(rows, { ...pin, needs: true }), true));
        if (needsCount(rows, pin) !== nmPin) bad.push(`${at}: with Pinned the Needs me tile counts ${needsCount(rows, pin)}, its list ${nmPin}`);
        for (const g of groups) if (groupOfRow(g.rows[0]!) !== g.id) bad.push(`${at}: a row sits in the wrong leaf`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });
});

describe('the headers of the rendered page', () => {
  it('show, on 12 seeded boards, the number of rows each group renders, and a parent shows the sum of its groups', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const rows = board(seed * 31).filter((r) => !['pinned', 'snoozed'].includes(r.group ?? ''));
      const open: Record<string, boolean> = {};
      for (const id of [...GROUP_ORDER, ...Object.keys(GROUP_TREE)]) open[id] = true;
      for (const q of QUEUED_SUBS) open[`pending:${q}`] = true;
      const r = rig(rows, { open } as never);
      const { container } = render(<QueuePage host={r.h} now={() => NOW} />);
      await ready();
      const bad: string[] = [];
      for (const sec of container.querySelectorAll<HTMLElement>('section.rx-grp-sec')) {
        const head = Number(sec.querySelector(':scope > h2 .rx-gc, :scope > h3 .rx-gc')?.textContent);
        const own = sec.querySelectorAll(':scope > ul.rx-rows > li').length;
        const kids = [...sec.querySelectorAll<HTMLElement>(':scope > .rx-subs > section.rx-grp-sec')].reduce((s, k) => s + Number(k.querySelector(':scope > h2 .rx-gc, :scope > h3 .rx-gc')?.textContent), 0);
        const shown = sec.matches('[data-parent]') ? kids : own;
        if (head !== shown) bad.push(`seed ${seed} ${sec.dataset.groupId}: header ${head}, shows ${shown}`);
      }
      cleanup();
      expect(bad).toEqual([]);
    }
  }, 120000);
});

/** A surface never counts by the length of a list it filtered itself: it reads `countOf`. */
describe('every surface counts through the shared helper', () => {
  it('bans `.filter(...).length` and `rows.length` as a count in the nav, header, and rail components', () => {
    const SRC = join(__dirname, '..', 'src');
    const files = ['rail.tsx', 'QueuePage.tsx', 'topbar.tsx'];
    const bad: string[] = [];
    for (const f of files) readFileSync(join(SRC, f), 'utf8').split('\n').forEach((line, i) => {
      if (/\/\//.test(line.split('count')[0] ?? '') && !/count=|count:|needs:/.test(line)) return;
      if (/(count=\{|count: |needs: |Count = )[^}]*\.length\b/.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
    });
    expect(bad).toEqual([]);
    expect(readdirSync(SRC).length).toBeGreaterThan(0);
  });
});
