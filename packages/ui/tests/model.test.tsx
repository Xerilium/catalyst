import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type PolicyView, type QueueHost } from '../src';

function rig(values: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  const puts: Record<string, string>[] = [];
  let cur: Record<string, string> = { 'queue.owners': 'acme', ...values };
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [{ repo: 'acme/app', collection: 'acme' }] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) { puts.push(next); cur = { ...cur, ...next }; } return { file: '/x', values: { ...cur }, repos: [] }; }),
    ...extra,
  } satisfies QueueHost & Record<string, unknown>;
  return { h, puts };
}
const show = async (r: ReturnType<typeof rig>) => { render(<SettingsView host={r.h} onDone={vi.fn()} />); return screen.findByRole('region', { name: 'Sweep' }); };
beforeEach(() => localStorage.clear());

const menu = (card: HTMLElement) => within(card).getByRole('button', { name: /^Model and effort/ });

describe('model and effort in the Sweep card', () => {
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('shows one menu button at the end of the platform row, with the model and effort, and a menu of the models and an Effort submenu, each item with an icon', async () => {
    const user = userEvent.setup();
    const card = await show(rig({ 'queue.agent.model': 'sonnet', 'queue.agent.effort': 'medium' }));
    const b = menu(card);
    expect(b).toHaveTextContent('Sonnet · Medium');
    expect(b.closest('.rx-airow')).not.toBeNull();
    expect(within(card).queryByRole('combobox')).toBeNull();
    await user.click(b);
    const items = await screen.findAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['Default', 'Sonnet', 'Opus · uses more capacity', 'Haiku · uses less capacity', 'Fable · uses more capacity', 'Custom model id']);
    expect(screen.getByRole('menuitemradio', { name: 'Sonnet' })).toHaveAttribute('aria-checked', 'true');
    const all = [...items, screen.getByRole('menuitem', { name: 'Effort' })];
    for (const i of all) expect(i.querySelector('svg')).not.toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Effort' }));
    const effort = await screen.findAllByRole('menuitemradio', { name: /Low|Medium|High|Extra|Max|Default/ });
    expect(effort.map((i) => i.textContent).slice(-6)).toEqual(['Default', 'Low · uses less capacity', 'Medium', 'High · uses more capacity', 'Extra high · uses more capacity', 'Max · uses the most capacity']);
  });
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('shows Default and no balloon on the name, and removes the per-action rows', async () => {
    const card = await show(rig());
    expect(menu(card)).toHaveTextContent('Default');
    expect(within(card).queryByRole('button', { name: 'By action' })).toBeNull();
    expect(card.querySelector('.rx-airow .rx-infob')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('saves a pick to the global keys, and clears the key for Default', async () => {
    const user = userEvent.setup();
    const r = rig({ 'queue.agent.effort': 'high' });
    const card = await show(r);
    await user.click(menu(card));
    await user.click(await screen.findByRole('menuitemradio', { name: /^Opus/ }));
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.model': 'opus' }));
    await user.click(menu(card));
    await user.click(await screen.findByRole('menuitem', { name: 'Effort' }));
    await user.click((await screen.findAllByRole('menuitemradio', { name: 'Default' })).at(-1)!);
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.effort': '' }));
  });
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('takes any other model id from Custom model id, and shows a saved id as is', async () => {
    const user = userEvent.setup();
    const r = rig();
    const card = await show(r);
    await user.click(menu(card));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Custom model id' }));
    const field = await screen.findByRole('textbox', { name: 'Custom model id' });
    await user.type(field, 'claude-x-9{Enter}');
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.model': 'claude-x-9' }));
    cleanup();
    const card2 = await show(rig({ 'queue.agent.model': 'claude-x-9' }));
    expect(menu(card2)).toHaveTextContent('claude-x-9');
  });
  /** @req FR:reactor/sweep-driver/settings.card.model.cloud */
  it('turns the menu off with a reason when runs go to the cloud and the host says cloud cannot set them', async () => {
    const r = rig({ 'queue.agent.runIn': 'cloud' }, { aiSettings: async () => ({ cloud: false }) });
    const card = await show(r);
    await waitFor(() => expect(menu(card)).toBeDisabled());
    expect(card).toHaveTextContent('Cloud runs use their own model and effort.');
  });
  it('leaves the menu on for local runs even when cloud cannot set them', async () => {
    const r = rig({}, { aiSettings: vi.fn(async () => ({ cloud: false })) });
    const card = await show(r);
    await waitFor(() => expect((r.h as Record<string, unknown>).aiSettings).toHaveBeenCalled());
    expect(menu(card)).toBeEnabled();
    expect(card).not.toHaveTextContent('Cloud runs use');
  });
});
