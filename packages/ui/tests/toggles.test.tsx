import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrimaryToggle, SecondaryToggle } from '../src/toggles';

afterEach(cleanup);
const items = [['a', 'Alpha'], ['b', 'Beta']] as const;

describe('the shared toggles', () => {
  /** @req FR:reactor/board-page/settings.toggle.primary */
  it('draws the Primary toggle with a filled pressed segment and reports a pick', async () => {
    const pick = vi.fn();
    render(<PrimaryToggle label="Pick" items={items} value="a" onPick={pick} />);
    const group = screen.getByRole('group', { name: 'Pick' });
    expect(group).toHaveClass('rx-segc');
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Beta' }));
    expect(pick).toHaveBeenCalledWith('b');
  });
  /** @req FR:reactor/board-page/settings.toggle.primary */
  it('draws the Primary toggle as tabs when asked', () => {
    render(<PrimaryToggle label="Tabs" role="tablist" items={items} value="b" onPick={vi.fn()} />);
    expect(screen.getByRole('tablist', { name: 'Tabs' })).toHaveClass('rx-segc');
    expect(screen.getByRole('tab', { name: 'Beta' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Alpha' })).toHaveAttribute('aria-selected', 'false');
  });
  /** @req FR:reactor/board-page/settings.toggle.secondary */
  it('draws the Secondary toggle as a quiet group and reports a pick', async () => {
    const pick = vi.fn();
    render(<SecondaryToggle label="Filter" items={items} value="a" onPick={pick} />);
    expect(screen.getByRole('group', { name: 'Filter' })).toHaveClass('rx-seg');
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Beta' }));
    expect(pick).toHaveBeenCalledWith('b');
  });
  /** @req FR:reactor/board-page/settings.toggle.shared */
  it('has no toggle drawn by hand outside the shared file', () => {
    const dir = join(__dirname, '../src');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tsx') && n !== 'toggles.tsx')) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/className="rx-seg(c)?[ "]/);
    }
  });
});
