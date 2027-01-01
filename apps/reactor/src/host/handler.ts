/**
 * The host routes. A route writes to GitHub only for an owner action (an approval or a label), through one module, and no response carries a credential.
 */
import { FAILED } from '../failed';
import { BodyError, readJsonBody, sendJson } from './http';
import { handleFocus } from './focus-routes';
import { ackStore } from './acks';
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ActionError, readState, writeAtomic, type Actions } from './actions';
import { bannersFile, readBanners } from './banners';
import type { AccountApi } from './account';
import type { PolicyApi } from './policy';
import type { Store } from './store';
import type { PollView, QueueList } from '@xerilium/catalyst-queue/schema';
import type { Log } from './log';
import type { CatalystApi } from './catalyst';
import type { CommandsApi } from './commands';
import type { InstallApi, Pm } from './install';
import type { AutopilotApi } from './autopilot';
import { createFeedback, type Feedback } from './feedback';
import type { DriverRoutes } from './driver/routes';
import { anonymize, personalNames } from './anonymize';
import { isOn } from './driver/driver';
import type { History } from './history';
import { REFRESH_WAIT_MS } from './limits';

/** What to do with a branch an earlier run left. @req FR:reactor/app/host.install.branch */
const branchOf = (v: unknown): { branch?: 'reuse' | 'new' } => (v === 'reuse' || v === 'new' ? { branch: v } : {});
/** The package manager the owner picked; the install refuses a name it does not know. @req FR:reactor/app/host.install.pm */
/** What an upgrade does with the branch there: an older page sends `branch`. @req FR:reactor/app/host.upgrade.options */
const modeOf = (mode: unknown, branch: unknown): { mode?: 'reuse' | 'new' | 'reset' } => (mode === 'reuse' || mode === 'new' || mode === 'reset' ? { mode } : branchOf(branch).branch ? { mode: branchOf(branch).branch! } : {});
const pmOf = (v: unknown): { pm?: Pm } => (typeof v === 'string' && v ? { pm: v as Pm } : {});

/** What the action and state routes need; a host without it answers 404 on those routes. */
/** The step of the upgrade of one repo: what a spinner shows. @req FR:reactor/app/host.upgrade.progress */
export interface UpgradeProgress { repo: string; step: 'idle' | 'upgrading' | 'autopilot' | 'done' | 'failed'; number?: number; note?: string; at?: string }
const PROGRESS = new WeakMap<object, Map<string, UpgradeProgress>>();
const progressOf = (extras: object): Map<string, UpgradeProgress> => { let m = PROGRESS.get(extras); if (!m) { m = new Map(); PROGRESS.set(extras, m); } return m; };
/** Records each step of a repo; the last step stays until the next run begins. */
/** The link of a PR or an issue a step made, as the one detail of its note. */
const prItems = (x: unknown): { items?: string[] } => { const u = (x as { url?: unknown } | undefined)?.url; return typeof u === 'string' && u ? { items: [u] } : {}; };
const stepper = (extras: object, repo: string, number?: number) => (step: UpgradeProgress['step'], note?: string, n = number): void => {
  const k = repo.toLowerCase();
  progressOf(extras).set(k, { repo, step, ...(n ? { number: n } : {}), ...(note ? { note } : {}), at: new Date().toISOString() });
};

/** What tells one served list from another without reading its rows: the read time, the size, and the marks the store adds. */
const listKey = (l: QueueList): string => `${l.at}|${l.user}|${l.rows.length}|${(l as { stale?: boolean }).stale ? 1 : 0}|${JSON.stringify((l as { limited?: unknown }).limited ?? '')}`;
const queueMemo = new WeakMap<object, { list: string; rev: number; at: number; text: string; tag: string }>();

