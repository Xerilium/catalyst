import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel, type ChatTarget } from '../src/ChatPanel';
import { commandsOf, slashMatches } from '../src/slash';
import type { ChatHost, ChatView, ToriContext } from '../src/chat';
import './setup';

afterEach(cleanup);
const view = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: true, ...o });
const CTX: ToriContext = { repo: 'acme/app', number: 7, chatId: 'c1' };

function mount(first: ChatView, target: ChatTarget, extra: Partial<ChatHost> = {}, props: Partial<Parameters<typeof ChatPanel>[0]> = {}) {
  const host = {
    open: vi.fn(async () => first), openReactor: vi.fn(async () => first), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(async () => undefined), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(),
    close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined), context: vi.fn(async () => undefined), ...extra,
  } as unknown as ChatHost;
  render(<ChatPanel host={host} target={target} title="Tori" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} {...props} />);
  return host;
}

describe('Tori context', () => {
  /** @req FR:reactor/chat/tori.context */
  it('opens Tori with the context and shows the chip above the composer', async () => {
    const host = mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '', context: { repo: 'acme/app', number: 7 } }), { kind: 'reactor', context: CTX });
    expect(await screen.findByText('About app #7')).toBeInTheDocument();
    expect(host.openReactor).toHaveBeenCalledWith(CTX);
    const chip = screen.getByTestId('tori-context');
    expect(chip.compareDocumentPosition(screen.getByRole('textbox')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  /** @req FR:reactor/chat/tori.context.remove */
  it('detaches the context when the chip is removed, and the prompts go with it', async () => {
    const user = userEvent.setup();
    const host = mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '', context: { repo: 'acme/app', number: 7 } }), { kind: 'reactor', context: CTX });
    await screen.findByText('About app #7');
    await user.click(screen.getByRole('button', { name: 'Stop helping with this PR' }));
    expect(host.context).toHaveBeenCalledWith('rx', null);
    await waitFor(() => expect(screen.queryByTestId('tori-context')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Fix app #7' })).toBeNull();
  });
  /** @req FR:reactor/chat/tori.context.prompts */
  it('offers three prompts and sends one on a click', async () => {
    const user = userEvent.setup();
    const host = mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '', context: { repo: 'acme/app', number: 7 } }), { kind: 'reactor', context: CTX });
    await screen.findByText('About app #7');
    const names = within(screen.getByTestId('tori-prompts')).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['Why is app #7 stuck?', 'Fix app #7', 'What did the app #7 agent just do?']);
    await user.click(screen.getByRole('button', { name: 'Fix app #7' }));
    expect(host.send).toHaveBeenCalledWith('rx', expect.objectContaining({ text: 'Fix app #7' }));
  });
  /** @req FR:reactor/chat/tori.context */
  it('shows no chip and no prompts for Tori without a context', async () => {
    mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '' }), { kind: 'reactor' });
    await screen.findByRole('textbox');
    expect(screen.queryByTestId('tori-context')).toBeNull();
    expect(screen.queryByTestId('tori-prompts')).toBeNull();
  });
  /** @req FR:reactor/chat/tori.context.slash @req FR:reactor/chat/tori.context.readonly */
  it('opens Tori with the PR from /tori and sends nothing to the agent', async () => {
    const user = userEvent.setup();
    const onTori = vi.fn();
    const host = mount(view({ commands: ['catalyst:fix'] }), { kind: 'pr', repo: 'acme/app', prNumber: 7 }, {}, { onTori });
    const box = await screen.findByRole('textbox');
    await user.type(box, '/');
    const opts = within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(opts[0]).toMatch(/^\/catalyst:fix/);
    expect(opts[1]).toMatch(/^\/tori/);
    await user.clear(box);
    await user.type(box, '/tori');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onTori).toHaveBeenCalledWith({ repo: 'acme/app', number: 7, chatId: 'c1' }));
    expect(host.send).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/chat/tori.context.slash */
  it('lists /tori first among the commands of Reactor, only in a PR agent chat', () => {
    const pr = commandsOf(['review'], false, true).map((c) => c.name);
    expect(pr.indexOf('tori')).toBe(0);
    expect(slashMatches('/to', commandsOf([], false, true)).map((c) => c.name)).toEqual(['tori']);
    expect(commandsOf([], false, false).some((c) => c.name === 'tori')).toBe(false);
    expect(commandsOf([], true, false).some((c) => c.name === 'tori')).toBe(false);
  });
});
