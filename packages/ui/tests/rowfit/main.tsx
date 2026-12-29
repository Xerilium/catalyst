/** The board over a fake host with the fullest row of each kind, for the browser row tests. */
import { createRoot } from 'react-dom/client';
import { QueuePage, setupGenesis, type QueueHost } from '../../src';
import { LABEL_ACTION_KINDS, type GroupId, type QueueRow, type RowDetail } from '@xerilium/catalyst-queue/schema';

const at = '2026-12-13T11:56:00.000Z';
const full: RowDetail = { subject: 'Call every API with one version number, and reject a call with an old one', feature: 'api-core', type: 'feat', milestone: { name: 'Support plans' }, added: 900, deleted: 400, assignee: 'RolandKrummenacher', adopted: 'bot', updatedAt: at, wipAt: at, pending: { kind: 'sweep', at }, draftReview: true };
const mk = (n: number, group: GroupId, detail: Partial<RowDetail> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: 'Call every API with one version number, and reject a call with an old one', action: 'review', reason: '', minutes: 1, collection: 'Core', group, labelActions: [...LABEL_ACTION_KINDS], detail: { ...full, ...detail },
});
const rows: QueueRow[] = [
  mk(36, 'pending', { autopilot: true, queued: { sub: 'update', origin: 'asked', rank: 2, nextReason: 'request', why: 'starts at the next look', autopilot: true, approved: false } as never }),
  mk(37, 'pending', { queued: { sub: 'wip', origin: 'auto', autopilot: true, why: 'a very long cause that the whole group shares' } as never, wip: true }),
  mk(39, 'waiting-review', { waitingReview: 'Waiting on a required reviewer of the platform team' }),
  mk(40, 'decision', { ask: 'Which of the two ways should this take?', tag: 'Needs your pick now' }),
  mk(41, 'my-wip', { wip: true, wipNote: 'No run of Reactor and no agent session holds this label.' }),
  mk(42, 'live', { stalled: { reason: 'No push in 3 days' } as never }),
];
// The review row is the PR of the pane in `?pane`.
rows.push(mk(43, 'review', { wip: false, draftReview: false, pending: undefined, assignee: undefined, adopted: undefined, author: 'sam', mine: false }));
const list = { v: 1, at, user: 'me', rows, pendingLive: [], stalled: 0, hidden: 0, collections: ['Core'] };
const paneHost = {};
let state = { open: Object.fromEntries(['pending', 'pinned', 'waiting-review', 'decision', 'my-wip', 'live', 'grp-waiting', 'grp-needs-autopilot', 'waiting', 'wip'].map((g) => [g, true])), openV: 2 };
if (location.search.includes('pane')) {
  let push: (e: unknown) => void = () => undefined;
  const url = 'https://github.com/acme/app/pull/43';
  Object.assign(window, { commands: [] as unknown[] });
  Object.assign(state, { pane: { open: true, url, width: 700 } });
  Object.assign(paneHost, { command: (c: unknown) => (window as unknown as { commands: unknown[] }).commands.push(c), onState: (fn: typeof push) => { push = fn; setTimeout(() => push({ type: 'state', state: { url, title: '', loading: false, load: 'loaded', canBack: false, canForward: false } }), 100); return () => undefined; } });
}
const host = { ...(location.search.includes('pane') ? { pane: paneHost } : {}), queue: async () => list, subscribe: () => () => undefined, act: async () => undefined, open: () => undefined, state: async (next?: typeof state) => { if (next) state = next; return state; }, setAction: async () => undefined, setComment: async () => undefined } as unknown as QueueHost;

void setupGenesis().then(() => createRoot(document.getElementById('root')!).render(<QueuePage host={host} now={() => Date.parse('2026-12-13T12:00:00.000Z')} />));
