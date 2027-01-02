import { act, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueuePage, type DriverView } from '../src';
import type { DriverNotice, DriverPrompt } from '../src/driver';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mk, NOW, rig, ready } from './rig';

const view = (over: Partial<DriverView> = {}): DriverView => ({ enabled: true, state: 'running', aiActions: { ready: true }, capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 0, limit: 3 }, { kind: 'servers', used: 0, limit: 2 }, { kind: 'cpu', used: 10, limit: 80 }, { kind: 'mem', used: 40, limit: 85 }] }, ...over });
const AT = new Date(NOW).toISOString();
const PROMPT: DriverPrompt = {
  id: 'setup:acme/app', at: AT, kind: 'cloud-setup', repo: 'acme/app', collection: 'Core', keys: ['acme/app#1'],
  text: 'Cloud setup needed for acme/app: Trust the folder. 1 PR waits.', missing: ['Trust the folder'],
  choices: [{ id: 'setup', label: 'Set up now' }, { id: 'local-pr', label: 'Run this PR on this computer' }, { id: 'local-repo', label: 'Run acme/app locally' }, { id: 'local-collection', label: 'Run Core locally' }, { id: 'local-all', label: 'Run all repos on this computer' }],
};
const PROMPT_NOTICE: DriverNotice = { id: PROMPT.id, at: AT, kind: 'warning', text: PROMPT.text, action: { label: 'Set up cloud', path: '/api/driver/prompts/setup%3Aacme%2Fapp' } };

// A full run loads the machine, so a wait may take longer than the default second. Tabster hides a modal dialog in jsdom a moment after it opens,
// because jsdom has no layout, so the dialog queries take hidden elements (as in the Monitoring tests).
configure({ asyncUtilTimeout: 10000 });

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); history.replaceState(null, '', '/'); });

/** A board over one row and a driver view the test changes. */
async function board(first: Partial<DriverView>, extra: Record<string, unknown> = {}) {
  const s = { view: view(first) };
  const host = {
    driver: vi.fn(async () => structuredClone(s.view)),
    runs: vi.fn(async () => []),
    setAction: vi.fn(async () => undefined),
    setComment: vi.fn(async () => undefined),
    post: vi.fn(async (path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> => (path.startsWith('/api/driver/prompts/') && (body?.choice ?? 'setup') === 'setup' ? { open: 'cloud-setup', repo: 'acme/app' } : {})),
    setupCloud: vi.fn(async (repo: string) => ({ repo, step: 'copy' as const })),
    onCloudSetup: vi.fn(() => () => undefined),
    stopCloudSetup: vi.fn(async () => undefined),
    preflight: vi.fn(async () => ({ ok: false, checks: [{ id: 'auth', ok: false, reason: 'Sign in to Claude Code.' }] })),
    ...extra,
  };
  const r = rig([mk(1, 'review', { author: 'bob' })], {}, { names: { 'acme/app': 'Acme App' } }, host as never);
  render(<QueuePage host={r.h} now={() => NOW} />);
  await ready();
  await waitFor(() => expect(host.driver).toHaveBeenCalled());
  await act(async () => { await new Promise((f) => setTimeout(f, 0)); });
  return { s, host, user: userEvent.setup() };
}
const PROMPT_NAME = 'Acme App needs cloud setup';
/** A dialog by its label, now; Tabster may hide it, so the query reads the label and not the accessible name. */
const dialogNow = (name: string) => [...document.querySelectorAll<HTMLElement>('[role=alertdialog]')].find((x) => x.getAttribute('aria-label') === name) ?? null;
const dialog = (name: string) => waitFor(() => { const d = dialogNow(name); if (!d) throw new Error(`No dialog: ${name}`); return d; });
const bell = () => screen.getAllByRole('button', { name: /^Notifications/ })[0]!;
const list = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(bell()); return screen.getByRole('dialog', { name: 'Notifications' }); };

