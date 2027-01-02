/**
 * The page's host over the local HTTP routes. The shell bridge opens links when there is one.
 */
import { FAILED } from '../failed';
import type { ActResult, ActionKind, Banner, PageState, PollView, RefreshResult, SavedActions } from '@xerilium/catalyst-queue/schema';
import type { FocusCommand } from '@xerilium/catalyst-queue/focus';
import type { PrLink } from '@xerilium/catalyst-queue/prLink';
import { detectPlatform, type AccountView, type GoneView, type AutopilotView, type CatalystPr, type UpgradeCheck, type CatalystView, type RepoCatalyst, type PmView, type CloudSetupEvent, type CloudSetupState, type CloudView, type CommandsView, type DriverView, type RepoCloudCheck, type Preflight, type Run, type Usage, type Verification, type OpenOptions, type PaneCommand, type PaneEvent, type PaneHost, type Platform, type PolicyView, type QueueHost, type SetupId, type SetupOptionId, type SetupView, type ShellCommand } from '@xerilium/catalyst-ui';
import { ApiError, ChatFail, type ChatEvent, type ChatNext, type ChatPresence, type ChatView, type AgentInfo } from '@xerilium/catalyst-ui';
import { CATALYST_VERSION } from '../version';
import { createKeyQueue, createStreams } from './streams';

