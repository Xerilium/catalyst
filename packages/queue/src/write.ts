/**
 * The GitHub writes the host makes, such as an approving review, a label, a milestone, and a dependency line. No other module writes.
 * No other endpoint is reachable from here, and the token never leaves this module.
 */
import { REPO_COMMANDS_KEY, otherCommand, parseRepoCommands, type PrCommands } from './commands';
import { addDependsOn, nativeBlockers, removeDependsOn, type BlockedBy } from './blocked';
import { FETCH_TIMEOUT_MS, type Fetch } from './github';
import type { FlagKind, Milestone } from './schema';
import { prRef } from './prRef';

/** One open PR, with what a dependency needs. */
export interface OpenPr { repo: string; number: number; title: string; body: string; baseRef: string; headRef: string; fork: boolean; milestone?: string }

/** A refusal with a status and a message that is safe to show. */
export class WriteError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** The label of each kind: id, `Key: Value` name, simple name. Keep in sync with FR:repo-labels/catalog. */
const CATALOG: Record<FlagKind | 'autopilot', [string, string, string]> = {
  live: ['needs-live-test', 'Needs: Live test 🔬', 'needs live test'],
  blocker: ['release-blocker', 'Release: Blocker ⛔', 'release blocker'],
  priority: ['release-priority', 'Release: Priority ⭐', 'release priority'],
  stretch: ['release-stretch', 'Release: Stretch 🍒', 'release stretch'],
  autopilot: ['autopilot', 'Status: 🤖 Autopilot', 'autopilot'],
};

/** The labels that rank a PR for a release; a PR holds one. */
const IMPORTANCE: readonly (FlagKind | 'autopilot')[] = ['blocker', 'priority', 'stretch'];

/** The color and description of the Autopilot label. Keep in sync with FR:repo-labels/catalog.autopilot. */
export const AUTOPILOT_LABEL = { color: '000000', description: 'AI drives this PR to merge, asking you only for decisions' } as const;

/** The `labels` block of `.xe/config/catalyst.json`. */
export interface LabelConfig { style?: string; names?: Record<string, string> }
/** What the host knows of a repo: whether it is a Catalyst repo, and how it names labels. */
export interface RepoInfo { catalyst: boolean; labels: LabelConfig }
export type RepoClass = 'catalyst' | 'other';

/**
 * The names a repo may use for a label, best first: its own name, then the other style's name.
 * @req FR:reactor/actions/label.name
 */
export function labelNames(kind: FlagKind | 'autopilot', cfg: LabelConfig): string[] {
  const [id, kv, simple] = CATALOG[kind];
  const first = cfg.names?.[id] || (cfg.style === 'simple' ? simple : kv);
  return [...new Set([first, cfg.style === 'simple' ? kv : simple])];
}

/** @req FR:reactor/actions/dispatch.command.catalyst */
export const repoClassOf = (info: RepoInfo): RepoClass => (info.catalyst ? 'catalyst' : 'other');

/** The commands of a Catalyst repo. They are fixed: no setting changes them. @req FR:reactor/actions/dispatch.command.catalyst.fixed */
const CATALYST: Record<'review' | 'sweep' | 'loop', string> = { review: '/catalyst:pr-review {pr} autonomous', sweep: '/catalyst:pr-sweep {pr} autonomous', loop: '/catalyst:pr-loop {pr}' };

/**
 * The command to run for a PR. A Catalyst repo has a fixed command; any other repo takes the owner's commands for that repo, else the bundled guidance.
 * @req FR:reactor/actions/dispatch.command
 * @req FR:reactor/actions/dispatch.command.catalyst
 * @req FR:reactor/actions/dispatch.command.repo
 * @req FR:reactor/actions/dispatch.command.sweep
 */