describe('host notices in the tray', () => {
  /**
   * @req FR:reactor/board-page/notify.host
   * @req FR:reactor/board-page/notify.action
   * @req FR:reactor/sweep-driver/verify.page
   */
  it('shows a host notice once with its action, posts its route, and drops it when the host does', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const local: DriverNotice = { id: 'local:run-9', at: AT, kind: 'warning', text: 'The cloud run of acme/app#1 stopped: No result.', action: { label: 'Run on this computer', path: '/api/runs/run-9/local' } };
    const { s, host, user } = await board({ notices: [local] });
    await waitFor(() => expect(document.querySelector('.rx-ntoast')).toHaveTextContent('The cloud run'));
    expect(document.querySelector('.rx-ntoast')).toHaveTextContent('The cloud run of acme/app#1 stopped: No result.');
    await act(async () => { await new Promise((f) => setTimeout(f, 0)); });
    const l = await list(user);
    expect(within(l).getAllByText('The cloud run of acme/app#1 stopped: No result.')).toHaveLength(1);
    await user.click(within(l).getByRole('button', { name: 'Run on this computer' }));
    await waitFor(() => expect(host.post).toHaveBeenCalledWith('/api/runs/run-9/local'));
    s.view = view();
    await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
    await user.click(bell());
    await waitFor(() => expect(screen.queryByText('The cloud run of acme/app#1 stopped: No result.')).toBeNull());
  }, 20_000);

  /**
   * @req FR:reactor/board-page/notify.blocked
   * @req FR:reactor/board-page/notify.action
   */
  it('marks the bell, and offers only the action of the notice of the block, such as Set up Auto-sweep', async () => {
    const check: DriverNotice = { id: 'check', at: AT, kind: 'error', text: "AI actions can't run: Sign in to Claude Code.", action: { label: 'Set up Auto-sweep', open: 'auto-setup' } };
    const { host, user } = await board({ notices: [check], blocked: { reason: check.text, notice: 'check' } });
    await waitFor(() => expect(bell()).toHaveAttribute('data-blocked', 'true'));
    const l = await list(user);
    const alert = within(l).getByRole('alert');
    expect(within(alert).getAllByRole('button').map((b) => b.textContent)).toEqual(['Set up Auto-sweep']);
    // The notice of the block shows once, at the top.
    expect(within(l).queryByRole('list')).toBeNull();
    await user.click(within(alert).getByRole('button', { name: 'Set up Auto-sweep' }));
    await waitFor(() => expect(host.preflight).toHaveBeenCalled());
    expect(host.post).not.toHaveBeenCalled();
  });

  /** @req FR:reactor/sweep-driver/wip.stale */
  it('posts the key of the PR with the Remove label action of a stale WIP notice', async () => {
    const wip: DriverNotice = { id: 'wip:acme/app#7', at: AT, kind: 'error', text: 'acme/app#7: Reactor could not remove its WIP label.', action: { label: 'Remove label', path: '/api/driver/wip/remove' } };
    const { host, user } = await board({ notices: [wip] });
    const l = await list(user);
    await user.click(within(l).getByRole('button', { name: 'Remove label' }));
    await waitFor(() => expect(host.post).toHaveBeenCalledWith('/api/driver/wip/remove', { key: 'acme/app#7' }));
  });

  /** @req FR:reactor/board-page/notify.action */
  it('says a refused action as an error notice', async () => {
    const pause: DriverNotice = { id: 'breaker', at: AT, kind: 'error', text: 'Auto-sweep paused: Boom.', action: { label: 'Resume', path: '/api/driver/resume' } };
    const { user } = await board({ notices: [pause], blocked: { reason: 'Boom.', notice: 'breaker' } }, { post: vi.fn(async () => { throw new Error('Cannot resume yet: Sign in.'); }) });
    const l = await list(user);
    await user.click(within(within(l).getByRole('alert')).getByRole('button', { name: 'Resume' }));
    expect(await screen.findByText('Could not finish the action. Cannot resume yet: Sign in.')).toBeTruthy();
  });
});

