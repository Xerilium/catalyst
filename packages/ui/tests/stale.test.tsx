import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { describe, expect, it, vi } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { BoardRow } from '../src/rows';

const row = (over: Partial<QueueRow> = {}): QueueRow => ({ repo: 'acme/app', number: 7, title: 'Fix it', url: 'https://github.com/acme/app/pull/7', detail: { subject: 'Fix it' }, ...over }) as QueueRow;
const show = (r: QueueRow, expanded = true) => render(
  <FluentProvider theme={webLightTheme}>
    <ul><BoardRow row={r} group="review" now={Date.now()} open={vi.fn()} expanded={expanded} onToggle={vi.fn()} saved={{}}
      select={{ hasComment: false, open: true, onOpen: vi.fn(), onPick: vi.fn() }} /></ul>
  </FluentProvider>,
);

describe('a row whose status is out of date', () => {
  /** @req FR:reactor/board-page/details.stale */
  it('says why in one plain line in its details, and that Reactor updates it', () => {
    show(row({ stale: true, staleReason: 'Label says Needs: Review, but 3 threads are unresolved.' }));
    expect(screen.getByText('Label says Needs: Review, but 3 threads are unresolved. Status is out of date. Reactor is updating it.')).toBeInTheDocument();
  });

  /** @req FR:reactor/board-page/details.toggle.none */
  it('has details for the stale line alone, and none when the row is not stale', async () => {
    const { unmount } = show(row({ stale: true, staleReason: 'Label says Needs: Review, but 1 check fails.' }), false);
    expect(screen.getByRole('button', { name: /details/i })).toBeInTheDocument();
    unmount();
    show(row(), true);
    expect(screen.queryByText(/Status is out of date/)).toBeNull();
  });

  /** @req FR:reactor/board-page/details.stale */
  it('offers no Update status in the action menu', async () => {
    show(row({ stale: true, staleReason: 'x' }));
    await userEvent.setup().keyboard('{Shift}');
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent).join('|')).not.toMatch(/Update status/);
  });
});
