import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

const rows = () => [mk(1, 'review', {}, { repo: 'o/a', collection: 'Allyte' }), mk(2, 'review', {}, { repo: 'o/b', collection: 'Allyte' }), mk(3, 'review', {}, { repo: 'o/c', collection: 'Other' }), mk(4, 'review', {}, { repo: 'o/d', collection: 'Third' })];
const tile = (name: RegExp) => screen.getByRole('button', { name });
const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');

// @req FR:reactor/board-page/filter.scope.select
describe('collection tiles select one, and several with a modifier or Space', () => {
  it('adds a collection on a plain click, and removes it on a second click', async () => {
    const user = userEvent.setup();
    await show(rig(rows()));
    await user.click(tile(/^Allyte/));
    await user.click(tile(/^Other/));
    expect(tile(/^Allyte/)).toHaveAttribute('aria-pressed', 'true');
    expect(tile(/^Other/)).toHaveAttribute('aria-pressed', 'true');
    await user.click(tile(/^Other/));
    expect(tile(/^Other/)).toHaveAttribute('aria-pressed', 'false');
    await user.click(tile(/^Allyte/));
    expect(tile(/^Allyte/)).toHaveAttribute('aria-pressed', 'false');
  });
  it('adds and removes a collection on a Ctrl-click, and shows every selected tile as selected', async () => {
    const user = userEvent.setup();
    await show(rig(rows()));
    await user.click(tile(/^Allyte/));
    await user.keyboard('{Control>}');
    await user.click(tile(/^Other/));
    await user.keyboard('{/Control}');
    expect(tile(/^Allyte/)).toHaveAttribute('aria-pressed', 'true');
    expect(tile(/^Other/)).toHaveAttribute('aria-pressed', 'true');
    expect(tile(/^Third/)).toHaveAttribute('aria-pressed', 'false');
    await user.keyboard('{Control>}');
    await user.click(tile(/^Allyte/));
    await user.keyboard('{/Control}');
    expect(tile(/^Allyte/)).toHaveAttribute('aria-pressed', 'false');
    expect(tile(/^Other/)).toHaveAttribute('aria-pressed', 'true');
  });
  it('toggles into a multi-selection with Enter or Space, and selects only that tile with Shift+Enter', async () => {
    const user = userEvent.setup();
    await show(rig(rows()));
    tile(/^Allyte/).focus();
    await user.keyboard('{Enter}');
    tile(/^Other/).focus();
    await user.keyboard(' ');
    expect(tile(/^Allyte/)).toHaveAttribute('aria-pressed', 'true');
    expect(tile(/^Other/)).toHaveAttribute('aria-pressed', 'true');
    tile(/^Third/).focus();
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(tile(/^Allyte/)).toHaveAttribute('aria-pressed', 'false');
    expect(tile(/^Third/)).toHaveAttribute('aria-pressed', 'true');
  });
});

// @req FR:reactor/board-page/filter.scope.repos.chevron
describe('the count of a collection tile', () => {
  it('shows on a selected tile with no hover, and the chevron button stays in the DOM only for hover or keyboard focus', async () => {
    const user = userEvent.setup();
    await show(rig(rows()));
    await user.click(tile(/^Allyte/));
    const t = tile(/^Allyte/);
    expect(t.querySelector('.rx-tc')?.textContent).toBe('2');
    expect(t.closest('.rx-cw')!.querySelector('.rx-fb')).not.toBeNull();
  });
  it('shows the chevron for keyboard focus and hover only: a click that leaves the focus on the tile does not show it', () => {
    expect(css).not.toMatch(/\.rx-cw:focus-within\s+\.rx-fb/);
    expect(css).not.toMatch(/\.rx-cw:focus-within\s+\.rx-tc/);
    expect(css).toMatch(/\.rx-cw:has\(:focus-visible\)\s+\.rx-fb/);
  });
  it('keeps the count visible and moves it left when the chevron shows', () => {
    expect(css).not.toMatch(/\.rx-cw:hover\s+\.rx-tc[^{]*\{\s*visibility:\s*hidden/);
    expect(css).toMatch(/\.rx-cw:hover\s+\.rx-tc[^{]*\{[^}]*margin-inline-end/);
  });
});