describe('setup prompt', () => {
  /**
   * @req FR:reactor/board-page/prompt.dialog
   * @req FR:reactor/board-page/prompt.setup
   * @req FR:reactor/board-page/prompt.open
   * @req FR:reactor/sweep-driver/cloud.setup.prompt
   */
  it('opens from its notice, names the repo and what is missing, and Set up now opens Set up cloud for the repo', async () => {
    const { host, user } = await board({ notices: [PROMPT_NOTICE], prompts: [PROMPT], blocked: { reason: PROMPT.text, notice: PROMPT.id } });
    const l = await list(user);
    await user.click(within(within(l).getByRole('alert')).getByRole('button', { name: 'Set up cloud' }));
    const d = await dialog(PROMPT_NAME);
    expect(d).toHaveTextContent('1 PR is waiting. Set up cloud to run it.');
    expect([...d.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Trust the folder']);
    // The dialog opens in the layer beside the pane.
    expect(screen.getByTestId('layer-root').contains(d)).toBe(true);
    await user.click(within(d).getByRole('button', { name: 'Set up now', hidden: true }));
    await waitFor(() => expect(host.post).toHaveBeenCalledWith('/api/driver/prompts/setup%3Aacme%2Fapp', { choice: 'setup' }));
    await waitFor(() => expect(host.setupCloud).toHaveBeenCalledWith('acme/app'));
    // Set up cloud shows on top of the prompt, with the focus.
    expect(await dialog('Set up cloud sessions for Acme App')).toBeTruthy();
    expect(dialogNow(PROMPT_NAME)).toBeNull();
    await user.click(within(dialogNow('Set up cloud sessions for Acme App')!).getByRole('button', { name: 'Cancel', hidden: true }));
    await waitFor(() => expect(dialogNow('Set up cloud sessions for Acme App')).toBeNull());
  });

  /**
   * @req FR:reactor/board-page/prompt.dialog
   * @req FR:reactor/board-page/prompt.place
   */
  it('offers Run on this computer for this PR, this repo, this collection, and all repos, each with an icon, and says the effect', async () => {
    const { host, user } = await board({ notices: [PROMPT_NOTICE], prompts: [PROMPT] });
    const l = await list(user);
    await user.click(within(l).getByRole('button', { name: 'Set up cloud' }));
    const d = await dialog(PROMPT_NAME);
    await user.click(within(d).getByRole('button', { name: 'Run on this computer', hidden: true }));
    const items = await screen.findAllByRole('menuitem', { hidden: true });
    expect(items.map((i) => i.textContent)).toEqual(['This PR', 'This repo', 'This collection', 'All repos']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'This repo', hidden: true }));
    await waitFor(() => expect(host.post).toHaveBeenCalledWith('/api/driver/prompts/setup%3Aacme%2Fapp', { choice: 'local-repo' }));
    expect(await screen.findByText('Acme App runs on this computer now.')).toBeTruthy();
    await waitFor(() => expect(dialogNow(PROMPT_NAME)).toBeNull());
  });

  /** @req FR:reactor/board-page/prompt.open */
  it('opens once when a prompt holds a PR the owner just asked an AI action for on the board', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { s, user } = await board({});
    await user.click((await screen.findAllByRole('button', { name: /^Action/ }))[0]!);
    await user.click(await screen.findByRole('menuitem', { name: /^Review/ }));
    s.view = view({ notices: [PROMPT_NOTICE], prompts: [PROMPT] });
    await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
    const d = await dialog(PROMPT_NAME);
    await user.click(within(d).getByRole('button', { name: 'Not now', hidden: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
    expect(dialogNow(PROMPT_NAME)).toBeNull();
  }, 20_000);
});

describe('setup prompt layout', () => {
  const css = readFileSync(join(__dirname, '..', 'src', 'notify.css'), 'utf8');
  const rule = (sel: string) => { const i = css.indexOf(`${sel} {`); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };
  /** @req FR:reactor/board-page/prompt.dialog */
  it('keeps each button on one line, the actions across the row at its end, and the dialog compact, over the Fluent width', () => {
    expect(rule('.rx-prompt .fui-DialogActions .fui-Button, .rx-prompt .fui-DialogActions .fui-MenuButton')).toMatch(/white-space: nowrap/);
    expect(rule('.rx-prompt .fui-DialogActions')).toMatch(/grid-column: 1 \/ -1/);
    expect(rule('.rx-prompt .fui-DialogActions')).toMatch(/justify-content: flex-end/);
    expect(rule('.rx-prompt .fui-DialogActions')).toMatch(/flex-wrap: nowrap/);
    expect(rule('.fui-DialogSurface.rx-prompt')).toMatch(/max-width: 480px/);
  });
});
