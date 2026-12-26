import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

/** The name of a control by the common rules: aria-label, aria-labelledby, content, title, alt, placeholder, a label. */
const computeAccessibleName = (el: HTMLElement): string => {
  const by = el.getAttribute('aria-labelledby')?.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
  const label = el.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : el.closest('label')?.textContent;
  return el.getAttribute('aria-label') || by || el.textContent?.trim() || label || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('placeholder') || (el.querySelector('svg[aria-label], img[alt]')?.getAttribute('aria-label') ?? '') || '';
};
const named = (root: ParentNode) => {
  const bad: string[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=menuitem], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=img]')) {
    if (el.closest('[aria-hidden=true], [hidden]') || el.hasAttribute('data-tabster-dummy')) continue;
    if (!computeAccessibleName(el).trim()) bad.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 30)}`);
  }
  return bad;
};
const levels = (root: ParentNode) => [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1]));

// @req FR:reactor/board-page/look.a11y
describe('the board keeps the rules of a11y that jsdom can check', () => {
  const rows = [mk(1, 'approval', { why: 'Needs a look.' } as never, { action: 'approve', minutes: 1 }), mk(2, 'decision', { ask: 'Pick', tag: 'Decide' } as never, { action: 'decide', minutes: 1 })];
  it('names every control, has one main landmark, and skips no heading level', async () => {
    await show(rig(rows, { open: { approval: true, decision: true } } as never));
    expect(named(document.body)).toEqual([]);
    expect(document.querySelectorAll('main')).toHaveLength(1);
    const ls = levels(document.body);
    expect(ls.length).toBeGreaterThan(0);
    ls.forEach((l, i) => { if (i > 0) expect(l - ls[i - 1]!).toBeLessThanOrEqual(1); });
  });
  it('names every control of an open row and of its menu', async () => {
    const user = userEvent.setup();
    await show(rig(rows, { open: { approval: true, decision: true } } as never, {}, { setAction: vi.fn(async () => undefined) }));
    await user.click(screen.getAllByRole('button', { name: 'Toggle details' })[0]!);
    await user.click(screen.getAllByRole('button', { name: 'Action' })[0]!);
    await waitFor(() => expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(2));
    expect(named(document.body)).toEqual([]);
  });
  it('names every control in Focus', async () => {
    const user = userEvent.setup();
    await show(rig(rows, { open: { approval: true, decision: true } } as never));
    await user.keyboard('f');
    await waitFor(() => expect(screen.queryByTestId('focus-card') ?? screen.queryByTestId('pre-focus')).not.toBeNull());
    expect(named(document.body)).toEqual([]);
  });
});