export interface Extras {
  /** Puts the work Reactor does or will do into Queued for AI, on each list the host serves. @req FR:reactor/queue/groups.pending.reactor */
  overlay?: (list: QueueList) => QueueList;
  /** A number that changes whenever the overlay may answer differently, so an unchanged list is not built and hashed again. @req NFR:reactor/queue-feed/perf.queue.rev */
  revision?: () => number;
  /** Writes each click and each non-AI step to History. @req FR:reactor/sweep-driver/context.history.complete */
  history?: History;
  /** After a Refresh read the list, the queue is rebuilt from it. @req FR:reactor/sweep-driver/queue.refresh */
  refreshQueue?: () => Promise<void>;
  /** After the owner refreshed one PR. @req FR:reactor/sweep-driver/merge.ready.refresh.one */
  retryMerge?: (key: string, before?: string) => void;
  rowPrint?: (key: string) => string;
  /** Creates the feedback issue. @req FR:reactor/app/host.feedback */
  feedback?: Feedback; /** Each repo's last and next check and the rate-limit budget. @req FR:reactor/github-connection/poll.view */ polling?: () => PollView; actions?: Actions; stateFile?: string; /** The banners file; defaults to `~/.xe/reactor/banners.json`. */ bannersFile?: string; /** The policy routes; a host without it answers 404 on them. */ policy?: PolicyApi; /** The account route; a host without it answers 404 on it. */ account?: AccountApi; /** The app log; a host without it answers 404 on the log routes. */ log?: Log; /** The Catalyst versions route; a host without it answers 404 on it. */ catalyst?: CatalystApi; /** The commands the owner has; a host without it answers 404 on the route. */ commands?: CommandsApi; /** The Catalyst install route; a host without it answers 404 on it. */ install?: InstallApi; /** The Autopilot route; a host without it answers 404 on it. */ autopilot?: AutopilotApi; /** The sweep driver routes; a host without it answers 404 on them. */ driver?: DriverRoutes; /** The first-run setup routes. @req FR:reactor/setup/first.@http */ setup?: DriverRoutes; /** The repos that moved or went. @req FR:reactor/github-connection/read.gone.readd */ repos?: import('./driver/routes').DriverRoutes; /** Reads one PR into the board, such as a PR an install opened. @req FR:reactor/app/host.install.refresh */ refreshPr?: (key: string) => Promise<boolean | void>; /** The check before the switch turns on. @req FR:reactor/sweep-driver/preflight.block */ preflight?: () => Promise<{ ok: boolean; checks: { id: string; ok: boolean; optional?: boolean; reason: string }[] }> }


/** The JSON body, or an error with a status when it is too big or not JSON. */
async function readBody(req: IncomingMessage): Promise<unknown> {
  try { return await readJsonBody(req); } catch (e) { if (e instanceof BodyError) throw new ActionError(e.status, e.message); throw e; }
}

/** `owner/repo#n` from the three path parts, or undefined. */
function prKey(parts: string[]): string | undefined {
  if (parts.length !== 3) return undefined;
  try {
    const [o, r, n] = parts.map(decodeURIComponent) as [string, string, string];
    // A safe name only, so a key never walks out of a folder. @req FR:reactor/sweep-driver/run.worktree.repo
    const safe = (x: string) => /^[A-Za-z0-9._-]+$/.test(x) && x !== '.' && x !== '..';
    return /^\d+$/.test(n) && safe(o) && safe(r) ? `${o}/${r}#${n}` : undefined;
  } catch { return undefined; }
}

const json = sendJson;

/**
 * True when Host (and Origin, if sent) name the host's own address. Stops DNS rebinding and cross-site reads.
 * @req FR:reactor/queue-feed/private.origin
 */
export function sameOrigin(req: IncomingMessage, own: (host: string) => boolean): boolean {
  if (!own(req.headers.host ?? '')) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return own(new URL(origin).host); } catch { return false; }
}

