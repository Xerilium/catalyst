import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SettingsView, type QueueHost } from '../src';

/**
 * A repo Reactor can no longer see waits in a quiet list, where one click puts it back.
 * @req FR:reactor/github-connection/read.gone.readd
 */
const host = (gone: { gone: { repo: string; at: string; cause: string }[]; moved: { from: string; to: string; at: string }[] }) => {
  let cur = gone;
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] })),
    subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(),
    policy: vi.fn(async () => ({ file: '/x/reactor.json', values: { 'queue.owners': 'acme' }, repos: [] })),
    reposGone: vi.fn(async () => cur),
    repoReadd: vi.fn(async () => { cur = { ...cur, gone: [] }; return cur; }),
    repoRemove: vi.fn(async () => { cur = { ...cur, gone: [] }; return cur; }),
  } as unknown as QueueHost & { reposGone: ReturnType<typeof vi.fn>; repoReadd: ReturnType<typeof vi.fn>; repoRemove: ReturnType<typeof vi.fn> };
  return h;
};
const show = async (h: QueueHost) => { render(<SettingsView host={h} onDone={() => undefined} />); await screen.findByRole('heading', { level: 2, name: 'Settings' }); };

describe('the No longer visible list of Settings', () => {
  it('lists each repo that went away, with its plain cause, and each repo that moved with its new name', async () => {
    const h = host({ gone: [{ repo: 'acme/old', at: '2026-12-12T10:00:00Z', cause: 'GitHub no longer shows it.' }], moved: [{ from: 'acme/a', to: 'acme/b', at: '2026-12-12T10:00:00Z' }] });
    await show(h);
    const box = await screen.findByRole('region', { name: 'No longer visible' });
    expect(within(box).getByText('acme/old')).toBeInTheDocument();
    expect(within(box).getByText("Reactor can't see this repo. Its PRs left the board.")).toBeInTheDocument();
    expect(within(box).getByText('acme/a')).toBeInTheDocument();
    expect(within(box).getByText('Now acme/b')).toBeInTheDocument();
  });
  it('checks a repo again with one click, and the list leaves when GitHub shows it', async () => {
    const user = userEvent.setup();
    const h = host({ gone: [{ repo: 'acme/old', at: '2026-12-12T10:00:00Z', cause: 'x' }], moved: [] });
    await show(h);
    await user.click(await screen.findByRole('button', { name: 'Check again acme/old' }));
    expect(h.repoReadd).toHaveBeenCalledWith('acme/old');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'No longer visible' })).toBeNull());
  });
  it('removes a repo only after the owner confirms', async () => {
    const user = userEvent.setup();
    const h = host({ gone: [{ repo: 'acme/old', at: '2026-12-12T10:00:00Z', cause: 'x' }], moved: [] });
    await show(h);
    await user.click(await screen.findByRole('button', { name: 'Remove acme/old' }));
    expect(h.repoRemove).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(h.repoRemove).toHaveBeenCalledWith('acme/old');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'No longer visible' })).toBeNull());
  });
  it('keeps the repo when the owner cancels the removal', async () => {
    const user = userEvent.setup();
    const h = host({ gone: [{ repo: 'acme/old', at: '2026-12-12T10:00:00Z', cause: 'x' }], moved: [] });
    await show(h);
    await user.click(await screen.findByRole('button', { name: 'Remove acme/old' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(h.repoRemove).not.toHaveBeenCalled();
    expect(screen.getByText('acme/old')).toBeInTheDocument();
  });
  it('shows nothing when no repo is gone or moved', async () => {
    const h = host({ gone: [], moved: [] });
    await show(h);
    await waitFor(() => expect(h.reposGone).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'No longer visible' })).toBeNull();
  });
});
