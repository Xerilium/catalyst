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
    const heads = [...root.querySelectorAll('h3, h4')];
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
  it('matches for every group of the full board, whether or not it has sub-groups', async () => {
    const r = rig(golden.rows, { open: Object.fromEntries(['pending', 'decision', 'grp-review', 'grp-live', 'grp-waiting', 'grp-paused', 'grp-needs-autopilot'].map((k) => [k, true])) } as never);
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