/**
 * Returns true when it handled the request.
 * @req FR:reactor/queue-feed/fresh.@http
 * @req FR:reactor/queue-feed/fresh.@http.queue
 * @req FR:reactor/queue-feed/fresh.@http.refresh
 * @req FR:reactor/queue-feed/fresh.@http.events
 * @req FR:reactor/queue-feed/fresh.@http.status
 * @req FR:reactor/queue-feed/fresh.output
 * @req FR:reactor/queue-feed/private.token
 * @req FR:reactor/queue-feed/fresh.events
 * @req FR:reactor/queue-feed/fresh.error
 * @req FR:reactor/queue-feed/private.write
 * @req FR:reactor/app/host.autopilot.@http
 * @req FR:reactor/actions/set.@http
 * @req FR:reactor/actions/set.@http.list
 * @req FR:reactor/actions/set.@http.put
 * @req FR:reactor/actions/set.@http.clear
 * @req FR:reactor/actions/comment.input
 * @req FR:reactor/actions/comment.@http
 * @req FR:reactor/queue-feed/fresh.@http.state
 * @req FR:reactor/queue-feed/fresh.log.@http
 * @req FR:reactor/queue-feed/fresh.@http.state.store
 * @req FR:reactor/queue-feed/banners
 * @req FR:reactor/queue-feed/banners.@http
 * @req FR:reactor/queue-feed/banners.store
 * @req FR:reactor/queue-feed/edit.@http
 * @req FR:reactor/queue-feed/edit.@http.get
 * @req FR:reactor/queue-feed/edit.@http.put
 * @req FR:reactor/queue-feed/edit.@http.search
 * @req FR:reactor/queue-feed/edit.keys.reject
 * @req FR:reactor/queue-feed/edit.search.private
 * @req FR:reactor/app/host.catalyst
 * @req FR:reactor/app/host.commands
 * @req FR:reactor/app/host.install
 * @req FR:reactor/sweep-driver/registry.private
 */
