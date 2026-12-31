import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

describe('test layout', () => {
  /**
   * A dialog stays in the accessibility tree after Tabster's 250 ms hidden update, so a slow run still finds it.
   * @req FR:reactor/board-page/keys.sheet
   */
  it('keeps an open dialog visible to role queries, and focuses its first control', async () => {
    const user = userEvent.setup();
    await show(rig([mk(1, 'approval'), mk(2, 'review')]));
    await user.keyboard('{Control>}/{/Control}');
    await new Promise((r) => setTimeout(r, 600));
    const dlg = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dlg).not.toHaveAttribute('aria-hidden');
    expect(dlg).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement?.tagName).toBe('BUTTON');
  });
});
