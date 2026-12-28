import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show, list } from './rig';

const opt = (label: string) => ({ label, description: label });
const step = (n: number, over: Record<string, unknown> = {}) => mk(n, 'approval', { brief: 'Ready.', milestone: { name: 'v1.0' }, ...over }, { action: 'autopilot', minutes: 1 });
const applied = (n: number) => step(n, { applied: ['autopilot'], autopilot: true });
void opt;

const start = async (rows: ReturnType<typeof step>[], state: object = {}) => {
  const user = userEvent.setup();
  let current = rows;
  let fire: () => void = () => undefined;
  const r = rig(rows, { open: { approval: true }, ...state } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true), subscribe: vi.fn((fn: () => void) => { fire = fn; return () => undefined; }) } as never);
  await show(r);
  await user.click(screen.getByTestId('focus-start'));
  await screen.findByTestId('focus-card');
  const update = async (next: ReturnType<typeof step>[]) => {
    current = next;
    (r.h.queue as ReturnType<typeof vi.fn>).mockImplementation(async () => list(current));
    fire();
  };
  return { user, update };
};

// @req FR:reactor/focus/queue.live.gone
describe('a step that another surface answered', () => {
  // @req FR:reactor/focus/queue.live.gone.outcome
  // @req FR:reactor/focus/queue.live.gone.advance
  it('resolves when Autopilot starts from the top bar, names the outcome, and advances with a note', async () => {
    const { update } = await start([step(1), step(2)]);
    await update([applied(1), step(2)]);
    expect(await screen.findByTestId('focus-resolved')).toHaveTextContent('Autopilot queued');
    await waitFor(() => expect(screen.getByTestId('focus-title')).toHaveTextContent(/2/), { timeout: 3000 });
    expect(await screen.findByTestId('focus-note')).toHaveTextContent('Last card, app 1: Autopilot started');
    // @req FR:reactor/focus/queue.live.gone.advance.note
    expect(screen.getByTestId('focus-note').compareDocumentPosition(screen.getByTestId('focus-ref')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('resolves when a label arrives from outside, with no click on the card', async () => {
    const { update } = await start([step(1), step(2)]);
    await update([step(1, { autopilot: true, applied: ['autopilot'] }), step(2)]);
    expect(await screen.findByTestId('focus-resolved')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/queue.live.keep
  it('keeps the step when its PR only refreshed, and shows an Updated chip', async () => {
    const { update } = await start([step(1), step(2)]);
    const title = screen.getByTestId('focus-title').textContent;
    await update([step(1, { brief: 'Ready, and a new commit landed.' }), step(2)]);
    expect(await screen.findByTestId('focus-updated')).toBeInTheDocument();
    expect(screen.queryByTestId('focus-resolved')).toBeNull();
    expect(screen.getByTestId('focus-title').textContent).toBe(title);
  });
  // @req FR:reactor/focus/queue.live.gone.undo
  it('returns to the step with the reason when the PR needs the owner again', async () => {
    const { update } = await start([step(1), step(2)]);
    await update([applied(1), step(2)]);
    await waitFor(() => expect(screen.getByTestId('focus-title')).toHaveTextContent(/2/), { timeout: 3000 });
    await update([step(1), step(2)]);
    await waitFor(() => expect(screen.getByTestId('focus-title')).toHaveTextContent(/1/), { timeout: 3000 });
    expect(screen.getByRole('alert')).toHaveTextContent(/did not go through/i);
  });
  it('ends in the finish state when the last step resolves', async () => {
    const { update } = await start([step(1)], { milestones: ['v1.0'] });
    await update([applied(1)]);
    expect(await screen.findByTestId('focus-ship-end', undefined, { timeout: 3000 })).toHaveTextContent(/almost ready to ship/);
  });
});

// @req FR:reactor/focus/queue.live.agent
describe('a step with an agent run', () => {
  const run = (n: number, status: 'pending' | 'running') => mk(n, 'approval', { brief: 'Ready.', milestone: { name: 'v1.0' } }, { action: 'autopilot', minutes: 1, intents: [{ kind: 'sweep', status }] } as never);
  it('shows the run as queued, then running, in the step, and moves on by itself when the PR stops needing the owner', async () => {
    const { update } = await start([step(1), step(2)]);
    expect(screen.queryByTestId('focus-working')).toBeNull();
    await update([run(1, 'pending'), step(2)]);
    expect(await screen.findByTestId('focus-working')).toHaveTextContent('Queued for Reactor. This step moves on when it finishes.');
    await update([run(1, 'running'), step(2)]);
    await waitFor(() => expect(screen.getByTestId('focus-working')).toHaveTextContent('Reactor is working on this now.'));
    await update([step(2)]);
    await waitFor(() => expect(screen.getByTestId('focus-title')).toHaveTextContent(/2/), { timeout: 3000 });
    expect(screen.queryByTestId('focus-working')).toBeNull();
  });
});