export async function handleApi(req: IncomingMessage, res: ServerResponse, store: Store, own: (host: string) => boolean, extras: Extras = {}): Promise<boolean> {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (!path.startsWith('/api/')) return false;
  if (!sameOrigin(req, own)) { json(res, 403, { message: 'Forbidden.' }); return true; }
  const method = req.method ?? 'GET';
  // The Focus routes sit behind the same check. @req FR:reactor/focus/agent.private
  // A body that is too big or not JSON is a 413 or a 400, never an empty write. @req FR:reactor/queue-feed/private.write
  try {
    if (path.startsWith('/api/focus') && await handleFocus(req, res, path)) return true;
    // The driver routes sit behind the origin check above. @req FR:reactor/sweep-driver/registry.private
    if (extras.repos && path.startsWith('/api/repos') && await extras.repos.handle(req, res, path)) return true;
    if (extras.setup && path.startsWith('/api/setup') && await extras.setup.handle(req, res, path)) return true;
    if (extras.driver && (path.startsWith('/api/driver') || path.startsWith('/api/decisions') || path.startsWith('/api/runs') || path.startsWith('/api/cloud') || path.startsWith('/api/chat') || path.startsWith('/api/tori') || path.startsWith('/api/agents')) && await extras.driver.handle(req, res, path)) return true;
  } catch (e) { if (e instanceof BodyError) { json(res, e.status, { message: e.message }); return true; } throw e; }

  if (path === '/api/queue') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    // The same list answers 304 with no body, so a change event that changed nothing for this view costs no bytes. @req NFR:reactor/queue-feed/perf.queue.etag
    try {
      const l = await store.get();
      // The same list at the same revision, a moment later, answers from the text built before: no overlay, no stringify, no hash. @req NFR:reactor/queue-feed/perf.queue.rev
      const rev = extras.revision?.();
      const memo = queueMemo.get(store);
      const hit = memo && rev !== undefined && memo.list === listKey(l) && memo.rev === rev && Date.now() - memo.at < 250 ? memo : undefined;
      const fresh = !!hit;
      const text = hit ? hit.text : JSON.stringify(extras.overlay ? extras.overlay(l) : l);
      const tag = hit ? hit.tag : `"${createHash('sha1').update(text).digest('base64url')}"`;
      if (!fresh && rev !== undefined) queueMemo.set(store, { list: listKey(l), rev, at: Date.now(), text, tag }); const head = { 'Cache-Control': 'no-cache', ETag: tag }; if (req.headers['if-none-match'] === tag) { res.writeHead(304, head).end(); } else { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...head }); res.end(text); } } catch (e) { json(res, 502, { message: e instanceof Error ? e.message : 'Read failed.' }); }
    return true;
  }
  if (path === '/api/refresh') {
    if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    const end = extras.history?.begin() ?? (() => undefined);
    // The PRs in view: one poll of their repos, then the changed PRs in view first. @req FR:reactor/queue-feed/fresh.@http.refresh.view
    const body = (await readBody(req).catch(() => undefined)) as { view?: unknown; milestones?: unknown } | undefined;
    const view = body?.view;
    // @req FR:reactor/queue-feed/fresh.@http.refresh.view
    const milestones = Array.isArray(body?.milestones) ? body.milestones.filter((m): m is string => typeof m === 'string' && m.length > 0 && m.length <= 200).slice(0, 10) : [];
    const keys = Array.isArray(view) ? view.filter((k): k is string => typeof k === 'string' && /^[\w.-]+\/[\w.-]+#\d+$/.test(k)) : undefined;
    try { const r = await store.refreshed(keys?.length ? keys : undefined, ...(milestones.length ? [milestones] : [])); await extras.refreshQueue?.().catch(() => undefined); end(); extras.history?.record({ key: 'refresh', kind: 'action', action: 'refresh', what: 'Refresh', outcome: 'done' }); json(res, 200, r); } catch (e) {
      end();
      extras.history?.record({ key: 'refresh', kind: 'action', action: 'refresh', what: 'Refresh', outcome: 'failed', cause: e instanceof Error ? e.message : 'Read failed.' });
      const reset = (e as { resetAt?: unknown }).resetAt;
      json(res, 502, { message: e instanceof Error ? e.message : 'Read failed.', ...(reset instanceof Date ? { resetAt: reset.toISOString() } : {}) });
    }
    return true;
  }
  // Details made safe for a bug report: no personal paths, names, emails, or tokens. @req FR:reactor/app/host.report.anonymize
  if (path === '/api/anonymize') {
    if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    const text = ((await readBody(req).catch(() => undefined)) as { text?: unknown } | undefined)?.text;
    json(res, 200, { text: anonymize(typeof text === 'string' ? text : '', personalNames()) });
    return true;
  }
  if ((path === '/api/log/reveal' || path === '/api/log/open') && extras.log) {
    if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    if (path === '/api/log/open') extras.log.open(); else extras.log.reveal();
    res.writeHead(204).end();
    return true;
  }
  if (path === '/api/polling' && extras.polling) {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    json(res, 200, extras.polling());
    return true;
  }
  if (path === '/api/status') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    json(res, 200, store.status());
    return true;
  }
  if (path === '/api/events') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': ready\n\n');
    const off = store.subscribe(() => res.write('event: change\ndata: {}\n\n'));
    req.on('close', off);
    return true;
  }
  if (path === '/api/banners') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    json(res, 200, readBanners(extras.bannersFile ?? bannersFile()));
    return true;
  }
  if (path === '/api/account' && extras.account) {
    try {
      if (method === 'GET') json(res, 200, await extras.account.get());
      else if (method === 'PUT') json(res, 200, await extras.account.pick((await readBody(req) as { source?: unknown } | undefined)?.source));
      else json(res, 405, { message: 'Method not allowed.' });
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  if (path === '/api/catalyst' && extras.catalyst) {
    try {
      if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
      const repos = (new URL(req.url ?? '', 'http://x').searchParams.get('repos') ?? '').split(',').filter(Boolean);
      json(res, 200, await extras.catalyst.get(repos));
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  // @req FR:reactor/app/host.install.pm
  if (path === '/api/catalyst/pm' && extras.catalyst?.pm) {
    try {
      if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
      json(res, 200, await extras.catalyst.pm(new URL(req.url ?? '', 'http://x').searchParams.get('repo') ?? ''));
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  if (path === '/api/commands' && extras.commands) {
    if (method !== 'GET') json(res, 405, { message: 'Method not allowed.' });
    else json(res, 200, extras.commands.list((new URL(req.url ?? '', 'http://x').searchParams.get('repos') ?? '').split(',').filter(Boolean)));
    return true;
  }
  /**
   * Reads the PR of an install or an upgrade into the board, and waits for the read, so the page opens it inside Reactor and the board shows it.
   * `listed` is false when the read fails, takes too long, or leaves the PR off the board; the page then opens the link as a plain page.
   * @req FR:reactor/app/host.install.refresh
   */
  const landed = async <T extends { number: number; url: string }>(repo: string, pr: T): Promise<T & { key: string; listed: boolean }> => {
    const key = `${repo}#${pr.number}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listed = extras.refreshPr ? await Promise.race([
      extras.refreshPr(key).then((on) => on !== false, () => false),
      new Promise<boolean>((ok) => { timer = setTimeout(() => ok(false), REFRESH_WAIT_MS); timer.unref?.(); }),
    ]).finally(() => clearTimeout(timer)) : false;
    return { ...pr, key, listed };
  };
  /** A refusal for an open PR names it, read into the board as well. @req FR:reactor/app/host.install.branch */
  const refused = async (repo: string, e: ActionError): Promise<Record<string, unknown>> => {
    const pr = e.detail.pr as { number?: unknown; url?: unknown } | undefined;
    return typeof pr?.number === 'number' && typeof pr.url === 'string' ? { ...e.detail, pr: await landed(repo, { number: pr.number, url: pr.url }) } : e.detail;
  };
  /**
   * Reads one repo again: its Catalyst config, install branch, and install PR. An open install PR is read into the board too.
   * @req FR:reactor/app/host.catalyst.refresh
   */
  if (path === '/api/catalyst/refresh' && extras.catalyst?.refresh) {
    try {
      if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
      const repo = String(((await readBody(req) ?? {}) as { repo?: unknown }).repo ?? '');
      const v = await extras.catalyst.refresh(repo);
      const pr = v.installPr?.state === 'open' ? await landed(repo, v.installPr) : v.installPr;
      json(res, 200, { ...v, ...(pr ? { installPr: pr } : {}) });
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  if (path === '/api/catalyst/install' && extras.install) {
    let repo = '';
    try {
      if (method === 'GET') { json(res, 200, await extras.install.can()); return true; }
      if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
      const b = (await readBody(req) ?? {}) as { repo?: unknown; platform?: unknown; setup?: unknown; labels?: unknown; branch?: unknown; pm?: unknown };
      const platform = Array.isArray(b.platform) ? b.platform.filter((p): p is string => typeof p === 'string') : undefined;
      repo = typeof b.repo === 'string' ? b.repo : '';
      const done = await landed(repo, await extras.install.install({ repo, ...(platform ? { platform } : {}), ...(typeof b.setup === 'string' ? { setup: b.setup } : {}), ...(typeof b.labels === 'boolean' ? { labels: b.labels } : {}), ...branchOf(b.branch), ...pmOf(b.pm) }));
      extras.history?.record({ key: repo, kind: 'check', action: 'install', what: 'Install PR', outcome: 'done', ...prItems(done) });
      json(res, 200, done);
    } catch (e) {
      if (repo) extras.history?.record({ key: repo, kind: 'check', action: 'install', what: 'Install PR', outcome: 'failed', cause: e instanceof Error ? e.message : FAILED });
      // The details, the code, and an open pull request go with the message. @req FR:reactor/app/host.install.error
      if (e instanceof ActionError) json(res, e.status, { message: e.message, ...await refused(repo, e) });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  // Cloud sessions take no model or effort: `claude --help` lists `--model` and `--effort` for a local session only. @req FR:reactor/sweep-driver/settings.card.model.cloud
  if (path === '/api/ai-settings') {
    if (method !== 'GET') json(res, 405, { message: 'Method not allowed.' });
    else json(res, 200, { cloud: false, note: 'Cloud runs use their own model and effort.' });
    return true;
  }
  // @req FR:reactor/app/host.upgrade.check
  if (path === '/api/catalyst/upgrade-check' && extras.catalyst?.upgradeCheck) {
    try {
      if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
      json(res, 200, await extras.catalyst.upgradeCheck(new URL(req.url ?? '', 'http://x').searchParams.get('repo') ?? ''));
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  // @req FR:reactor/app/host.feedback
  if (path === '/api/feedback') {
    if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    try {
      const b = (await readBody(req) ?? {}) as { title?: unknown; body?: unknown };
      const made = await (extras.feedback ?? createFeedback())({ title: typeof b.title === 'string' ? b.title : '', body: typeof b.body === 'string' ? b.body : '' });
      extras.history?.record({ key: 'feedback', kind: 'action', action: 'feedback', what: 'Feedback issue created', outcome: 'done', ...prItems(made) });
      json(res, 200, made);
    } catch (e) { extras.history?.record({ key: 'feedback', kind: 'action', action: 'feedback', what: 'Feedback issue', outcome: 'failed', cause: e instanceof Error ? e.message : 'Reactor could not create the issue.' }); json(res, 502, { message: e instanceof Error ? e.message : 'Reactor could not create the issue.' }); }
    return true;
  }
  // The step of the upgrade of a repo, for a spinner. @req FR:reactor/app/host.upgrade.progress
  if (path === '/api/catalyst/progress') {
    if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    const repo = new URL(req.url ?? '', 'http://x').searchParams.get('repo') ?? '';
    json(res, 200, progressOf(extras).get(repo.toLowerCase()) ?? { repo, step: 'idle' });
    return true;
  }
  // @req FR:reactor/app/host.upgrade.autopilot
  if (path === '/api/catalyst/autopilot' && extras.autopilot) {
    try {
      if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
      const b = (await readBody(req) ?? {}) as { repo?: unknown; number?: unknown };
      const arepo = typeof b.repo === 'string' ? b.repo : '';
      const anum = typeof b.number === 'number' ? b.number : 0;
      const track = stepper(extras, arepo, anum);
      track('autopilot');
      const r = await extras.autopilot.attach(arepo, anum).catch((e: unknown) => { track('failed', e instanceof Error ? e.message : undefined); extras.history?.record({ key: `${arepo}#${anum}`, kind: 'action', action: 'autopilot', what: "Couldn't turn on Autopilot", outcome: 'failed', cause: e instanceof Error ? e.message : undefined }); throw e; });
      if (!r.added) { track('failed', r.note); extras.history?.record({ key: `${arepo}#${anum}`, kind: 'action', action: 'autopilot', what: "Couldn't turn on Autopilot", outcome: 'failed', cause: r.note }); throw new ActionError(409, r.note ?? 'Reactor could not turn on Autopilot.'); }
      track('done');
      extras.history?.record({ key: `${arepo}#${anum}`, kind: 'action', action: 'autopilot', what: 'Turned on Autopilot', outcome: 'done' });
      json(res, 200, r);
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  // @req FR:reactor/app/host.upgrade
  if (path === '/api/catalyst/upgrade' && extras.install) {
    let repo = '';
    try {
      if (method === 'GET') { json(res, 200, await extras.install.can()); return true; }
      if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
      const b = (await readBody(req) ?? {}) as { repo?: unknown; version?: unknown; branch?: unknown; mode?: unknown; autopilot?: unknown; pm?: unknown };
      repo = typeof b.repo === 'string' ? b.repo : '';
      const track = stepper(extras, repo);
      track('upgrading');
      const pr = await landed(repo, await extras.install.upgrade({ repo, version: typeof b.version === 'string' ? b.version : '', ...modeOf(b.mode, b.branch), ...pmOf(b.pm) }));
      // The label goes on after the PR opens; a repo with no label says so, and the PR stays open. @req FR:reactor/app/host.upgrade.autopilot
      if (b.autopilot === true && extras.autopilot) track('autopilot', undefined, pr.number);
      const ap = b.autopilot === true && extras.autopilot ? await extras.autopilot.attach(repo, pr.number).catch((e: unknown) => ({ added: false, label: '', note: e instanceof Error ? e.message : 'Reactor could not turn on Autopilot.' })) : undefined;
      track(ap && !ap.added ? 'failed' : 'done', ap && !ap.added ? ap.note : undefined, pr.number);
      extras.history?.record({ key: repo, kind: 'check', action: 'upgrade', what: 'Upgrade PR', outcome: 'done', ...prItems(pr), ...(ap && !ap.added && ap.note ? { items: [ap.note] } : {}) });
      json(res, 200, ap ? { ...pr, autopilot: ap } : pr);
    } catch (e) {
      stepper(extras, repo)('failed', e instanceof Error ? e.message : undefined);
      if (repo) extras.history?.record({ key: repo, kind: 'check', action: 'upgrade', what: 'Upgrade PR', outcome: 'failed', cause: e instanceof Error ? e.message : FAILED });
      if (e instanceof ActionError) json(res, e.status, { message: e.message, ...await refused(repo, e) });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  const { policy } = extras;
  if ((path === '/api/policy' || path === '/api/policy/search') && policy) {
    try {
      if (path === '/api/policy/search') {
        if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
        json(res, 200, await policy.search(new URL(req.url ?? '', 'http://x').searchParams.get('q') ?? ''));
      } else if (method === 'GET') json(res, 200, policy.get());
      else if (method === 'PUT') {
        const body = await readBody(req);
        // The switch does not turn on while a run cannot work. @req FR:reactor/sweep-driver/preflight.block
        const on = !!body && typeof body === 'object' && isOn({ 'queue.agent.auto': String((body as Record<string, unknown>)['queue.agent.auto'] ?? '') });
        if (on && extras.preflight) {
          const p = await extras.preflight();
          if (!p.ok) throw new ActionError(409, `Auto-sweep cannot turn on yet: ${p.checks.filter((c) => !c.ok && !c.optional).map((c) => c.reason).join(' ')}`);
        }
        json(res, 200, policy.put(body));
      }
      else json(res, 405, { message: 'Method not allowed.' });
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  if (path === '/api/autopilot' && extras.autopilot) {
    try {
      if (method === 'GET') json(res, 200, await extras.autopilot.get((new URL(req.url ?? '', 'http://x').searchParams.get('repos') ?? '').split(',').filter(Boolean)));
      else if (method === 'POST') { const b = (await readBody(req) ?? {}) as { repo?: unknown }; json(res, 200, await extras.autopilot.enable(typeof b.repo === 'string' ? b.repo : '')); }
      else json(res, 405, { message: 'Method not allowed.' });
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  // The owner saw an ack: it leaves the row. @req FR:reactor/sweep-driver/ack.row
  const ackKey = path.match(/^\/api\/acks\/(.+)$/);
  if (ackKey) {
    const key = prKey(ackKey[1]!.split('/'));
    if (!key) { json(res, 404, { message: 'Not found.' }); return true; }
    if (method !== 'DELETE') { json(res, 405, { message: 'Method not allowed.' }); return true; }
    ackStore().clear(key);
    await store.relist();
    res.writeHead(204).end();
    return true;
  }
  const { actions } = extras;
  // The people a PR of a repo can be handed to. @req FR:reactor/actions/assign.pick
  if (path === '/api/collaborators' && actions && method === 'GET') {
    try { json(res, 200, { people: await actions.collaborators(new URL(req.url ?? '', 'http://x').searchParams.get('repo') ?? '') }); } catch (e) { json(res, e instanceof ActionError ? e.status : 500, { message: e instanceof Error ? e.message : 'Could not read the people.' }); }
    return true;
  }
  // The milestones of a repo, the milestone of a PR, and the PRs that wait on it. @req FR:reactor/actions/milestone.@http @req FR:reactor/actions/blocks.@http
  const edit = path.match(/^\/api\/(milestone|blocks|blocked-by)\/(.+)$/);
  if ((edit || path === '/api/milestones') && actions?.milestones && actions.setMilestone && actions.blockChoices && actions.setBlocks) {
    try {
      if (!edit) {
        if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
        json(res, 200, { milestones: await actions.milestones(new URL(req.url ?? '', 'http://x').searchParams.get('repo') ?? '') });
        return true;
      }
      const key = prKey(edit[2]!.split('/'));
      if (!key) { json(res, 404, { message: 'Not found.' }); return true; }
      const way = edit[1] === 'blocked-by' ? 'blockedBy' as const : 'blocks' as const;
      if (edit[1] !== 'milestone' && method === 'GET') json(res, 200, await actions.blockChoices(key, way));
      else if (method === 'PUT') {
        const body = await readBody(req);
        // A save that fails in part changed some rows, so the list is read again either way.
        try { json(res, 200, edit[1] === 'milestone' ? await actions.setMilestone(key, body) : await actions.setBlocks(key, body, way)); } finally { await store.relist(); }
      } else json(res, 405, { message: 'Method not allowed.' });
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 500, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  const sub = path.match(/^\/api\/(actions|comments)\/(.+)$/);
  if ((sub || path === '/api/actions') && actions) {
    try {
      if (path === '/api/actions') {
        if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
        json(res, 200, actions.get());
        return true;
      }
      const key = prKey((sub?.[2] ?? '').split('/'));
      if (!sub || !key) { json(res, 404, { message: 'Not found.' }); return true; }
      const kind = sub[1];
      if (method === 'PUT') {
        const body = await readBody(req);
        // An action acts before the host answers; the answer says what happened. @req FR:reactor/actions/set.result
        const refreshed = kind === 'actions' && (body as { kind?: unknown } | undefined)?.kind === 'refresh';
        const before = refreshed ? extras.rowPrint?.(key) : undefined;
        // A request of the page is a click of the owner; Reactor's own reads call the action directly. @req FR:reactor/actions/refresh.threads
        const done = kind === 'actions' ? await actions.act(key, refreshed ? { kind: 'refresh', clicked: true } : body) : actions.setComment(key, body);
        await store.relist();
        if (refreshed) extras.retryMerge?.(key, before);
        json(res, 200, done);
      } else if (method === 'DELETE') {
        if (kind === 'actions') actions.clearAction(key); else actions.clearComment(key);
        await store.relist();
        res.writeHead(204).end();
      } else json(res, 405, { message: 'Method not allowed.' });
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message, ...e.detail });
      else json(res, 500, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  if (path === '/api/state' && extras.stateFile) {
    const f = extras.stateFile;
    try {
      if (method === 'GET') json(res, 200, readState(f));
      else if (method === 'PUT') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ActionError(400, 'The state must be an object.');
        writeAtomic(f, body);
        res.writeHead(204).end();
      } else json(res, 405, { message: 'Method not allowed.' });
    } catch (e) {
      if (e instanceof ActionError) json(res, e.status, { message: e.message });
      else json(res, 500, { message: e instanceof Error ? e.message : FAILED });
    }
    return true;
  }
  json(res, 404, { message: 'Not found.' });
  return true;
}
