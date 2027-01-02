import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { QueuePage } from '../src';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { NOW, rig, ready } from './rig';

const golden: QueueList = JSON.parse(readFileSync(join(__dirname, '..', '..', 'queue', 'tests', 'fixtures', 'boards', 'mixed.queue.json'), 'utf8'));

// @req FR:reactor/board-page/look.group.shared
describe('every board group is the shared component', () => {
  it('draws each group and sub-group of the full board as one section with a collapsible header', async () => {
    const user = userEvent.setup();
    const r = rig(golden.rows, { open: Object.fromEntries(['pending', 'decision', 'grp-review', 'grp-live', 'grp-waiting', 'grp-paused', 'grp-needs-autopilot'].map((k) => [k, true])) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const root = document.querySelector('.rx-groups')!;
    const heads = [...root.querySelectorAll('h2, h3')];
    expect(heads.length).toBeGreaterThan(5);
    for (const h of heads) {
      expect(h.className, h.textContent ?? '').toContain('rx-gt');
      expect(h.closest('section.rx-grp-sec[data-group-id]'), h.textContent ?? '').not.toBeNull();
      const b = h.querySelector('button.rx-gh');
      expect(b, h.textContent ?? '').not.toBeNull();
      expect(b).toHaveAttribute('aria-expanded');
      expect(b).toHaveAttribute('aria-controls');
    }
    expect(root.querySelectorAll('section[data-group-id]').length).toBe(heads.length);
    // Each one collapses.
    const first = heads[0]!.querySelector('button.rx-gh') as HTMLButtonElement;
    const was = first.getAttribute('aria-expanded');
    await user.click(first);
    await waitFor(() => expect(first.getAttribute('aria-expanded')).not.toBe(was));
    expect(screen.getAllByRole('heading').length).toBeGreaterThan(0);
  });
});

// @req FR:reactor/board-page/open.groups.sub.rule
describe('the count of a group is the rows it shows', () => {
  const repos = [...new Set(golden.rows.map((r) => r.repo))];
  it.each([['no filter', []], ['one repo', repos.slice(0, 1)], ['two repos', repos.slice(0, 2)]] as const)('matches for every group of the full board, with %s', async (_n, sel) => {
    const r = rig(golden.rows, { repos: [...sel], open: Object.fromEntries(['pending', 'decision', 'grp-review', 'grp-live', 'grp-waiting', 'grp-paused', 'grp-needs-autopilot'].map((k) => [k, true])) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const groups = [...document.querySelectorAll('.rx-groups section[data-group-id]')].filter((g) => !g.querySelector('section[data-group-id]') && g.querySelector('.rx-rows'));
    expect(groups.length).toBeGreaterThan(3);
    for (const g of groups) {
      const count = Number(g.querySelector('.rx-gc')!.textContent!.replace(/\D/g, ''));
      if (g.getAttribute('data-group-id')?.startsWith('pending')) continue;
      expect(g.querySelectorAll('.rx-rows > li').length, g.getAttribute('data-group-id') ?? '').toBe(count);
    }
  });
});

describe('no group header is built by hand', () => {
  it('keeps the markup of a group header in GroupSection alone', () => {
    const dir = join(__dirname, '..', 'src');
    const bad: string[] = [];
    for (const f of readdirSync(dir).filter((x) => /\.tsx$/.test(x) && x !== 'rows.tsx')) {
      const src = readFileSync(join(dir, f), 'utf8');
      if (/className=["'`][^"'`]*\b(rx-gt|rx-gh|rx-grp-sec|rx-fuh)\b/.test(src) || /data-group-id=/.test(src)) bad.push(f);
    }
    expect(bad).toEqual([]);
  });
});

// @req FR:reactor/board-page/open.rows.extras.milestone
describe('the milestone chip of a row', () => {
  it('cuts a long name with an ellipsis, keeps the full name in the tooltip, and cannot move the line', () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');
    expect(css).toMatch(/\.rx-ms \{[^}]*max-width: 9ch[^}]*min-width: 0|\.rx-ms \{[^}]*min-width: 0[^}]*max-width: 9ch/);
    // The chip text itself ends in an ellipsis; the chip is a plain span, so no inner element carries it.
    expect(css).toMatch(/\.rx-ms \{[^}]*overflow: hidden[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/\.rx-ms \{[^}]*display: inline-block/);
    expect(readFileSync(join(__dirname, '..', 'src', 'rows.tsx'), 'utf8')).toMatch(/className="rx-ms" title=\{`\$\{repoName\(row\.repo\)\} · \$\{d\.milestone\.name\}`\}/);
  });
});

describe('labels in rows', () => {
  /** @req FR:reactor/board-page/row.labels */
  it('shows no label pill in a list row, and shows the labels in the details', async () => {
    const { render, screen, within } = await import('@testing-library/react');
    const userEvent = (await import('@testing-library/user-event')).default;
    const { mk, rig, show } = await import('./rig');
    const r = rig([mk(1, 'review', { labels: [{ name: 'bug', color: 'd73a4a' }, { name: 'docs' }], context: 'Why' })]);
    void render;
    await show(r);
    const row = document.querySelector('li.rx-row') as HTMLElement;
    expect(within(row).queryAllByTestId('label')).toHaveLength(0);
    await userEvent.setup().click(within(row).getByRole('button', { name: /details/i }));
    expect(within(row).getAllByTestId('label').map((x) => x.textContent)).toEqual(['bug', 'docs']);
    void screen;
  });
});
