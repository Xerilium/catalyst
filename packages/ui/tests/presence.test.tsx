import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentPresence, AgentTalk } from '../src/AgentPresence';
import type { ChatHost } from '../src/chat';
import './setup';

afterEach(cleanup);

describe('agent presence', () => {
  // @req FR:reactor/chat/presence.show
  it('shows a dot and a label for working, available, and offline', () => {
    for (const [s, label] of [['working', 'Working'], ['available', 'Available'], ['offline', 'Offline']] as const) {
      const { unmount } = render(<AgentPresence state={s} />);
      const el = screen.getByRole('status', { name: `Agent: ${label}` });
      expect(el).toHaveAttribute('data-state', s);
      expect(el).toHaveTextContent(label);
      unmount();
    }
  });
  // @req FR:reactor/chat/presence.show
  // @req FR:reactor/chat/presence.show.offline
  it('offers Talk to the agent for a card, and Start a chat when the agent is offline', async () => {
    const user = userEvent.setup();
    const on = vi.fn();
    const presence = vi.fn(async () => 'available' as const);
    const host = { presence } as unknown as ChatHost;
    const { rerender } = render(<AgentTalk host={host} repo="acme/app" prNumber={7} onOpen={on} />);
    expect(await screen.findByRole('status', { name: 'Agent: Available' })).toBeInTheDocument();
    expect(presence).toHaveBeenCalledWith('acme/app', 7);
    await user.click(screen.getByRole('button', { name: 'Talk to the agent' }));
    expect(on).toHaveBeenCalledTimes(1);
    presence.mockResolvedValue('offline' as never);
    rerender(<AgentTalk host={{ presence } as unknown as ChatHost} repo="acme/app" prNumber={8} onOpen={on} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start a chat' })).toBeInTheDocument());
  });
  // @req FR:reactor/chat/presence.show
  it('shows nothing when the host has no chat', () => {
    const { container } = render(<AgentTalk repo="acme/app" prNumber={7} onOpen={() => undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
