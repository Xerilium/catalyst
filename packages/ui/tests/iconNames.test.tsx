import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

/** The accessible name of an element: aria-label, aria-labelledby, title, or its text. */
const nameOf = (el: Element): string => {
  const by = el.getAttribute('aria-labelledby');
  const ref = by ? by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ') : '';
  return (el.getAttribute('aria-label') ?? ref ?? '').trim() || (el.textContent ?? '').trim() || (el.getAttribute('title') ?? '').trim();
};

// @req FR:reactor/board-page/look.icon.names
describe('icon-only controls', () => {
  it('have a name on every button of the board', async () => {
    await show(rig([mk(1, 'review'), mk(2, 'approval')], { open: { review: true, approval: true } } as never));
    const bad = [...document.querySelectorAll('button, [role=button]')].filter((b) => !nameOf(b)).map((b) => b.outerHTML.slice(0, 140));
    expect(bad).toEqual([]);
  });
});
