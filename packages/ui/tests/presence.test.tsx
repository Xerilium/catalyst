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
      const el = screen.getByRole('status', { name: `AI: ${label}` });
      expect(el).toHaveAttribute('data-state', s);
      expect(el).toHaveTextContent(label);
      unmount();
    }
  });
  // @req FR:reactor/chat/presence.show
  // @req FR:reactor/chat/presence.show.offline
  it('shows the agent like a coworker: avatar with a presence badge, a name, and a status line, and opens the chat on click with no separate link', async () => {
    const user = userEvent.setup();
    const on = vi.fn();
    const presence = vi.fn(async () => 'working' as const);
    const host = { presence } as unknown as ChatHost;
    const { rerender } = render(<AgentTalk host={host} repo="acme/app" prNumber={7} onOpen={on} />);
    const chip = await screen.findByRole('button', { name: /^app 7 agent, Working/ });
    expect(presence).toHaveBeenCalledWith('acme/app', 7);
    // The shared circle avatar, with the name and the status line beside it; no Persona.
    expect(chip.querySelector('.fui-Persona')).toBeNull();
    // The shared chat avatar shows the Catalyst mark, not initials.
    expect(chip.querySelector('[data-testid="sender-icon"][data-sender="catalyst"]')).not.toBeNull();
    expect(chip.textContent).not.toContain('FA');
    expect(chip.querySelector('.rx-pd[data-state="working"]')).not.toBeNull();
    expect(chip.querySelector('.fui-PresenceBadge')).toBeNull();
    expect(chip).toHaveTextContent('app 7 agent');
    expect(chip).toHaveTextContent('Working…');
    expect(screen.queryByText('Open chat')).toBeNull();
    // A card with the details opens on hover.
    await user.hover(chip);
    expect(await screen.findByRole('dialog', { name: 'app 7 agent' })).toHaveTextContent('Working…');
    await user.click(chip);
    expect(on).toHaveBeenCalledTimes(1);
    presence.mockResolvedValue('offline' as never);
    rerender(<AgentTalk host={{ presence } as unknown as ChatHost} repo="acme/app" prNumber={8} onOpen={on} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /^app 8 agent, Offline/ })).toHaveTextContent('Offline'));
  });
  // @req FR:reactor/chat/presence.show
  it('says Waiting for you when the agent of the PR waits for input', async () => {
    const host = { presence: vi.fn(async () => 'available' as const), agents: { list: vi.fn(async () => [{ id: 'a', title: 'x', folder: 'f', role: 'lead', scopes: [], prNumber: 7, needsInput: true }, { id: 'b', title: 'y', folder: 'f', scopes: [], prNumber: 8 }]) } } as unknown as ChatHost;
    render(<AgentTalk host={host} repo="acme/app" prNumber={7} onOpen={() => undefined} />);
    const chip = await screen.findByRole('button', { name: /^app 7 agent, Waiting for you/ });
    expect(chip).toHaveTextContent('Waiting for you');
    expect(chip.dataset.state).toBe('waiting');
  });
  // @req FR:reactor/chat/presence.show
  it('shows nothing when the host has no chat', () => {
    const { container } = render(<AgentTalk repo="acme/app" prNumber={7} onOpen={() => undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
