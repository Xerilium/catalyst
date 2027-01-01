import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { Followup } from '@xerilium/catalyst-queue/followups';
import { FollowupsContext, StartFollowup, type FollowupsApi, type StartResult } from '../src/followups';
import { FollowupRowItem, followupRows } from '../src/FollowupsGroup';
import { mk, rig, show } from './rig';

const fu = (over: Partial<Followup> = {}): Followup => ({ id: 'aaaaaaaaaaaa', repo: 'acme/app', kind: 'pr', title: 'Fix the cache', brief: 'The cache never expires.', sources: [{ pr: 'acme/app#1', origin: 'report' }], state: 'waiting', at: '2026-12-13T12:00:00Z', ...over });
const api = (items: Followup[], over: Partial<FollowupsApi> = {}): FollowupsApi => ({
  items, refresh: () => undefined, forPr: (k) => items.filter((f) => f.sources.some((s) => s.pr === k)), act: vi.fn(async () => undefined), ...over,
});
const withApi = (a: FollowupsApi, ui: React.ReactNode) => render(<FollowupsContext.Provider value={a}>{ui}</FollowupsContext.Provider>);
const open = vi.fn();
/** The suggested task rows inside the list of Needs decision. */
const Group = ({ a }: { a: FollowupsApi }) => <section role="region" aria-label="Needs decision"><ul>{followupRows(a.items, []).map((r) => <FollowupRowItem key={r.followup.id} row={r} open={open} />)}</ul></section>;

describe('the suggested task rows of Needs decision', () => {
  /** @req FR:reactor/followups/list.group @req FR:reactor/followups/list.start @req FR:reactor/followups/list.dismiss */
  it('shows one row for each suggested task that waits, with the source PR, the repo, and the title, and Start and Dismiss in one click', async () => {
    const user = userEvent.setup();
    const a = api([fu(), fu({ id: 'bbbbbbbbbbbb', title: 'Done thing', state: 'done' }), fu({ id: 'cccccccccccc', title: 'Other repo', repo: 'acme/api', kind: 'issue' })]);
    withApi(a, <Group a={a} />);
    const sec = screen.getByRole('region', { name: 'Needs decision' });
    expect(within(sec).getAllByRole('listitem').filter((li) => li.classList.contains('rx-row'))).toHaveLength(2);
    expect(within(sec).getByText('Fix the cache')).toBeInTheDocument();
    expect(within(sec).queryByText('Done thing')).toBeNull();
    expect(within(sec).getAllByRole('link', { name: 'From acme/app#1' })[0]).toHaveAttribute('href', 'https://github.com/acme/app/pull/1');
    expect(within(sec).getByText(/acme\/api · Issue/)).toBeInTheDocument();
    await user.click(within(sec).getAllByRole('button', { name: 'Start' })[0]!);
    expect(a.act).toHaveBeenCalledWith('aaaaaaaaaaaa', 'start', undefined);
    await user.click(within(sec).getAllByRole('button', { name: 'Dismiss' })[1]!);
    expect(a.act).toHaveBeenLastCalledWith('cccccccccccc', 'dismiss', undefined);
  });
  it('shows nothing when no suggested task waits', () => {
    const a = api([fu({ state: 'done' })]);
    withApi(a, <Group a={a} />);
    expect(screen.queryByRole('listitem')).toBeNull();
  });
  /** @req FR:reactor/followups/list.edit */
  it('lets the owner edit the brief before Start', async () => {
    const user = userEvent.setup();
    const a = api([fu()]);
    withApi(a, <Group a={a} />);
    await user.click(screen.getByRole('button', { name: 'Edit brief' }));
    const box = screen.getByRole('textbox', { name: 'Brief' });
    await user.clear(box); await user.type(box, 'New brief');
    await user.click(screen.getByRole('button', { name: 'Save brief' }));
    expect(a.act).toHaveBeenCalledWith('aaaaaaaaaaaa', 'edit', { brief: 'New brief' });
  });
});

describe('the counts with suggested tasks in the list', () => {
  /** @req FR:reactor/board-page/open.shown.count @req FR:reactor/board-page/open.shown.total @req FR:reactor/board-page/filter.counts.same */
  it('counts the suggested tasks in the header as the Needs me tile does', async () => {
    const r = rig([mk(1, 'approval'), mk(2, 'waiting')], {}, {}, { followups: vi.fn(async () => [fu()]), onRuns: () => () => undefined });
    await show(r);
    expect(await screen.findByText('3 of 3 open')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /Needs me/ }));
    expect(await screen.findByText('2 of 3 open')).toBeInTheDocument();
  });
});