export function commandFor(kind: 'review' | 'sweep' | 'loop', cls: RepoClass, repo: string, pr: number, settings: Record<string, string>, authored = false, has?: PrCommands): string {
  const own = parseRepoCommands(settings[REPO_COMMANDS_KEY])[repo.toLowerCase()];
  // A Catalyst repo always runs the Catalyst command; a repo setting never changes it. Any other repo takes its own command, then the bundled guidance. @req FR:reactor/actions/dispatch.command.loop
  const text = cls === 'catalyst' ? CATALYST[kind] : otherCommand(kind, authored, own, has);
  return text.replaceAll('{pr}', String(pr)).replaceAll('{repo}', repo);
}

export interface WriterOptions {
  /** How long a repo's config is kept; five minutes by default. */
  ttlMs?: number;
  now?: () => number;
  /** Called after each write, with no token in it. @req FR:reactor/queue-feed/private.write.audit */
  audit?: (e: { repo: string; number: number; step: string }) => void;
}

const API = 'https://api.github.com';
const enc = encodeURIComponent;

/**
 * @req FR:reactor/actions/approve.review
 * @req FR:reactor/actions/approve.nomerge
 * @req FR:reactor/actions/label.toggle
 * @req FR:reactor/actions/label.toggle.idempotent
 * @req FR:reactor/actions/label.name.missing
 * @req FR:reactor/queue-feed/private.write.allow
 */
export class GitHubWriter {
  private readonly info = new Map<string, { at: number; info: RepoInfo }>();
  private readonly ttl: number;
  private readonly now: () => number;
  constructor(private readonly token: string, private readonly fetchFn: Fetch, private readonly opts: WriterOptions = {}) {
    this.ttl = opts.ttlMs ?? 5 * 60_000;
    this.now = opts.now ?? Date.now;
  }

  /** One request. The message of a refusal is GitHub's own, never a header. */
  private async call(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
    const res = await this.fetchFn(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'catalyst-reactor', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json: res.ok ? json : refuse(res.status, json) };
  }

