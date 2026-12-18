import { render, screen, waitFor, within } from '@testing-library/react';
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

describe('model and effort in the Sweep card', () => {
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('shows two rows, Model and Effort, at Default, with the choices and the capacity words in the options', async () => {
    const card = await show(rig());
    const model = within(card).getByRole('combobox', { name: 'Model' });
    const effort = within(card).getByRole('combobox', { name: 'Effort' });
    expect(model).toHaveValue('');
    expect([...(model as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['Default', 'Sonnet', 'Opus · uses more capacity', 'Haiku · uses less capacity', 'Fable · uses more capacity', 'Custom model id']);
    expect([...(effort as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['Default', 'Low · uses less capacity', 'Medium', 'High · uses more capacity', 'Extra high · uses more capacity', 'Max · uses the most capacity']);
    expect(card.querySelectorAll('.rx-mrow')).toHaveLength(2);
    expect(within(card).queryByRole('combobox', { name: /Sweep/ })).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('says in one line what each changes and that more uses more capacity, on hover', async () => {
    const user = userEvent.setup();
    const card = await show(rig());
    const rows = card.querySelectorAll('.rx-mrow');
    await user.hover(within(rows[0] as HTMLElement).getByRole('button', { name: /information/i }));
    expect(await screen.findByText(/A larger model uses more of your capacity/)).toBeInTheDocument();
    await user.unhover(within(rows[0] as HTMLElement).getByRole('button', { name: /information/i }));
    await user.hover(within(rows[1] as HTMLElement).getByRole('button', { name: /information/i }));
    expect(await screen.findByText(/Higher effort uses more of your capacity/)).toBeInTheDocument();
  });
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('saves a pick to the global keys, and clears the key for Default', async () => {
    const user = userEvent.setup();
    const r = rig({ 'queue.agent.effort': 'high' });
    const card = await show(r);
    expect(within(card).getByRole('combobox', { name: 'Effort' })).toHaveValue('high');
    await user.selectOptions(within(card).getByRole('combobox', { name: 'Model' }), 'opus');
    expect(r.puts.at(-1)).toEqual({ 'queue.agent.model': 'opus' });
    await user.selectOptions(within(card).getByRole('combobox', { name: 'Effort' }), '');
    expect(r.puts.at(-1)).toEqual({ 'queue.agent.effort': '' });
  });
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('takes any other model id from Custom model id, and shows a saved id as custom', async () => {
    const user = userEvent.setup();
    const r = rig();
    const card = await show(r);
    await user.selectOptions(within(card).getByRole('combobox', { name: 'Model' }), 'custom');
    const field = within(card).getByRole('textbox', { name: 'Custom model id' });
    await user.type(field, 'claude-x-9{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.agent.model': 'claude-x-9' });
  });
  it('shows a saved id that is no alias as the custom id', async () => {
    const card = await show(rig({ 'queue.agent.model': 'claude-x-9' }));
    expect(within(card).getByRole('combobox', { name: 'Model' })).toHaveValue('custom');
    expect(within(card).getByRole('textbox', { name: 'Custom model id' })).toHaveValue('claude-x-9');
  });
  /** @req FR:reactor/sweep-driver/settings.card.model.action */
  it('keeps the actions behind By action, each at Same as default, and saves to the key of the action', async () => {
    const user = userEvent.setup();
    const r = rig({ 'queue.agent.model.review': 'haiku' });
    const card = await show(r);
    const toggle = within(card).getByRole('button', { name: 'By action' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(card).getByRole('combobox', { name: 'Sweep model' })).toHaveValue('');
    expect([...(within(card).getByRole('combobox', { name: 'Update effort' }) as HTMLSelectElement).options][0]!.textContent).toBe('Same as default');
    expect(within(card).getByRole('combobox', { name: 'Review model' })).toHaveValue('haiku');
    await user.selectOptions(within(card).getByRole('combobox', { name: 'Update effort' }), 'max');
    expect(r.puts.at(-1)).toEqual({ 'queue.agent.effort.update': 'max' });
    await user.selectOptions(within(card).getByRole('combobox', { name: 'Sweep model' }), 'sonnet');
    expect(r.puts.at(-1)).toEqual({ 'queue.agent.model.sweep': 'sonnet' });
  });
  /** @req FR:reactor/sweep-driver/settings.card.model.cloud */
  it('turns the controls off with a reason when runs go to the cloud and the host says cloud cannot set them', async () => {
    const r = rig({ 'queue.agent.runIn': 'cloud' }, { aiSettings: async () => ({ cloud: false }) });
    const card = await show(r);
    await waitFor(() => expect(within(card).getByRole('combobox', { name: 'Model' })).toBeDisabled());
    expect(within(card).getByRole('combobox', { name: 'Effort' })).toBeDisabled();
    expect(card).toHaveTextContent('Cloud runs use their own model and effort.');
  });
  it('leaves the controls on for local runs even when cloud cannot set them', async () => {
    const r = rig({}, { aiSettings: vi.fn(async () => ({ cloud: false })) });
    const card = await show(r);
    await waitFor(() => expect((r.h as Record<string, unknown>).aiSettings).toHaveBeenCalled());
    expect(within(card).getByRole('combobox', { name: 'Model' })).toBeEnabled();
    expect(card).not.toHaveTextContent('Cloud runs use');
  });
});