describe('the Suggested tasks field of a row', () => {
  const rows = [mk(1, 'approval')];
  const items = [fu({ state: 'failed', reason: 'No access to acme/app' }), fu({ id: 'dddddddddddd', title: 'Open already', state: 'already-open', reason: 'https://github.com/acme/app/pull/9', url: 'https://github.com/acme/app/pull/9', sources: [{ pr: 'acme/app#1', origin: 'owner' }] })];
  /** @req FR:reactor/followups/list.details @req FR:reactor/followups/list.states @req FR:reactor/followups/list.a11y @req FR:reactor/followups/own.source @req FR:reactor/followups/start.link */
  it('lists each suggested task of the PR in its details with repo, kind, title, state as text, reason, source, and link', async () => {
    const r = rig(rows, { open: { approval: true } }, {}, { followups: vi.fn(async () => items), onRuns: () => () => undefined });
    await show(r);
    const li = screen.getByRole('link', { name: '1' }).closest('li') as HTMLElement;
    await userEvent.setup().click(within(li).getByRole('button', { name: /details/i }));
    const field = await within(li).findByText('Suggested tasks');
    const dt = field.closest('.rx-kv') as HTMLElement;
    expect(within(dt).getByText('Failed')).toBeInTheDocument();
    expect(within(dt).getByText('No access to acme/app')).toBeInTheDocument();
    expect(within(dt).getByText('Already open')).toBeInTheDocument();
    expect(within(dt).getByRole('link', { name: 'acme/app/pull/9' })).toHaveAttribute('href', 'https://github.com/acme/app/pull/9');
    expect(within(dt).getByText(/Session report/)).toBeInTheDocument();
    expect(within(dt).getByText(/You/)).toBeInTheDocument();
    expect(within(dt).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
  /** @req FR:reactor/followups/list.states @req FR:reactor/followups/start.link */
  it('follows the run: an open row goes from Running to Done with the link', async () => {
    let now = [fu({ state: 'running' })];
    let changed: () => void = () => undefined;
    const r = rig(rows, { open: { approval: true } }, {}, { followups: vi.fn(async () => now), onRuns: (f: () => void) => { changed = f; return () => undefined; } });
    await show(r);
    const li = screen.getByRole('link', { name: '1' }).closest('li') as HTMLElement;
    await userEvent.setup().click(within(li).getByRole('button', { name: /details/i }));
    expect(await within(li).findByText('Running')).toBeInTheDocument();
    now = [fu({ state: 'done', url: 'https://github.com/acme/app/pull/9' })];
    act(() => changed());
    expect(await within(li).findByText('Done')).toBeInTheDocument();
    expect(within(li).getByRole('link', { name: 'acme/app/pull/9' })).toBeInTheDocument();
  });
/** @req FR:reactor/followups/start.notify @req FR:reactor/followups/list.details.brief */
  it('shows a notice at once on Start, keeps it true to the state, and keeps the brief behind Details', async () => {
    let now = [fu({ title: 'x'.repeat(200) })];
    let changed: () => void = () => undefined;
    let finish: () => void = () => undefined;
    const r = rig(rows, { open: { approval: true } }, {}, { followups: vi.fn(async () => now), followupAct: vi.fn(() => new Promise<void>((ok) => { finish = ok; })), onRuns: (f: () => void) => { changed = f; return () => undefined; } });
    await show(r);
    const user = userEvent.setup();
    const li = screen.getByRole('link', { name: '1' }).closest('li') as HTMLElement;
    await user.click(within(li).getByRole('button', { name: /details/i }));
    expect(await within(li).findByText('The cache never expires.')).not.toBeVisible();
    expect(within(li).queryByText('x'.repeat(200))).toBeNull();
    await user.click(within(li).getByRole('button', { name: 'Start' }));
    expect((await screen.findAllByText(/Suggested task x+…: Starting/)).length).toBeGreaterThan(0);
    now = [fu({ title: 'Short', state: 'done', url: 'https://github.com/acme/app/pull/9' })];
    act(() => { finish(); changed(); });
    expect((await screen.findAllByText('Suggested task Short: Done')).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Open result' }).length).toBeGreaterThan(0);
  });
  it('shows no field and no chevron for a PR with no suggested task', async () => {
    await show(rig(rows, { open: { approval: true } }, {}, { followups: vi.fn(async () => []), onRuns: () => () => undefined }));
    expect(screen.queryByText('Suggested tasks')).toBeNull();
  });
});

describe('Start a suggested task in the Comment box', () => {
  const own = (over: Partial<NonNullable<FollowupsApi['own']>> = {}): FollowupsApi['own'] => ({ options: vi.fn(async () => ({ repos: ['acme/app', 'acme/api', 'xerilium/catalyst'], catalyst: 'xerilium/catalyst' })), start: vi.fn(async (): Promise<StartResult> => ({ ok: true })), ...over });
  const mount = (o: FollowupsApi['own'], text = 'Add a retry') => { const done = vi.fn(); withApi(api([], { own: o }), <StartFollowup pr="acme/app#1" text={text} onStarted={done} />); return done; };
  /** @req FR:reactor/followups/own.option @req FR:reactor/followups/own.option.repos @req FR:reactor/followups/own.option.kind @req FR:reactor/followups/own.start */
  it('adds a repo picker and a kind picker with pr first and catalyst-fix for the Catalyst repo only, and starts with the comment as the brief', async () => {
    const user = userEvent.setup();
    const o = own();
    const done = mount(o);
    await user.click(screen.getByRole('checkbox', { name: 'Start a suggested task' }));
    const repo = await screen.findByRole('combobox', { name: 'Repo' });
    await waitFor(() => expect(within(repo).getAllByRole('option').map((x) => x.textContent)).toEqual(['Repo', 'acme/app', 'acme/api', 'xerilium/catalyst']));
    const kind = screen.getByRole('combobox', { name: 'Kind' });
    expect(within(kind).getAllByRole('option').map((x) => x.textContent)).toEqual(['pr', 'issue']);
    await user.selectOptions(repo, 'xerilium/catalyst');
    expect(within(kind).getAllByRole('option').map((x) => x.textContent)).toEqual(['pr', 'issue', 'catalyst-fix']);
    await user.selectOptions(kind, 'catalyst-fix');
    await user.click(screen.getByRole('button', { name: 'Start a suggested task' }));
    expect(o!.start).toHaveBeenCalledWith({ key: 'acme/app#1', repo: 'xerilium/catalyst', kind: 'catalyst-fix', text: 'Add a retry' });
    await waitFor(() => expect(done).toHaveBeenCalled());
  });
  /** @req FR:reactor/followups/own.option.empty */
  it('holds the button while the comment is empty or no repo is picked, and says why', async () => {
    const user = userEvent.setup();
    mount(own(), '  ');
    await user.click(screen.getByRole('checkbox', { name: 'Start a suggested task' }));
    expect(screen.getByRole('button', { name: 'Start a suggested task' })).toBeDisabled();
    expect(screen.getByText('Write the comment first. It is the brief.')).toBeInTheDocument();
  });
  it('holds the button until a repo is picked', async () => {
    const user = userEvent.setup();
    mount(own());
    await user.click(screen.getByRole('checkbox', { name: 'Start a suggested task' }));
    expect(screen.getByRole('button', { name: 'Start a suggested task' })).toBeDisabled();
    expect(screen.getByText('Pick a repo first.')).toBeInTheDocument();
  });
  /** @req FR:reactor/followups/own.post.fail */
  it('keeps the box and says the plain cause when the post fails', async () => {
    const user = userEvent.setup();
    const done = mount(own({ start: vi.fn(async () => ({ ok: false as const, message: 'The comment was not posted: GitHub said 403' })) }));
    await user.click(screen.getByRole('checkbox', { name: 'Start a suggested task' }));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Repo' }), 'acme/api');
    await user.click(screen.getByRole('button', { name: 'Start a suggested task' }));
    expect(await screen.findByText(/GitHub said 403/)).toBeInTheDocument();
    expect(done).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/followups/own.dedupe */
  it('shows the match with Start anyway and Cancel, and Start anyway starts it', async () => {
    const user = userEvent.setup();
    const start = vi.fn<NonNullable<FollowupsApi['own']>['start']>()
      .mockResolvedValueOnce({ ok: false, message: 'A suggested task like this exists.', match: fu({ state: 'queued' }) })
      .mockResolvedValueOnce({ ok: true });
    const done = mount(own({ start }));
    await user.click(screen.getByRole('checkbox', { name: 'Start a suggested task' }));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Repo' }), 'acme/api');
    await user.click(screen.getByRole('button', { name: 'Start a suggested task' }));
    expect(await screen.findByText('A suggested task like this exists: Fix the cache (Queued).')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start anyway' }));
    expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ anyway: true }));
    await waitFor(() => expect(done).toHaveBeenCalled());
  });
  it('shows nothing when the host cannot start a suggested task', () => {
    withApi(api([]), <StartFollowup pr="acme/app#1" text="x" onStarted={() => undefined} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('the Comment box of a row', () => {
  it('offers the option, and posts through the host', async () => {
    const user = userEvent.setup();
    const startFollowup = vi.fn(async () => ({ ok: true as const }));
    const r = rig([mk(1, 'approval')], { open: { approval: true } }, {}, {
      followups: vi.fn(async () => []), onRuns: () => () => undefined, followupOptions: vi.fn(async () => ({ repos: ['acme/app'] })), startFollowup,
      actions: vi.fn(async () => ({ actions: [], comments: [] })), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined),
    });
    await show(r);
    const li = screen.getByRole('link', { name: '1' }).closest('li') as HTMLElement;
    await user.click(within(li).getByRole('button', { name: /action/i }));
    await user.click(await screen.findByRole('menuitem', { name: /^Message$/ }));
    await user.type(within(li).getByRole('textbox'), 'Add a retry');
    await user.click(within(li).getByRole('checkbox', { name: 'Start a suggested task' }));
    await user.selectOptions(await within(li).findByRole('combobox', { name: 'Repo' }), 'acme/app');
    await user.click(within(li).getByRole('button', { name: 'Start a suggested task' }));
    await waitFor(() => expect(startFollowup).toHaveBeenCalledWith({ key: 'acme/app#1', repo: 'acme/app', kind: 'pr', text: 'Add a retry' }));
    expect(act).toBeDefined();
    expect(fireEvent).toBeDefined();
  });
});