  /** Whether the repo has a Catalyst config, and how it names labels. @req FR:reactor/actions/dispatch.command.catalyst */
  async repoInfo(repo: string): Promise<RepoInfo> {
    const hit = this.info.get(repo.toLowerCase());
    if (hit && this.now() - hit.at < this.ttl) return hit.info;
    let info: RepoInfo = { catalyst: false, labels: {} };
    let sure = true;
    try {
      const r = await this.fetchFn(`${API}/repos/${repo}/contents/.xe/config/catalyst.json`, { method: 'GET', headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'catalyst-reactor' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!r.ok && r.status !== 404) sure = false;
      if (r.ok) {
        info = { catalyst: true, labels: {} };
        try {
          const c = ((await r.json()) as { content?: string }).content ?? '';
          const labels = (JSON.parse(Buffer.from(c, 'base64').toString('utf8')) as { labels?: LabelConfig }).labels;
          if (labels && typeof labels === 'object') info.labels = { ...(typeof labels.style === 'string' ? { style: labels.style } : {}), ...(labels.names && typeof labels.names === 'object' ? { names: labels.names } : {}) };
        } catch { /* an unreadable config keeps the standard names */ }
      }
    } catch { sure = false; /* an unreachable config keeps the standard names for now */ }
    // Only a plain yes or no is kept; a failure is asked again.
    if (sure) this.info.set(repo.toLowerCase(), { at: this.now(), info });
    return info;
  }

  /**
   * Whether the signed-in owner authored the PR. A failed read answers false, so the PR is reviewed and not changed.
   * @req FR:reactor/actions/dispatch.command.sweep
   */
  async authored(repo: string, n: number): Promise<boolean> {
    try {
      const [pr, me] = await Promise.all([this.call('GET', `/repos/${repo}/pulls/${n}`), this.call('GET', '/user')]);
      const a = (pr.json as { user?: { login?: string } }).user?.login;
      const u = (me.json as { login?: string }).login;
      return !!a && !!u && a.toLowerCase() === u.toLowerCase();
    } catch { return false; }
  }

  /**
   * Creates a label in a repo. A label that is already there counts as done.
   * @req FR:reactor/app/host.autopilot.enable
   * @req FR:reactor/app/host.autopilot.enable.exists
   */
  async createLabel(repo: string, label: { name: string; color: string; description: string }): Promise<{ created: boolean }> {
    try {
      await this.call('POST', `/repos/${repo}/labels`, label);
    } catch (e) {
      // GitHub answers 422 when the name is taken, so ask for the label to tell that apart from a bad request.
      if (!(e instanceof WriteError && e.status === 422)) throw e;
      const found = await this.call('GET', `/repos/${repo}/labels/${enc(label.name)}`).catch(() => undefined);
      if (!found) throw e;
      return { created: false };
    }
    this.opts.audit?.({ repo, number: 0, step: `create label ${label.name}` });
    return { created: true };
  }

  /** Runs the failed jobs of a workflow run again. @req FR:reactor/sweep-driver/checks.rerun */
  async rerunFailed(repo: string, n: number, run: string): Promise<void> {
    await this.call('POST', `/repos/${repo}/actions/runs/${enc(run)}/rerun-failed-jobs`);
    this.opts.audit?.({ repo, number: n, step: `rerun failed jobs of run ${run}` });
  }

  /** Submits an approving review. */
  async approve(repo: string, n: number): Promise<void> {
    await this.call('POST', `/repos/${repo}/pulls/${n}/reviews`, { event: 'APPROVE' });
    this.opts.audit?.({ repo, number: n, step: 'approve' });
  }

  /** The author of a PR, whether it is a bot, and whether its branch is in a fork. */
  async authoredBy(repo: string, n: number): Promise<{ login: string; bot: boolean; fork: boolean }> {
    const u = (await this.call('GET', `/repos/${repo}/pulls/${n}`)).json as { user?: { login?: string; type?: string }; head?: { repo?: { full_name?: string } | null } };
    const head = u.head?.repo?.full_name;
    return { login: u.user?.login ?? '', bot: u.user?.type === 'Bot' || /\[bot\]$/.test(u.user?.login ?? ''), fork: !head || head.toLowerCase() !== repo.toLowerCase() };
  }

  /**
   * Whether a PR is open, closed, or merged, and whether it still conflicts with its base. GitHub answers `mergeable` null while it works it out.
   * @req FR:reactor/sweep-driver/bot.rebase.check
   */
  async prInfo(repo: string, n: number): Promise<{ state: 'open' | 'closed' | 'merged'; mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' }> {
    const p = (await this.call('GET', `/repos/${repo}/pulls/${n}`)).json as { state?: string; merged?: boolean; mergeable?: boolean | null };
    return { state: p.merged ? 'merged' : p.state === 'closed' ? 'closed' : 'open', mergeable: p.mergeable === true ? 'MERGEABLE' : p.mergeable === false ? 'CONFLICTING' : 'UNKNOWN' };
  }

  /**
   * Posts a comment on a PR, such as the rebase command a bot listens for.
   * @req FR:reactor/sweep-driver/bot.rebase
   */
  async comment(repo: string, n: number, body: string): Promise<void> {
    await this.call('POST', `/repos/${repo}/issues/${n}/comments`, { body });
    this.opts.audit?.({ repo, number: n, step: 'comment' });
  }

  /**
   * Closes a PR without merging it. Only the owner confirms it.
   * @req FR:reactor/chat/tori.propose
   */
  async closePr(repo: string, n: number): Promise<void> {
    await this.call('PATCH', `/repos/${repo}/pulls/${n}`, { state: 'closed' });
    this.opts.audit?.({ repo, number: n, step: 'close' });
  }

  /**
   * Resolves one review thread. It never unresolves, and it touches nothing else.
   * @req FR:reactor/sweep-driver/resolve.threads
   */
  async resolveThread(repo: string, n: number, threadId: string): Promise<void> {
    const done = (await this.call('POST', '/graphql', { query: 'mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}', variables: { id: threadId } })).json as { errors?: { message?: string }[] };
    if (done.errors?.length) throw new WriteError(403, done.errors[0]?.message ?? `GitHub did not resolve the thread on ${prRef(repo, n)}.`);
    this.opts.audit?.({ repo, number: n, step: 'resolve thread' });
  }

  /**
   * Whether a commit is in the history of the head of a PR: GitHub compares the commit with the head, and the commit is behind or equal.
   * @req FR:reactor/sweep-driver/resolve.threads
   */
  async inHistory(repo: string, sha: string, head: string): Promise<boolean> {
    try {
      const c = (await this.call('GET', `/repos/${repo}/compare/${enc(sha)}...${enc(head)}`)).json as { status?: string };
      return c.status === 'ahead' || c.status === 'identical';
    } catch { return false; }
  }

  /**
   * The PRs that a PR waits on, from the native dependency list of GitHub. A read only: Reactor never writes a dependency.
   * @req FR:reactor/queue/rows.blocked-by
   */
  async blockedBy(repo: string, n: number): Promise<BlockedBy[]> {
    try { return nativeBlockers((await this.call('GET', `/repos/${repo}/issues/${n}/dependencies/blocked_by`)).json); } catch { return []; }
  }

  /** Whether a PR is open; undefined when GitHub does not say. */
  async isOpen(repo: string, n: number): Promise<boolean | undefined> {
    try { const s = ((await this.call('GET', `/repos/${repo}/issues/${n}`)).json as { state?: string }).state; return s ? s === 'open' : undefined; } catch { return undefined; }
  }

  /**
   * The open milestones of a repo: earliest due date first, then those with no due date by name in version order.
   * @req FR:reactor/actions/milestone.list
   */
  async openMilestones(repo: string): Promise<Milestone[]> {
    const list = (await this.pages(`/repos/${repo}/milestones?state=open`)) as { number: number; title: string; due_on?: string | null }[];
    const due = (m: Milestone) => (m.dueOn ? Date.parse(m.dueOn) : Infinity);
    return list.map(milestoneOf).sort((a, b) => (due(a) === due(b) ? a.title.localeCompare(b.title, 'en', { numeric: true }) : due(a) - due(b)));
  }

  /** Creates a milestone; `dueOn` is a date, `YYYY-MM-DD`. @req FR:reactor/actions/milestone.create */
  async createMilestone(repo: string, title: string, dueOn?: string): Promise<Milestone> {
    let made: { number: number; title: string; due_on?: string | null };
    // Noon UTC keeps the same date in the time zone GitHub shows it in.
    try { made = (await this.call('POST', `/repos/${repo}/milestones`, { title, ...(dueOn ? { due_on: `${dueOn}T12:00:00Z` } : {}) })).json as typeof made; }
    // @req FR:reactor/actions/milestone.create.exists
    catch (e) { if (e instanceof WriteError && e.status === 422) throw new WriteError(422, `A milestone named "${title}" exists already, or GitHub does not accept the name.`); throw e; }
    this.opts.audit?.({ repo, number: 0, step: `create milestone ${title}` });
    return milestoneOf(made);
  }

  /** Sets the milestone of a PR, or removes it with null. @req FR:reactor/actions/milestone.set */
  async setMilestone(repo: string, n: number, milestone: number | null): Promise<void> {
    await this.call('PATCH', `/repos/${repo}/issues/${n}`, { milestone });
    this.opts.audit?.({ repo, number: n, step: milestone === null ? 'remove milestone' : `set milestone ${milestone}` });
  }

  /** Every open PR of a repo. @req FR:reactor/actions/blocks.list */
  async openPrs(repo: string): Promise<OpenPr[]> {
    return ((await this.pages(`/repos/${repo}/pulls?state=open`)) as PullNode[]).map((p) => openPrOf(repo, p));
  }

  /**
   * Adds and removes the lines that make PR `n` wait on other PRs, in one write of the body as it is now. Answers whether it wrote.
   * @req FR:reactor/actions/blocks.line
   * @req FR:reactor/actions/blocks.line.fresh
   */
  async editDependsOn(repo: string, n: number, add: number[], remove: number[]): Promise<boolean> {
    const before = ((await this.call('GET', `/repos/${repo}/pulls/${n}`)).json as PullNode).body ?? '';
    let body = before;
    for (const blocker of remove) {
      const r = removeDependsOn(body, repo, n, blocker);
      if (r.locked) throw new WriteError(409, `The dependency line of ${prRef(repo, n)} has other text. Edit it on GitHub.`);
      body = r.body;
    }
    for (const blocker of add) body = addDependsOn(body, repo, n, blocker);
    if (body === before) return false;
    await this.call('PATCH', `/repos/${repo}/pulls/${n}`, { body });
    const said = [...(add.length ? [`add dependency on ${add.join(', ')}`] : []), ...(remove.length ? [`remove dependency on ${remove.join(', ')}`] : [])];
    this.opts.audit?.({ repo, number: n, step: said.join(', ') });
    return true;
  }

  /** Every item of a list, at most 10 pages of 100. */
  private async pages(path: string): Promise<unknown[]> {
    const out: unknown[] = [];
    for (let page = 1; page <= 10; page++) {
      const list = (await this.call('GET', `${path}&per_page=100&page=${page}`)).json as unknown[];
      out.push(...list);
      if (list.length < 100) break;
    }
    return out;
  }

  /** The login of the signed-in owner. */
  async me(): Promise<string> {
    const login = ((await this.call('GET', '/user')).json as { login?: string }).login;
    if (!login) throw new WriteError(401, 'GitHub did not say who is signed in.');
    return login;
  }

  /**
   * Sets who a PR is assigned to: adds the logins and takes the others off, so the PR is with exactly them. A refusal has GitHub's own reason.
   * @req FR:reactor/actions/assign
   */
  async assign(repo: string, n: number, logins: string[]): Promise<void> {
    const now = ((await this.call('GET', `/repos/${repo}/issues/${n}`)).json as { assignees?: { login: string }[] }).assignees?.map((a) => a.login) ?? [];
    const drop = now.filter((l) => !logins.some((x) => x.toLowerCase() === l.toLowerCase()));
    if (drop.length) await this.call('DELETE', `/repos/${repo}/issues/${n}/assignees`, { assignees: drop });
    const add = logins.filter((l) => !now.some((x) => x.toLowerCase() === l.toLowerCase()));
    if (add.length) {
      const r = (await this.call('POST', `/repos/${repo}/issues/${n}/assignees`, { assignees: add })).json as { assignees?: { login: string }[] };
      if (!logins.every((l) => r.assignees?.some((a) => a.login.toLowerCase() === l.toLowerCase()))) throw new WriteError(403, `GitHub did not assign ${logins.join(', ')} to ${prRef(repo, n)}. The person may not have access to the repo.`);
    }
    this.opts.audit?.({ repo, number: n, step: `assign ${logins.join(', ') || 'no one'}` });
  }

  /**
   * Asks again the reviewers whose last review asked for changes; the answer lists them. GitHub re-requests only people who reviewed.
   * @req FR:reactor/actions/re-request-review
   */
  async requestReview(repo: string, n: number): Promise<string[]> {
    const rs = ((await this.call('GET', `/repos/${repo}/pulls/${n}/reviews?per_page=100`)).json ?? []) as { user?: { login?: string }; state?: string }[];
    const last = new Map<string, string>();
    for (const r of rs) if (r.user?.login && r.state !== 'COMMENTED') last.set(r.user.login, r.state ?? '');
    const who = [...last].filter(([, s]) => s === 'CHANGES_REQUESTED').map(([l]) => l);
    if (who.length) await this.call('POST', `/repos/${repo}/pulls/${n}/requested_reviewers`, { reviewers: who });
    this.opts.audit?.({ repo, number: n, step: `re-request review ${who.join(', ') || 'no one'}` });
    return who;
  }

  /** The people who can be assigned in a repo, for the hand-off picker. @req FR:reactor/actions/assign.pick */
  async collaborators(repo: string): Promise<{ login: string; name?: string }[]> {
    const r = (await this.call('GET', `/repos/${repo}/assignees?per_page=100`)).json as { login?: string }[];
    return Array.isArray(r) ? r.filter((x) => typeof x.login === 'string').map((x) => ({ login: String(x.login) })) : [];
  }

  /**
   * Takes a draft PR out of draft (ready for review) with the owner's own token. Only GraphQL can: the read checks the PR is a draft the owner may edit, so a refusal has a plain reason.
   * @req FR:reactor/actions/ready
   */
  async markReady(repo: string, n: number): Promise<void> {
    const [o = '', r = ''] = repo.split('/');
    const read = (await this.call('POST', '/graphql', { query: 'query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id isDraft viewerCanUpdate}}}', variables: { o, r, n } })).json as { data?: { repository?: { pullRequest?: { id?: string; isDraft?: boolean; viewerCanUpdate?: boolean } | null } | null }; errors?: { message?: string }[] };
    const pr = read.data?.repository?.pullRequest;
    if (!pr?.id) throw new WriteError(read.errors?.length ? 403 : 404, read.errors?.[0]?.message ?? `${prRef(repo, n)} was not found.`);
    if (!pr.isDraft) throw new WriteError(409, `${prRef(repo, n)} is not a draft.`);
    if (!pr.viewerCanUpdate) throw new WriteError(403, `You cannot edit ${prRef(repo, n)}, so you cannot mark it ready.`);
    const done = (await this.call('POST', '/graphql', { query: 'mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}', variables: { id: pr.id } })).json as { errors?: { message?: string }[] };
    if (done.errors?.length) throw new WriteError(403, done.errors[0]?.message ?? `GitHub did not mark ${prRef(repo, n)} ready.`);
    this.opts.audit?.({ repo, number: n, step: 'take out of draft' });
  }

  /**
   * Takes a label off the PR when it has it, then adds it again, so GitHub fires a new label event for a bot that reads it.
   * @req FR:reactor/actions/bot.rebase.scope
   */
  async refreshLabel(repo: string, n: number, name: string): Promise<void> {
    const on = ((await this.call('GET', `/repos/${repo}/issues/${n}/labels?per_page=100`)).json as { name: string }[]).map((l) => l.name);
    const held = on.find((l) => l.toLowerCase() === name.toLowerCase());
    if (held) {
      try { await this.call('DELETE', `/repos/${repo}/issues/${n}/labels/${enc(held)}`); } catch (e) { if (!(e instanceof WriteError && e.status === 404)) throw e; }
      this.opts.audit?.({ repo, number: n, step: `remove label ${held}` });
    }
    await this.ensureLabel(repo, n, held ?? name);
  }

  /** Whether the PR has the label now. A read only; it never adds the label. @req FR:reactor/sweep-driver/wip.held.status */
  async hasLabel(repo: string, n: number, name: string): Promise<boolean> {
    const on = ((await this.call('GET', `/repos/${repo}/issues/${n}/labels?per_page=100`)).json as { name: string }[]).map((l) => l.name);
    return on.some((l) => l.toLowerCase() === name.toLowerCase());
  }

  /**
   * Adds a label the PR lacks, and says whether it did, so the caller knows to take it off later. Never creates the label.
   * It reads the PR's labels, then the label, then adds: three calls, or one when the PR has the label.
   * @req FR:reactor/sweep-driver/wip.start
   */
  async ensureLabel(repo: string, n: number, name: string): Promise<{ label: string; added: boolean }> {
    const on = ((await this.call('GET', `/repos/${repo}/issues/${n}/labels?per_page=100`)).json as { name: string }[]).map((l) => l.name);
    const held = on.find((l) => l.toLowerCase() === name.toLowerCase());
    if (held) return { label: held, added: false };
    let label = name;
    try { label = ((await this.call('GET', `/repos/${repo}/labels/${enc(name)}`)).json as { name?: string }).name || name; }
    catch (e) { if (e instanceof WriteError && e.status === 404) throw new WriteError(404, `${repo} has no label "${name}". Add the label to the repo first.`); throw e; }
    await this.call('POST', `/repos/${repo}/issues/${n}/labels`, { labels: [label] });
    this.opts.audit?.({ repo, number: n, step: `add label ${label}` });
    return { label, added: true };
  }

  /** Submits a separate review that requests changes; GitHub needs a body for it. */
  async requestChanges(repo: string, n: number, body: string): Promise<void> {
    await this.call('POST', `/repos/${repo}/pulls/${n}/reviews`, { event: 'REQUEST_CHANGES', body });
    this.opts.audit?.({ repo, number: n, step: 'request changes' });
  }

  /**
   * Adds or removes the label of a kind. Without `op`, the PR's own labels decide.
   * `name` replaces the repo's name for the label, such as the policy's Autopilot label.
   */
  async setLabel(repo: string, n: number, kind: FlagKind | 'autopilot', op?: 'add' | 'remove', name?: string, replaces?: FlagKind): Promise<{ label: string; added: boolean }> {
    const names = name ? [name] : labelNames(kind, (await this.repoInfo(repo)).labels);
    const on = ((await this.call('GET', `/repos/${repo}/issues/${n}/labels?per_page=100`)).json as { name: string }[]).map((l) => l.name);
    const held = on.find((l) => names.some((x) => x.toLowerCase() === l.toLowerCase()));
    if (held && op !== 'add' ) {
      try { await this.call('DELETE', `/repos/${repo}/issues/${n}/labels/${enc(held)}`); } catch (e) { if (!(e instanceof WriteError && e.status === 404)) throw e; return { label: held, added: false }; }
      this.opts.audit?.({ repo, number: n, step: `remove label ${held}` });
      return { label: held, added: false };
    }
    if (held) { await this.dropOtherImportance(repo, n, kind, on, replaces); return { label: held, added: true }; }
    if (op === 'remove') return { label: names[0]!, added: false };
    // Never create a label: a repo without it gets a plain message.
    for (const x of names) {
      try {
        const found = (await this.call('GET', `/repos/${repo}/labels/${enc(x)}`)).json as { name?: string };
        const label = found.name || x;
        await this.call('POST', `/repos/${repo}/issues/${n}/labels`, { labels: [label] });
        this.opts.audit?.({ repo, number: n, step: `add label ${label}` });
        await this.dropOtherImportance(repo, n, kind, on, replaces);
        return { label, added: true };
      } catch (e) { if (!(e instanceof WriteError && e.status === 404)) throw e; }
    }
    throw new WriteError(404, `${repo} has no label "${names[0]}". Add the label to the repo first.`);
  }

  /**
   * The importance labels are exclusive: setting one removes the others the PR has, so a double label heals on the next set.
   * A `replaces` kind goes in the same call, so a swap is one action.
   * @req FR:reactor/actions/label.importance
   * @req FR:reactor/actions/label.replace
   */
  private async dropOtherImportance(repo: string, n: number, kind: FlagKind | 'autopilot', on: string[], replaces?: FlagKind): Promise<void> {
    if (!IMPORTANCE.includes(kind) && !replaces) return;
    const cfg = (await this.repoInfo(repo)).labels;
    for (const other of new Set<FlagKind | 'autopilot'>([...(IMPORTANCE.includes(kind) ? IMPORTANCE : []), ...(replaces ? [replaces] : [])])) {
      if (other === kind) continue;
      const held = on.find((l) => labelNames(other, cfg).some((x) => x.toLowerCase() === l.toLowerCase()));
      if (!held) continue;
      try { await this.call('DELETE', `/repos/${repo}/issues/${n}/labels/${enc(held)}`); } catch (e) { if (!(e instanceof WriteError && e.status === 404)) throw e; continue; }
      this.opts.audit?.({ repo, number: n, step: `remove label ${held}` });
    }
  }

  /**
   * The first comment of a PR that holds the marker, or undefined. Reads at most 10 pages.
   * @req FR:reactor/sweep-driver/context.comment
   */
  async findComment(repo: string, n: number, marker: string): Promise<{ id: number; body: string } | undefined> {
    const [main] = await this.marked(repo, n, marker);
    return main && { id: main.id, body: main.body };
  }

  /**
   * The owner's own comments that hold the marker, the fullest first. Another person's comment with the marker is never read, so nobody can plant context for a run.
   * @req FR:reactor/sweep-driver/context.comment.own
   */
  private async marked(repo: string, n: number, marker: string): Promise<{ id: number; node_id?: string; body: string }[]> {
    type C = { id: number; node_id?: string; body?: string; user?: { login?: string } };
    const hits: C[] = [];
    for (let page = 1; page <= 10; page++) {
      const list = (await this.call('GET', `/repos/${repo}/issues/${n}/comments?per_page=100&page=${page}`)).json as C[];
      hits.push(...list.filter((c) => typeof c.body === 'string' && c.body.includes(marker)));
      if (list.length < 100) break;
    }
    if (!hits.length) return [];
    const me = (await this.me()).toLowerCase();
    return (hits.filter((c) => c.user?.login?.toLowerCase() === me) as { id: number; node_id?: string; body: string }[]).sort((a, b) => b.body.length - a.body.length);
  }

  /**
   * Leaves one comment with the marker: each extra one becomes a short stub, hidden as a duplicate. Its old text stays in GitHub's edit history.
   * @req FR:reactor/sweep-driver/context.comment.duplicates
   */
  async tidyComments(repo: string, n: number, marker: string): Promise<{ id: number; body: string } | undefined> {
    const [main, ...extras] = await this.marked(repo, n, marker);
    for (const c of extras) {
      await this.call('PATCH', `/repos/${repo}/issues/comments/${c.id}`, { body: '⚛️ [Catalyst][Reactor] Duplicate of the Reactor notes on this PR.' });
      if (c.node_id) await this.call('POST', '/graphql', { query: 'mutation($id:ID!){minimizeComment(input:{subjectId:$id,classifier:DUPLICATE}){minimizedComment{isMinimized}}}', variables: { id: c.node_id } });
      this.opts.audit?.({ repo, number: n, step: 'hide duplicate context comment' });
    }
    return main && { id: main.id, body: main.body };
  }

  /**
   * Edits the comment that holds the marker in place, or adds it when there is none. The body must hold the marker, so the next write finds it.
   * @req FR:reactor/sweep-driver/context.comment
   * @req FR:reactor/sweep-driver/context.write
   */
  async putComment(repo: string, n: number, marker: string, body: string): Promise<void> {
    if (!body.includes(marker)) throw new WriteError(400, 'The comment has no marker.');
    const found = await this.tidyComments(repo, n, marker);
    if (found) {
      // The same body is no write. @req FR:reactor/sweep-driver/context.write.same
      if (found.body === body) return;
      await this.call('PATCH', `/repos/${repo}/issues/comments/${found.id}`, { body });
      this.opts.audit?.({ repo, number: n, step: 'edit context comment' });
    } else {
      await this.call('POST', `/repos/${repo}/issues/${n}/comments`, { body });
      this.opts.audit?.({ repo, number: n, step: 'add context comment' });
    }
  }
}

interface PullNode { number: number; title?: string; body?: string | null; base?: { ref?: string }; head?: { ref?: string; repo?: { full_name?: string } | null }; milestone?: { title?: string } | null }

const openPrOf = (repo: string, p: PullNode): OpenPr => ({
  repo, number: p.number, title: p.title ?? '', body: p.body ?? '', baseRef: p.base?.ref ?? '', headRef: p.head?.ref ?? '',
  fork: (p.head?.repo?.full_name ?? '').toLowerCase() !== repo.toLowerCase(), ...(p.milestone?.title ? { milestone: p.milestone.title } : {}),
});

const milestoneOf = (m: { number: number; title: string; due_on?: string | null }): Milestone => ({ number: m.number, title: m.title, ...(m.due_on ? { dueOn: m.due_on } : {}) });

/** Throws the plain reason for a refused request. */
function refuse(status: number, json: unknown): never {
  const said = typeof (json as { message?: unknown })?.message === 'string' ? String((json as { message: string }).message).slice(0, 200) : '';
  const plain: Record<number, string> = { 401: 'GitHub did not accept the sign-in. Check the account in Settings.', 403: 'GitHub says this sign-in cannot do that here.', 404: 'GitHub cannot find that.' };
  throw new WriteError(status, (status === 422 || status === 403) && said ? said : plain[status] ?? `GitHub request failed (${status}).`);
}
