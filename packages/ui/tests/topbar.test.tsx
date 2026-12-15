import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

describe('search keys', () => {
  /** @req FR:reactor/board-page/filter.search.keys */
  it('focuses the search on Cmd+F, and Esc clears it, then leaves it', async () => {
    const user = userEvent.setup();
    await show(rig([mk(1, 'approval')]));
    fireEvent.keyDown(document.body, { key: 'f', metaKey: true });
    const box = screen.getByRole('searchbox', { name: 'Search PRs' });
    expect(box).toHaveFocus();
    await user.keyboard('abc');
    expect(box).toHaveValue('abc');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(box).not.toHaveFocus();
  });
});

describe('rows', () => {
  /** @req FR:reactor/board-page/look.chevron.place */
  it('puts the chevron in the first cell of a row', async () => {
    await show(rig([mk(1, 'approval')]));
    const row = document.querySelector('.rx-rl') as HTMLElement;
    expect(row.firstElementChild).toHaveAttribute('data-cell', 'chevron');
  });
  /** @req FR:reactor/board-page/look.rows.select */
  it('draws the selected row as an inset tint, with no opacity dimming', () => {
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/page.css'), 'utf8') as string;
    expect(css).toMatch(/\.rx-row\[data-active\] \{ background: var\(--rx-sel\)/);
    expect(css).not.toMatch(/\.rx-row[^{]*\{[^}]*opacity/);
  });
});
