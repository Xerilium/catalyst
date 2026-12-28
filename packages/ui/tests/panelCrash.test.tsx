import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueuePage } from '../src';
import { PanelBoundary } from '../src/panelBoundary';
import { mk, NOW, ready, rig } from './rig';
import { drive, view } from './driverRig';

/** One flag per panel: while it is on, that panel throws when it draws. */
const boom = vi.hoisted(() => ({ rail: false, focus: false, settings: false, chat: false, setup: false }));
vi.mock('../src/rail', async (orig) => { const m = await orig<typeof import('../src/rail')>(); return { ...m, Rail: (p: Parameters<typeof m.Rail>[0]) => { if (boom.rail) throw new Error('rail broke'); return m.Rail(p); } }; });
vi.mock('../src/focus/FocusView', async (orig) => { const m = await orig<typeof import('../src/focus/FocusView')>(); return { ...m, FocusView: (p: Parameters<typeof m.FocusView>[0]) => { if (boom.focus) throw new Error('focus broke'); return m.FocusView(p); } }; });
vi.mock('../src/SettingsPage', async (orig) => { const m = await orig<typeof import('../src/SettingsPage')>(); return { ...m, SettingsView: (p: Parameters<typeof m.SettingsView>[0]) => { if (boom.settings) throw new Error('settings broke'); return m.SettingsView(p); } }; });
vi.mock('../src/ChatPanel', async (orig) => { const m = await orig<typeof import('../src/ChatPanel')>(); return { ...m, ChatPanel: (p: Parameters<typeof m.ChatPanel>[0]) => { if (boom.chat) throw new Error('chat broke'); return m.ChatPanel(p); } }; });
vi.mock('../src/SetupDialog', async (orig) => { const m = await orig<typeof import('../src/SetupDialog')>(); return { ...m, SetupDialog: (p: Parameters<typeof m.SetupDialog>[0]) => { if (boom.setup) throw new Error('setup broke'); return m.SetupDialog(p); } }; });

afterEach(() => { cleanup(); for (const k of Object.keys(boom) as (keyof typeof boom)[]) boom[k] = false; window.history.replaceState({}, '', '/'); vi.restoreAllMocks(); });

const open = async (url = '/') => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  window.history.replaceState({}, '', url);
  const d = drive(view());
  const chat = { open: vi.fn(async () => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#1', prNumber: 1, repo: 'acme/app', state: 'idle', presence: 'offline', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false })), openReactor: vi.fn(), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), stream: vi.fn(() => () => undefined) };
  const r = rig([mk(1, 'approval', {}, {}), mk(2, 'review')], { open: { approval: true, review: true } } as never, {}, { ...d.host, chat } as never);
  render(<QueuePage host={r.h} now={() => NOW} />);
  return r;
};

/**
 * A render error in one panel shows a plain card with Try again inside that panel; the rest of the window stays up, and Try again brings the panel back.
 * @req FR:reactor/board-page/state.crash
 */
describe('a panel that throws', () => {
  it.each([
    ['the rail', 'rail', '/', () => ready()],
    ['Focus', 'focus', '/', async () => { await ready(); await userEvent.setup().click(screen.getByTestId('focus-start')); }],
    ['Settings', 'settings', '/#/settings', () => ready()],
    ['the chat', 'chat', '/?chat=acme%2Fapp%231', () => ready()],
  ] as const)('shows a recoverable card for %s, keeps the rest, and recovers on Try again', async (_name, flag, url, go) => {
    boom[flag] = true;
    await open(url);
    await go();
    const card = (await screen.findAllByTestId('panel-crash'))[0]!;
    expect(card).toHaveAttribute('role', 'alert');
    expect(card).toHaveTextContent('This part of Reactor stopped working');
    expect(card).not.toHaveTextContent(/broke|Error|undefined/);
    expect(document.body.textContent?.trim().length).toBeGreaterThan(50);
    boom[flag] = false;
    for (const b of screen.getAllByRole('button', { name: 'Try again' })) await userEvent.setup().click(b);
    await waitFor(() => expect(screen.queryByTestId('panel-crash')).toBeNull());
  });
  it('offers Reload as well as Try again when the whole page fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Bad = () => { throw new Error('page broke'); };
    render(<PanelBoundary page><Bad /></PanelBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('Reactor hit a problem it could not recover from');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