/** One event stream per address for the whole page, so open streams never take every connection to the host. */
const listen = createStreams((url) => new EventSource(url) as never);
/** The keys of the terminal panel, one request at a time. @req FR:reactor/sweep-driver/cloud.setup.terminal.keys */
const sendSetupKeys = createKeyQueue((id, data) => fetch('/api/setup/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, data }) }));
const sendKeys = createKeyQueue((repo, data) => fetch('/api/cloud/setup/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo, data }) }));

/** What the page asks the host to do. */
export type ReactorAction = { type: 'refresh'; /** The PRs in view as `owner/repo#n`; with none, the whole board. */ view?: string[]; /** The milestones selected in that view. */ milestones?: string[] };

/** The host the page gets: the queue host plus saved actions, comments, and page state. */
export type ReactorHost = Omit<QueueHost, 'act'> & {
  act(action: ReactorAction): Promise<RefreshResult | void>;
  actions(): Promise<SavedActions>;
  setAction(key: string, action: { kind: ActionKind; op?: 'add' | 'remove' } | null): Promise<ActResult | void>;
  setComment(key: string, text: string | null): Promise<void>;
  /** Without an argument, reads the page state; with one, saves it and returns it. */
  state(next?: PageState): Promise<PageState>;
  saveState(state: PageState): Promise<void>;
};

/** Throws the host's plain message, with the rest of the answer (such as `details`, `code`, and `pr`) on the error. */
/** A chat call: the host answers a refusal with a plain sentence and the next action. */
async function chatCall(url: string, body: unknown): Promise<unknown> {
  const res = await fetch(url, { method: 'POST', body: JSON.stringify(body) });
  if (res.ok) return res.json();
  const b = (await res.json().catch(() => ({}))) as { message?: string; next?: ChatNext };
  throw new ChatFail(b.message ?? 'Could not reach the chat.', b.next);
}

async function fail(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as { message?: string } & Record<string, unknown>;
  const { message, ...rest } = body;
  throw Object.assign(new ApiError(message ?? FAILED, res.status), rest);
}

/** One POST of the setup routes; answers the new view. */
async function setupPost(path: string, body: Record<string, unknown> = {}): Promise<SetupView> {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) await fail(res);
  return (await res.json()) as SetupView;
}

/** `owner/repo#n` as the route path. */
const route = (kind: 'actions' | 'comments' | 'milestone' | 'blocks' | 'blocked-by', key: string) => `/api/${kind}/${key.replace('#', '/').split('/').map(encodeURIComponent).join('/')}`;

/** The shell bridge: `window.reactor` in the desktop shell, absent in a browser. */
interface Bridge {
  open(url: string, options?: OpenOptions): void; pane?(c: PaneCommand): void; onPane?(fn: (e: PaneEvent) => void): () => void;
  platform?: Platform; onCommand?(fn: (c: ShellCommand) => void): () => void; fullscreen?(): Promise<boolean>; onFullscreen?(fn: (on: boolean) => void): () => void; onQuitting?(fn: () => void): () => void; about?(): unknown; menu?(): unknown;
  pickFolder?(): Promise<string | null>; onLink?(fn: (link: PrLink) => void): () => void; confirm?(o: { message: string; detail?: string; confirm: string; cancel: string }): Promise<boolean>; setTheme?(mode: 'system' | 'light' | 'dark'): unknown; version?: string;
}
const bridge = () => (globalThis as { reactor?: Bridge }).reactor;

declare global { interface Window { reactor?: Bridge } }

/**
 * @req FR:reactor/app/host.bridge
 * @req FR:reactor/app/host.bridge.open
 * @req FR:reactor/app/host.bridge.state
 * @req FR:reactor/app/host.autopilot.@http
 * @req FR:reactor/board-page/$queue-host
 * @req FR:reactor/actions/set.@http
 * @req FR:reactor/actions/comment.@http
 * @req FR:reactor/queue-feed/fresh.@http.state
 * @req FR:reactor/app/host.state
 * @req FR:reactor/board-page/read.web
 */
export function httpHost(): ReactorHost {
  /** A route that answers a list of strings, or an empty list when the host has none. */
  const names = (url: string) => fetch(url).then((r) => r.json()).then((x: unknown) => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : [])).catch(() => [] as string[]);
  let paneOf: { r: Bridge; p: PaneHost } | undefined;
  return {
    get platform() { return bridge()?.platform ?? detectPlatform(); },
    // A browser has no menu, so there is nothing to hear.
    onCommand: (fn) => bridge()?.onCommand?.(fn) ?? (() => undefined),
    get fullscreen() { const r = bridge(); return r?.fullscreen ? () => r.fullscreen!() : undefined; },
    /** @req FR:reactor/app/link.show */
    get onLink() { const r = bridge(); return r?.onLink ? (fn: (l: PrLink) => void) => r.onLink!(fn) : undefined; },
    get onQuitting() { const r = bridge(); return r?.onQuitting ? (fn: () => void) => r.onQuitting!(fn) : undefined; },
    get onFullscreen() { const r = bridge(); return r?.onFullscreen ? (fn: (on: boolean) => void) => r.onFullscreen!(fn) : undefined; },
    get menu() { const r = bridge(); return r?.menu ? () => { void r.menu!(); } : undefined; },
    get confirm() { const r = bridge(); return r?.confirm ? (o: { message: string; detail?: string; confirm: string; cancel: string }) => r.confirm!(o) : undefined; },
    get setTheme() { const r = bridge(); return r?.setTheme ? (m: 'system' | 'light' | 'dark') => { void r.setTheme!(m); } : undefined; },
    get version() { return CATALYST_VERSION; },
    get about() { const r = bridge(); return r?.about ? () => { void r.about!(); } : undefined; },
    async policy(next) {
      const res = await fetch('/api/policy', next ? { method: 'PUT', body: JSON.stringify(next) } : undefined);
      if (!res.ok) await fail(res);
      return (await res.json()) as PolicyView;
    },
    async account(pick) {
      const res = await fetch('/api/account', pick ? { method: 'PUT', body: JSON.stringify({ source: pick }) } : undefined);
      if (!res.ok) await fail(res);
      return (await res.json()) as AccountView;
    },
    async catalyst(repos) {
      const res = await fetch(`/api/catalyst?repos=${encodeURIComponent(repos.join(','))}`);
      if (!res.ok) await fail(res);
      return (await res.json()) as CatalystView;
    },
    // @req FR:reactor/app/host.catalyst.refresh
    async refreshCatalyst(repo) {
      const res = await fetch('/api/catalyst/refresh', { method: 'POST', body: JSON.stringify({ repo }) });
      if (!res.ok) await fail(res);
      return (await res.json()) as RepoCatalyst;
    },
    async commands(repos) { const res = await fetch(`/api/commands?repos=${encodeURIComponent(repos.join(','))}`); if (!res.ok) await fail(res); return (await res.json()) as CommandsView; },
    // @req FR:reactor/app/host.install.pm
    async catalystPm(repo) { const res = await fetch(`/api/catalyst/pm?repo=${encodeURIComponent(repo)}`); if (!res.ok) await fail(res); return (await res.json()) as PmView; },
    async canInstallCatalyst() { const res = await fetch('/api/catalyst/install'); if (!res.ok) await fail(res); return (await res.json()) as { ok: boolean; reason?: string }; },
    async installCatalyst(input) {
      const res = await fetch('/api/catalyst/install', { method: 'POST', body: JSON.stringify(input) });
      if (!res.ok) await fail(res);
      return (await res.json()) as CatalystPr;
    },
    async autopilot(repos) { const res = await fetch(`/api/autopilot?repos=${encodeURIComponent(repos.join(','))}`); if (!res.ok) await fail(res); return (await res.json()) as AutopilotView; },
    async enableAutopilot(repo) {
      const res = await fetch('/api/autopilot', { method: 'POST', body: JSON.stringify({ repo }) });
      if (!res.ok) await fail(res);
      return (await res.json()) as { repo: string; label: AutopilotView['label']; created: boolean };
    },
    async upgradeCatalyst(input) {
      const res = await fetch('/api/catalyst/upgrade', { method: 'POST', body: JSON.stringify(input) });
      if (!res.ok) await fail(res);
      return (await res.json()) as CatalystPr;
    },
    // @req FR:reactor/app/host.upgrade.check
    async upgradeCheck(repo) { const res = await fetch(`/api/catalyst/upgrade-check?repo=${encodeURIComponent(repo)}`); if (!res.ok) await fail(res); return (await res.json()) as UpgradeCheck; },
    // @req FR:reactor/app/host.upgrade.autopilot
    /** @req FR:reactor/app/host.feedback */
    async createIssue(issue) { const res = await fetch('/api/feedback', { method: 'POST', body: JSON.stringify(issue) }); if (!res.ok) await fail(res); return (await res.json()) as { number: number; url: string }; },
    /** @req FR:reactor/app/host.upgrade.progress */
    async catalystProgress(repo) { const res = await fetch(`/api/catalyst/progress?repo=${encodeURIComponent(repo)}`); if (!res.ok) await fail(res); return (await res.json()) as Awaited<ReturnType<NonNullable<ReactorHost['catalystProgress']>>>; },
    async enableUpgradeAutopilot(input) { const res = await fetch('/api/catalyst/autopilot', { method: 'POST', body: JSON.stringify(input) }); if (!res.ok) await fail(res); },
    // Whether the model and the effort reach cloud runs. @req FR:reactor/sweep-driver/settings.card.model.cloud
    async aiSettings() { const res = await fetch('/api/ai-settings'); if (!res.ok) await fail(res); return (await res.json()) as { cloud: boolean }; },
    // A browser has no folder picker, so the page shows a path field only.
    get pickFolder() { const r = bridge(); return r?.pickFolder ? () => r.pickFolder!() : undefined; },
    searchRepos: (q) => names(`/api/policy/search?q=${encodeURIComponent(q)}`),
    // The sweep driver. @req FR:reactor/sweep-driver/switch.@http
    async driver() { const res = await fetch('/api/driver'); if (!res.ok) await fail(res); return (await res.json()) as DriverView; },
    async pauseDriver(paused) { const res = await fetch(`/api/driver/${paused ? 'pause' : 'resume'}`, { method: 'POST' }); if (!res.ok) await fail(res); const now = await fetch('/api/driver'); if (!now.ok) await fail(now); return (await now.json()) as DriverView; },
    /** The in-app chat with the agent of a PR. @req FR:reactor/chat/open.@http */
    chat: {
      tori: {
        async status() { const r = await fetch('/api/tori/status'); if (!r.ok) await fail(r); return (await r.json()) as never; },
        async activity() { const r = await fetch('/api/tori/activity'); if (!r.ok) await fail(r); return ((await r.json()) as { activity: never[] }).activity; },
        async fix(on) { return (await chatCall('/api/tori/fix', { on })) as never; },
        async offer(answer) { await chatCall('/api/tori/offer', { answer }); },
        async startAuto() { await chatCall('/api/tori/start-auto', {}); },
        async read() { await fetch('/api/tori/read', { method: 'POST' }); },
      },
      /** The agents of the owner. A host with no agent routes answers nothing, so the page shows no agent. @req FR:reactor/releases/engage.open */
      agents: {
        async list(scope) { const r = await fetch(`/api/agents${scope ? `?scope=${encodeURIComponent(scope)}` : ''}`); if (!r.ok) return []; return ((await r.json()) as { agents: AgentInfo[] }).agents; },
        async open(id) { return (await chatCall('/api/agents/open', { id })) as ChatView; },
        async unread() { const r = await fetch('/api/agents/unread'); if (!r.ok) return { count: 0, needsYou: 0 }; return (await r.json()) as { count: number; needsYou: number }; },
        async read(id) { await fetch('/api/agents/read', { method: 'POST', body: JSON.stringify({ id }) }); },
      },
      async open(repo, prNumber) { return (await chatCall('/api/chat', { repo, prNumber })) as ChatView; },
      /** @req FR:reactor/chat/read.activity.live */
      async activity(repo, prNumber) { const r = await fetch(`/api/chat/${encodeURIComponent(`${repo}#${prNumber}`)}/activity`); if (!r.ok) return []; return ((await r.json()) as { events: never[] }).events; },
      async reply(repo, prNumber) { const res = await fetch(`/api/chat/presence?repo=${encodeURIComponent(repo)}&pr=${prNumber}`); if (!res.ok) return undefined; return ((await res.json()) as { reply?: { id: string; text: string } }).reply; },
      async presence(repo, prNumber) { const res = await fetch(`/api/chat/presence?repo=${encodeURIComponent(repo)}&pr=${prNumber}`); if (!res.ok) return 'offline'; return ((await res.json()) as { presence: ChatPresence }).presence; },
      async openReactor(context) { return (await chatCall('/api/chat', { reactor: true, ...(context ? { context } : {}) })) as ChatView; },
      async context(id, context) { return (await chatCall(`/api/chat/${id}/context`, { context })) as ChatView; },
      async attach(id) { const res = await fetch(`/api/chat/${id}`); if (!res.ok) await fail(res); return (await res.json()) as ChatView; },
      async desktop(id) { await chatCall(`/api/chat/${id}/desktop`, {}); },
      async send(id, input) { await chatCall(`/api/chat/${id}/messages`, input); },
      async reset(id) { await chatCall(`/api/chat/${id}/reset`, {}); },
      async interrupt(id) { await chatCall(`/api/chat/${id}/interrupt`, {}); },
      async cancel(id, index, text) { await chatCall(`/api/chat/${id}/cancel`, { index, text }); },
      async sendNow(id, index, text) { await chatCall(`/api/chat/${id}/send-now`, { index, text }); },
      async answer(id, askId, r) { await chatCall(`/api/chat/${id}/answer`, { askId, ...r }); },
      async settings(id, patch) { return (await chatCall(`/api/chat/${id}/settings`, patch)) as ChatView; },
      async close(id) { await fetch(`/api/chat/${id}`, { method: 'DELETE' }); },
      stream(id, fn) { return listen(`/api/chat/${id}/events`, ['view', 'delta', 'activity'], (_type, data) => { try { fn(JSON.parse(data) as ChatEvent); } catch { /* a bad line is skipped */ } }); },
      async signIn() { const res = await fetch('/api/driver/sign-in', { method: 'POST' }); if (!res.ok) await fail(res); },
    },
    async quitDriver(action) { const res = await fetch('/api/driver/quit', { method: 'POST', body: JSON.stringify({ action }) }); if (!res.ok && res.status !== 409) await fail(res); },
    async drainDriver(on) { const res = await fetch('/api/driver/drain', { method: 'POST', body: JSON.stringify({ on }) }); if (!res.ok) await fail(res); },
    /** @req FR:reactor/board-page/row.ack.dismiss */
    async dismissAck(repo, number) { const res = await fetch(`/api/acks/${repo}/${number}`, { method: 'DELETE' }); if (!res.ok) await fail(res); },
    /** @req FR:reactor/sweep-driver/stop.all.save */
    async stopFinish() { const res = await fetch('/api/driver/stop-finish', { method: 'POST' }); if (!res.ok) await fail(res); return (await res.json()) as DriverView; },
    async stopAndSave() { const res = await fetch('/api/driver/stop-save', { method: 'POST' }); if (!res.ok) await fail(res); const now = await fetch('/api/driver'); if (!now.ok) await fail(now); return (await now.json()) as DriverView; },
    /** @req FR:reactor/sweep-driver/stop.all.force */
    async sweepNow(view) { const res = await fetch('/api/driver/sweep-now', { method: 'POST', body: JSON.stringify(view ? { view } : {}) }); if (!res.ok) await fail(res); return (await res.json()) as DriverView; },
    async rebuildQueue() { const res = await fetch('/api/driver/rebuild-queue', { method: 'POST' }); if (!res.ok) await fail(res); return (await res.json()) as DriverView; },
    async stopServer(pid) { const res = await fetch('/api/driver/server/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pid }) }); return (await res.json().catch(() => ({ ok: false, reason: 'No answer.' }))) as { ok: boolean; reason?: string }; },
    async forceStop() { const res = await fetch('/api/driver/force-stop', { method: 'POST' }); if (!res.ok) await fail(res); const now = await fetch('/api/driver'); if (!now.ok) await fail(now); return (await now.json()) as DriverView; },
    /** @req FR:reactor/github-connection/poll.view */
    async polling() { const res = await fetch('/api/polling'); if (!res.ok) await fail(res); return (await res.json()) as PollView; },
    async driverUsage(top?: number) { const res = await fetch(top ? `/api/driver/usage?top=${top}` : '/api/driver/usage'); if (!res.ok) await fail(res); return (await res.json()) as Usage; },
    async runs() { const res = await fetch('/api/runs'); if (!res.ok) await fail(res); return (await res.json()) as Run[]; },
    async preflight() { const res = await fetch('/api/driver/preflight'); if (!res.ok) await fail(res); return (await res.json()) as Preflight; },
    // The AI test. @req FR:reactor/sweep-driver/verify.@http
    async cloud() { const res = await fetch('/api/cloud'); if (!res.ok) await fail(res); return (await res.json()) as CloudView; },
    async validateCloud(repo: string) { const res = await fetch('/api/cloud/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo }) }); if (!res.ok) await fail(res); return (await res.json()) as RepoCloudCheck; },
    async setupCloud(repo: string) { const res = await fetch('/api/cloud/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo }) }); if (!res.ok) await fail(res); return (await res.json()) as CloudSetupState; },
    // The dialog and the terminal panel share one stream; the panel gets the screen so far when it opens. @req FR:reactor/sweep-driver/cloud.setup.terminal.keys
    onCloudSetup(repo: string, fn: (e: CloudSetupEvent) => void) {
      return listen(`/api/cloud/setup/events?repo=${encodeURIComponent(repo)}`, ['out', 'state'], (type, data) => fn(type === 'out' ? { type: 'out', data: JSON.parse(data) as string } : { type: 'state', state: JSON.parse(data) as CloudSetupState }), { out: 'all', state: 'last' });
    },
    async cloudSetupInput(repo: string, data: string) { await sendKeys(repo, data); },
    async cloudSetupResize(repo: string, cols: number, rows: number) { await fetch('/api/cloud/setup/resize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo, cols, rows }) }); },
    async stopCloudSetup(repo: string) { await fetch('/api/cloud/setup/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo }) }); },
    // First-run setup. @req FR:reactor/setup/first.@http
    async setup() { const res = await fetch('/api/setup'); if (!res.ok) await fail(res); return (await res.json()) as SetupView; },
    async setupRestart() { await setupPost('/api/setup/restart'); },
    async setupRecheck() { return setupPost('/api/setup/recheck'); },
    async setupSkip(id: SetupId, on: boolean) { return setupPost(on ? '/api/setup/skip' : '/api/setup/unskip', { id }); },
    async setupInstall(id: SetupId, via?: 'npm') { return setupPost('/api/setup/install', { id, ...(via ? { via } : {}) }); },
    async setupSignin(id: SetupId) { return setupPost('/api/setup/signin', { id }); },
    async setupStop(id: SetupId) { await fetch('/api/setup/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); },
    async reposGone() { const res = await fetch('/api/repos/gone'); if (!res.ok) await fail(res); return (await res.json()) as GoneView; },
    async repoReadd(repo: string) { const res = await fetch('/api/repos/readd', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo }) }); if (!res.ok) await fail(res); return (await res.json()) as GoneView; },
    async repoRemove(repo: string) { const res = await fetch('/api/repos/remove', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo }) }); if (!res.ok) await fail(res); return (await res.json()) as GoneView; },
    async setupRepos(names: string[]) { return setupPost('/api/setup/repos', { names }); },
    async setupOption(id: SetupOptionId, choice: 'chosen' | 'skipped') { return setupPost('/api/setup/option', { id, choice }); },
    async setupStep(id: SetupId) { await fetch('/api/setup/step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); },
    onSetupOut(id: SetupId, fn: (data: string) => void) { return listen(`/api/setup/events?id=${encodeURIComponent(id)}`, ['out'], (_type, data) => fn(JSON.parse(data) as string), { out: 'all' }); },
    async setupInput(id: SetupId, data: string) { await sendSetupKeys(id, data); },
    async setupResize(id: SetupId, cols: number, rows: number) { await fetch('/api/setup/resize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, cols, rows }) }); },
    async recheckCloudRun(id: string) { const res = await fetch(`/api/cloud/runs/${encodeURIComponent(id)}/check`, { method: 'POST' }); if (!res.ok) await fail(res); return (await res.json()) as { found: boolean; message?: string }; },
    // Only a route of this host: a path the host named, never another address. @req FR:reactor/board-page/notify.action
    async post(path: string, body?: Record<string, unknown>) {
      if (!/^\/api\/[\w./%-]+$/.test(path) || path.includes('..')) throw new Error('That action is not a route of Reactor.');
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
      if (!res.ok) await fail(res);
      const x: unknown = await res.json().catch(() => ({}));
      return x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
    },
    async cleanWorktrees() { const res = await fetch('/api/driver/clean-worktrees', { method: 'POST' }); if (!res.ok) await fail(res); return (await res.json()) as { worktrees: number; kept: number }; },
    async verifyAi() { const res = await fetch('/api/driver/verify', { method: 'POST' }); if (!res.ok) await fail(res); return (await res.json()) as Verification; },
    async clearFailedRuns() { const res = await fetch('/api/runs/clear-failed', { method: 'POST' }); if (!res.ok) await fail(res); return ((await res.json()) as { cleared: number }).cleared; },
    async stopRun(id, opts) { const res = await fetch(`/api/runs/${encodeURIComponent(id)}/cancel${opts?.save ? '?save=1' : ''}`, { method: 'POST' }); if (!res.ok) await fail(res); },
    onRuns(fn) { return listen('/api/runs/events', ['change', 'message'], () => fn()); },
    /** @req FR:reactor/focus/agent.read @req FR:reactor/focus/agent.act */
    focus: {
      publish(snap) { void fetch('/api/focus', { method: 'PUT', body: JSON.stringify(snap) }).catch(() => undefined); },
      /** One event stream, open only while Focus listens: no poll. @req NFR:reactor/focus/agent.push */
      onCommand(fn) {
        return listen('/api/focus/events', ['command'], (_t, data) => { try { fn(JSON.parse(data) as FocusCommand); } catch { /* a bad event */ } });
      },
    },
    /** @req FR:reactor/board-page/banner.input */
    async banners() {
      const x: unknown = await fetch('/api/banners').then((r) => r.json()).catch(() => []);
      return Array.isArray(x) ? (x as Banner[]) : [];
    },
    async queue() {
      const res = await fetch('/api/queue');
      const body = await res.json();
      if (!res.ok) throw new Error((body as { message?: string }).message ?? 'Read failed.');
      return body;
    },
    async status() { return (await fetch('/api/status')).json(); },
    subscribe(fn) { return listen('/api/events', ['change'], () => fn()); },
    async act(a) {
      if (a.type !== 'refresh') return;
      const res = await fetch('/api/refresh', { method: 'POST', ...(a.view?.length ? { body: JSON.stringify({ view: a.view, ...(a.milestones?.length ? { milestones: a.milestones } : {}) }) } : {}) });
      const body = (res.status === 204 ? undefined : await res.json().catch(() => undefined)) as (RefreshResult & { message?: string; resetAt?: string }) | undefined;
      if (!res.ok) throw Object.assign(new Error(body?.message ?? 'Refresh failed.'), body?.resetAt ? { resetAt: body.resetAt } : {});
      return body;
    },
    async noticeDetail(id: string) {
      const res = await fetch(`/api/driver/notices/${encodeURIComponent(id)}`);
      if (res.status === 404) return undefined;
      if (!res.ok) await fail(res);
      return (await res.json()) as never;
    },
    /** The agent sessions and their roles and scopes. @req FR:reactor/releases/agents.list */
    async agents() {
      const res = await fetch('/api/agents');
      if (!res.ok) await fail(res);
      return (await res.json()) as never;
    },
    async agentSet(id: string, change: { role?: string; scopes?: { kind: string; name: string }[] }) {
      const res = await fetch(`/api/agents/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(change) });
      if (!res.ok) await fail(res);
      return (await res.json()) as never;
    },
    /** The one line of a draft PR in Focus. @req FR:reactor/focus/layout.question.plain.autopilot.draft */
    async tldr(key: string) {
      const res = await fetch(`/api/driver/tldr?key=${encodeURIComponent(key)}`);
      return res.ok ? ((await res.json()) as { text?: string }).text : undefined;
    },
    /** The follow-ups and their actions. @req FR:reactor/followups/list */
    async followups() {
      const res = await fetch('/api/driver/followups');
      if (!res.ok) await fail(res);
      return ((await res.json()) as { items: never[] }).items;
    },
    async followupAct(id: string, act: 'start' | 'dismiss' | 'edit', body: { brief?: string } = {}) {
      const res = await fetch(`/api/driver/followups/${encodeURIComponent(id)}/${act}`, { method: 'POST', body: JSON.stringify(body) });
      if (!res.ok) await fail(res);
    },
    /** @req FR:reactor/followups/facts.show */
    async suggestions() {
      const res = await fetch('/api/driver/suggestions');
      if (!res.ok) await fail(res);
      return ((await res.json()) as { items: never[] }).items;
    },
    async dismissSuggestion(id: string) {
      const res = await fetch('/api/driver/suggestions/dismiss', { method: 'POST', body: JSON.stringify({ id }) });
      if (!res.ok) await fail(res);
    },
    async followupOptions(key: string) {
      const res = await fetch(`/api/driver/followups/options?key=${encodeURIComponent(key)}`);
      if (!res.ok) await fail(res);
      return (await res.json()) as { repos: string[]; catalyst?: string };
    },
    async startFollowup(input: { key: string; repo: string; kind: string; text: string; anyway?: boolean }) {
      const res = await fetch('/api/driver/followups/start-own', { method: 'POST', body: JSON.stringify(input) });
      if (res.ok) return { ok: true as const };
      const b = (await res.json().catch(() => ({}))) as { message?: string; match?: never };
      return { ok: false as const, message: b.message ?? FAILED, ...(b.match ? { match: b.match } : {}) };
    },
    /** Details made safe for a bug report. @req FR:reactor/app/host.report.anonymize */
    async anonymize(text: string) {
      const res = await fetch('/api/anonymize', { method: 'POST', body: JSON.stringify({ text }) });
      if (!res.ok) await fail(res);
      return ((await res.json()) as { text: string }).text;
    },
    async openLog() { await fetch('/api/log/open', { method: 'POST' }); },
    async revealLog() { await fetch('/api/log/reveal', { method: 'POST' }); },
    async actions() { return (await fetch('/api/actions')).json(); },
    async collaborators(repo) {
      const res = await fetch(`/api/collaborators?repo=${encodeURIComponent(repo)}`);
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? 'Could not read the people.');
      return ((await res.json()) as { people: { login: string; name?: string }[] }).people;
    },
    // @req FR:reactor/actions/milestone.@http
    async milestones(repo) {
      const res = await fetch(`/api/milestones?repo=${encodeURIComponent(repo)}`);
      if (!res.ok) await fail(res);
      return ((await res.json()) as { milestones: { number: number; title: string; dueOn?: string }[] }).milestones;
    },
    async setMilestone(key, change) {
      const res = await fetch(route('milestone', key), { method: 'PUT', body: JSON.stringify(change) });
      if (!res.ok) await fail(res);
      return (await res.json()) as { message: string };
    },
    // @req FR:reactor/actions/blocks.@http
    async blockChoices(key, way) {
      const res = await fetch(route(way === 'blockedBy' ? 'blocked-by' : 'blocks', key));
      if (!res.ok) await fail(res);
      return (await res.json()) as import('@xerilium/catalyst-queue/schema').BlockChoices;
    },
    async setBlocks(key, way, change) {
      const res = await fetch(route(way === 'blockedBy' ? 'blocked-by' : 'blocks', key), { method: 'PUT', body: JSON.stringify(change) });
      if (!res.ok) await fail(res);
      return (await res.json()) as { message: string };
    },
    async setAction(key, action) {
      const res = await fetch(route('actions', key), action ? { method: 'PUT', body: JSON.stringify(action) } : { method: 'DELETE' });
      if (!res.ok) await fail(res);
      return action ? ((await res.json()) as ActResult) : undefined;
    },
    async setComment(key, text) {
      const res = await fetch(route('comments', key), text === null ? { method: 'DELETE' } : { method: 'PUT', body: JSON.stringify({ text }) });
      if (!res.ok) await fail(res);
    },
    // The page saves through `state(next)`, so one call reads and saves.
    async state(next) {
      if (next) { await this.saveState(next); return next; }
      return (await fetch('/api/state')).json();
    },
    async saveState(state) {
      const res = await fetch('/api/state', { method: 'PUT', body: JSON.stringify(state) });
      if (!res.ok) await fail(res);
    },
    // Without the shell, a link opens in a new tab, so a click is never dead.
    open(url, options) {
      const r = bridge();
      if (!r) { globalThis.open?.(url, '_blank', 'noopener'); return; }
      if (options) r.open(url, options); else r.open(url);
    },
    get pane() {
      // One object per bridge, so the page's effects keep their hold.
      const r = bridge();
      if (!r?.pane || !r.onPane) return undefined;
      if (paneOf?.r !== r) paneOf = { r, p: { command: (c) => r.pane!(c), onState: (fn) => r.onPane!(fn) } };
      return paneOf.p;
    },
  };
}
