import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TopBar } from '../src/topbar';
import { BotApprove } from '../src/paneDock';

const bar = () => (
  <TopBar title="All" search="" onSearch={() => undefined} searchLabel="Search" searchPlaceholder="Search"
    refresh={{ onClick: vi.fn(), onAll: vi.fn(), busy: false, tip: 'Refresh' }}
    focus={{ count: 2, onView: vi.fn(), items: [{ id: 'other', label: 'Focus on reviews', line: 'Reviews', onPick: vi.fn() }, { id: 'more', label: 'Focus on fixes', line: 'Fixes', onPick: vi.fn() }] }} />
);
const src = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? src(resolve(dir, e.name)) : e.name.endsWith('.tsx') ? [readFileSync(resolve(dir, e.name), 'utf8')] : []));
const SPLITS = [['More Focus choices', 'focus-start'], ['More ways to refresh', 'refresh']] as const;

// @req FR:reactor/board-page/look.split
describe('every split button', () => {
  it('has a test here', () => {
    const found = src(resolve(__dirname, '../src')).flatMap((s) => s.match(/className="rx-split2/g) ?? []);
    expect(found).toHaveLength(SPLITS.length + 1);
  });
  it('does so for the Approve button of a bot PR', async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<BotApprove onPick={onPick} />);
    await user.click(screen.getByRole('button', { name: 'More ways to approve' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Approve and merge', 'Approve only']);
    await user.click(items[1]!);
    expect(onPick).toHaveBeenCalledWith('approve');
    cleanup();
  });
  it('lists its primary command as the first item of its menu', async () => {
    for (const [more, primary] of SPLITS) {
      const user = userEvent.setup();
      render(bar());
      const button = primary === 'refresh' ? screen.getByRole('button', { name: /^Refresh( list)?$/ }) : screen.getByTestId(primary);
      await user.click(screen.getByRole('button', { name: more }));
      expect((await screen.findAllByRole('menuitem'))[0]!.textContent).toBe(button.textContent);
      cleanup();
    }
  });
});
