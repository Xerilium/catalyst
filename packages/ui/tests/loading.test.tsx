import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageState } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';
import { usePane } from '../src/paneDock';
import { detectPlatform } from '../src/platform';
import { mk, NOW, rig } from './rig';

afterEach(cleanup);

describe('the window while the first queue loads', () => {
  const slow = () => {
    let done!: () => void;
    const gate = new Promise<void>((f) => { done = f; });
    const r = rig([mk(1, 'review')], {}, {}, { queue: vi.fn(async () => { await gate; return { v: 1, at: new Date(NOW).toISOString(), user: 'me', rows: [mk(1, 'review')], pendingLive: [], stalled: 0, hidden: 0, collections: ['Core'] }; }) } as never);
    return { r, done };
  };
  /** @req FR:reactor/board-page/nav.loading */
  it('shows the nav and the top bar, not only the skeleton', async () => {
    const { r, done } = slow();
    render(<QueuePage host={{ ...r.h, platform: 'darwin' } as QueueHost} now={() => NOW} />);
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(document.querySelector('.rx-loading')).not.toBeNull();
    expect(document.querySelector('nav.rx-rail, .rx-rail')).not.toBeNull();
    done();
    await waitFor(() => expect(document.querySelector('.rx-loading')).toBeNull());
    expect(document.querySelector('.rx-rail')).not.toBeNull();
  });
  /** @req FR:reactor/app/native.titlebar.inset */
  it('keeps the macOS layout for a macOS host, and for a macOS browser agent', async () => {
    const { r } = slow();
    render(<QueuePage host={{ ...r.h, platform: 'darwin' } as QueueHost} now={() => NOW} />);
    await screen.findByRole('heading', { level: 1 });
    expect(document.documentElement.dataset.platform).toBe('darwin');
    expect(detectPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Electron/38' })).toBe('darwin');
  });
  /** @req FR:reactor/board-page/pane.stale.loading */
  it('does not say a PR is gone until the first queue is read', async () => {
    const host = { pane: { command: () => undefined, onState: () => () => undefined }, open: vi.fn() } as unknown as QueueHost;
    const URL1 = 'https://github.com/acme/app/pull/1';
    function Page({ ready }: { ready: boolean }) {
      const [saved, setSaved] = useState<NonNullable<PageState['pane']>>({ open: true, width: 600, url: URL1 });
      const p = usePane({ host, saved, save: setSaved, ready, rows: [] });
      return p.wrap(<span>board</span>);
    }
    const { rerender } = render(<Page ready={false} />);
    await screen.findByText('board');
    expect(screen.queryByText('This PR is no longer in the list.')).toBeNull();
    rerender(<Page ready />);
    expect(await screen.findByText('This PR is no longer in the list.')).toBeInTheDocument();
  });
});
