/**
 * Suggested tasks: separate work that a PR session finds or the owner names. Reactor lists it, the owner approves it (or a narrow policy does),
 * and each one starts as a fresh session in the target repo through the one driver, guard, and governor.
 * @req FR:reactor/followups/report
 * @req FR:reactor/followups/list
 * @req FR:reactor/followups/start
 * @req FR:reactor/followups/policy
 * @req FR:reactor/followups/own
 * @req FR:reactor/followups/track
 */
import { readJsonFile } from './atomic';
import { existsSync, readFileSync } from 'node:fs';
import { AUTO_PER_HOUR, FOLLOWUP_KINDS, autoSafe, followupId, followupMarker, followupsAuto, parseFollowupLines, repoAllowed, repoOf, sameCause, notTheOwners, sameWork, sourcePaths, type Followup, type FollowupKind } from '@xerilium/catalyst-queue/followups';
import { prLabel } from '@xerilium/catalyst-queue/settings';
import { writeAtomic } from './actions';
import { REACTOR_PREFIX } from './driver/context';
import type { Work } from './driver/executor';
import type { HistoryEntry, Notice } from './driver/types';
import { reactorPath } from './userdir';
import { DROP_MS, HOUR_MS } from './limits';
export { DROP_MS };

export type { Followup } from '@xerilium/catalyst-queue/followups';

/** The file of the suggested tasks: `REACTOR_FOLLOWUPS_FILE`, else `~/.xe/reactor/followups.json`. @req FR:reactor/followups/track.keep */
export const followupsFile = (env: NodeJS.ProcessEnv = process.env): string => env.REACTOR_FOLLOWUPS_FILE || reactorPath('followups.json');


export interface FollowupDeps {
  file?: string;
  now?: () => number;
  values: () => Record<string, string>;
  /** The known repos of Reactor. @req FR:reactor/queue/policy.repos */
  repos: () => string[];
  /** The Catalyst repo of the owner, when known. @req FR:reactor/followups/repo.catalyst */
  catalystRepo: () => string | undefined;
  /** True while Auto-sweep is on and not paused. @req FR:reactor/followups/policy.off */
  autoOn: () => boolean;
  /** The link of an open PR or issue of the repo that carries the tracking marker of the id. @req FR:reactor/followups/report.dedupe.open */
  openMatch?: (repo: string, id: string) => Promise<string | undefined>;
  /** The open and merged PRs of a repo, to drop a task one of them already fixes. @req FR:reactor/followups/report.dedupe.fixed */
  prs?: (repo: string) => Promise<{ url: string; title: string; body?: string }[]>;
  /** True when the PR is merged or closed. @req FR:reactor/followups/track.drop */
  sourceClosed?: (pr: string) => boolean;
  /** The paths a PR changes, when they can be read. @req FR:reactor/followups/report.scope */
  prFiles?: (pr: string) => Promise<string[] | undefined>;
  /** True when a local copy of the repo exists. */
  hasRepo?: (repo: string) => boolean | Promise<boolean>;
  /** Clones the repo into the cache folder. @req FR:reactor/followups/repo.clone */
  clone?: (repo: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Posts a comment on a PR as the owner. @req FR:reactor/followups/own.post */
  post?: (pr: string, text: string) => Promise<void>;
  history?: (e: HistoryEntry) => void;
  names?: () => string | undefined;
  /** Called when the state changed, so the driver looks again. */
  changed?: () => void;
  /** Writes the Suggested tasks section of the PR context. @req FR:reactor/followups/report.context */
  context?: { setFollowups(key: string, lines: string[]): Promise<void> };
  log?: (event: string, fields: Record<string, unknown>) => void;
}

export interface OwnInput { pr: string; repo: string; kind: string; text: string; anyway?: boolean }
export type OwnResult = { ok: true; followup: Followup } | { ok: false; status: number; message: string; match?: Followup };
export type ActResult = { ok: true; followup: Followup } | { ok: false; status: number; message: string };

export interface Followups {
  list(): Followup[];
  /** The suggested tasks a PR found or started. */
  forPr(pr: string): Followup[];
  /** Reads the suggested task lines of a finished run of the PR `pr`. `followup` is the id when a suggested task session wrote the report. @req FR:reactor/followups/report.parse */
  report(pr: string, text: string | undefined, o?: { followup?: string }): Promise<void>;
  /** Auto-start, clone, restart, and drop steps; cheap, and safe to call at each look. */
  tick(): void;
  /** The suggested tasks that wait to start, as work for the driver. @req FR:reactor/followups/start.session */
  pending(): Work[];
  started(id: string, run: string): void;
  /** The session of a task was adopted after a restart. @req FR:reactor/followups/track.keep.adopt */
  resumed(id: string, run: string): void;
  ended(id: string, o: { status: 'done' | 'failed' | 'cancelled' | 'timeout' | 'gaveup'; error?: string }): void;
  start(id: string): ActResult;
  dismiss(id: string): ActResult;
  edit(id: string, brief: string): ActResult;
  startOwn(i: OwnInput): Promise<OwnResult>;
  /** The repos the Comment box offers for a PR, and the Catalyst repo. @req FR:reactor/followups/own.option.repos */
  options(pr: string): { repos: string[]; catalyst?: string };
  /** One notice for each source PR with suggested tasks that wait. @req FR:reactor/followups/list.notice */
  notices(): Notice[];
}

const lc = (s: string | undefined) => (s ?? '').toLowerCase();
const clip = (s: string | undefined, n = 200): string | undefined => { const t = s?.replace(/\s+/g, ' ').trim(); return t ? (t.length > n ? `${t.slice(0, n - 1)}…` : t) : undefined; };
const prUrl = (pr: string): string => { const [repo = '', n = ''] = pr.split('#'); return `https://github.com/${repo}/pull/${n}`; };
const LINK = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+/;

/** The words of a state, for the context lines. */
const STATE_WORD: Record<Followup['state'], string> = { waiting: 'Waiting', 'not-allowed': 'Not allowed', 'already-open': 'Already open', queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', dismissed: 'Dismissed' };

/**
 * The action of a suggested task by its kind: a fix, a change of an existing feature, or a new feature. An issue takes the action of the matching change and ends with an issue.
 * @req FR:reactor/followups/start.session.action
 */
export function followupAction(f: Pick<Followup, 'kind' | 'title' | 'brief'>): '/catalyst:fix' | '/catalyst:change' | '/catalyst:create' {
  if (f.kind === 'catalyst-fix') return '/catalyst:fix';
  const text = `${f.title} ${f.brief}`;
  return /\b(add|new|create|introduce)\b/i.test(f.title) && !/\b(fix|change|update|rename|refactor|remove|replace)\b/i.test(text) ? '/catalyst:create' : '/catalyst:change';
}

/**
 * The task of the fresh session of a suggested task: the action, the brief, the link to the source PR, and the rules.
 * @req FR:reactor/followups/start.session
 * @req FR:reactor/followups/start.session.draft
 * @req FR:reactor/followups/start.session.create
 * @req FR:reactor/followups/track.marker
 */
export function followupTask(f: Followup): string {
  const source = f.sources[0];
  return [
    `${followupAction(f)} ${f.title}`,
    '',
    f.brief || f.title,
    '',
    `This is a suggested task. You start fresh with no other context. The work belongs in ${f.repo}.${source ? ` The PR that found it: ${prUrl(source.pr)}.` : ''}`,
    f.kind === 'issue'
      ? `End with one GitHub issue in ${f.repo} that states the work. Open no PR and change no code.`
      : `Do the work in this working folder, push a branch, and open one PR in ${f.repo} as a draft. Never mark it Ready, add a label, add Autopilot, or merge it.`,
    // @req FR:reactor/followups/start.session.scope
    ...(source ? [`If this work is in the scope of that PR, change nothing and open no PR; say so in your report.`] : []),
    `Put this line in the body of the issue or PR you create: ${followupMarker(f.id)}`,
  ].join('\n');
}

/** The file paths a brief names: a folder, a name, and an ending. */
const pathsOf = (s: string): string[] => s.match(/\.?[\w-]+(?:[./][\w-]+)*\/[\w.-]*\.[A-Za-z0-9]+/g) ?? [];

export function createFollowups(d: FollowupDeps): Followups {
  const now = d.now ?? Date.now;
  const file = d.file ?? followupsFile();
  const log = d.log ?? (() => undefined);
  let items: Followup[] = [];
  /** When all sources of a suggested task were first seen closed. */
  const closedAt = new Map<string, number>();
  const ready = new Set<string>();
  const cloning = new Set<string>();

  const load = () => {
    try {
      if (!existsSync(file)) return;
      const j = readJsonFile(file) as { items?: unknown };
      for (const x of Array.isArray(j.items) ? j.items : []) {
        const f = x as Followup;
        if (f && typeof f.id === 'string' && typeof f.repo === 'string' && (FOLLOWUP_KINDS as readonly string[]).includes(f.kind) && typeof f.title === 'string' && Array.isArray(f.sources)) items.push({ ...f, brief: typeof f.brief === 'string' ? f.brief : '' });
      }
    } catch { /* an unreadable file starts with none */ }
    // A session that ran when Reactor stopped is gone, and never starts again by itself. @req FR:reactor/followups/track.keep.restart
    for (const f of items) if (f.state === 'running') { f.state = 'failed'; f.reason = 'Reactor stopped while this ran'; delete f.run; }
  };
  load();
  const save = () => { try { writeAtomic(file, { v: 1, items }); } catch (e) { log('followups.save', { error: e instanceof Error ? e.message : String(e) }); } };
  const touch = (prs: string[] = []) => {
    save();
    d.changed?.();
    for (const pr of new Set(prs)) syncContext(pr);
  };

  /** The Suggested tasks section of the PR context of a source PR. @req FR:reactor/followups/report.context @req FR:reactor/followups/start.link */
  const lineOf = (f: Followup): string => `[Suggested task ${STATE_WORD[f.state]}] ${f.repo} (${f.kind}): ${f.title}${f.url ? ` ${f.url}` : f.reason && (f.state === 'failed' || f.state === 'already-open' || f.state === 'not-allowed') ? ` - ${f.reason}` : ''}`;
  const syncContext = (pr: string) => {
    if (!d.context || !pr.includes('#')) return;
    const lines = items.filter((f) => f.sources.some((s) => lc(s.pr) === lc(pr)) && f.state !== 'dismissed').map(lineOf);
    void d.context.setFollowups(pr, lines).catch((e: unknown) => log('followups.context', { key: pr, error: e instanceof Error ? e.message : String(e) }));
  };

  const catalyst = () => d.catalystRepo();
  const ctxOf = (f: Pick<Followup, 'sources'>) => ({ source: f.sources.map((s) => repoOf(s.pr)).find(Boolean), known: d.repos(), ...(catalyst() ? { catalyst: catalyst()! } : {}) });
  /** The repo may take a session now: the allow-list of every source. @req NFR:reactor/followups/safe */
  const allowedNow = (f: Followup): boolean => f.sources.some((s) => repoAllowed(f.repo, { source: repoOf(s.pr), known: d.repos(), ...(catalyst() ? { catalyst: catalyst()! } : {}) }));
  const find = (id: string) => items.find((f) => f.id === id);
  const fresh = (f: Followup): Followup => ({ ...f, sources: f.sources.map((s) => ({ ...s })) });
  const label = (pr: string) => prLabel(pr, d.values()['queue.names']);
  const note = (f: Followup, what: string, outcome: 'done' | 'failed', cause?: string) => {
    const src = f.sources[0]?.pr;
    d.history?.({ key: f.repo, kind: 'action', action: 'followup', what, outcome, ...(cause ? { cause } : {}), items: [`Source: ${src ? label(src) : 'you'}`, `Repo: ${f.repo}`, `Kind: ${f.kind}`, ...(f.url ? [f.url] : [])] });
  };
  /** Another suggested task that is the same item: the same id, or the same kind and repo with the same cause. @req FR:reactor/followups/report.dedupe */
  const match = (f: Pick<Followup, 'id' | 'repo' | 'kind' | 'brief'>): Followup | undefined =>
    items.find((x) => x.id === f.id) ?? (f.brief ? items.find((x) => x.kind === f.kind && lc(x.repo) === lc(f.repo) && x.brief && sameCause(x.brief, f.brief)) : undefined);

  /** Work whose every named file is a file of the source PR belongs on that PR. @req FR:reactor/followups/report.scope */
  const inScope = async (repo: string, source: string, brief: string): Promise<boolean> => {
    const paths = pathsOf(brief);
    if (!paths.length || !source.includes('#') || lc(repo) !== lc(repoOf(source))) return false;
    const files = await d.prFiles?.(source).catch(() => undefined);
    return !!files && paths.every((p) => files.some((x) => x === p || x.endsWith(`/${p}`)));
  };

  /** The open or merged PR that already does the work of a task; never a PR that found it. @req FR:reactor/followups/report.dedupe.fixed */
  const fixedBy = async (f: Pick<Followup, 'repo' | 'title' | 'brief' | 'sources'>): Promise<string | undefined> => {
    const list = await d.prs?.(f.repo).catch(() => undefined);
    const own = new Set(f.sources.map((s) => prUrl(s.pr).toLowerCase()));
    return list?.find((x) => !own.has(x.url.toLowerCase()) && (sameWork(x.title, f.title) || (!!f.brief && !!x.body && sameCause(x.body, f.brief))))?.url;
  };
  /** A task of Catalyst, of Reactor, or of a branch of Reactor leaves the list, with one History line. @req FR:reactor/followups/list.owner */
  const notYours = (f: Followup): boolean => {
    const why = notTheOwners(f, f.sources[0] ? repoOf(f.sources[0].pr) : undefined, catalyst());
    if (!why || f.sources.some((s) => s.origin === 'owner')) return false;
    f.state = 'dismissed'; f.reason = why;
    note(f, `Kept a suggested task off your list, because it is not yours: ${f.title}`, 'done');
    return true;
  };
  /** When each waiting task was last looked at. */
  const looked = new Map<string, number>();

  const ingest = async (pr: string, text: string | undefined, o: { followup?: string }): Promise<void> => {
    const parent = o.followup ? find(o.followup) : undefined;
    // The URL of what a suggested task session created. @req FR:reactor/followups/start.link
    if (parent) { const url = LINK.exec(text ?? '')?.[0]; if (url) { parent.url = url; save(); } }
    const source = parent?.sources[0]?.pr ?? pr;
    const { items: lines, bad } = parseFollowupLines(text, { repo: /^(.+)#\d+$/.exec(source)?.[1] });
    for (const reason of bad) d.history?.({ key: source, kind: 'check', action: 'followup', what: `Dropped a suggested task line: ${reason}`, outcome: 'done' });
    const touched: string[] = [source];
    for (const l of lines) {
      const repo = l.kind === 'catalyst-fix' && catalyst() ? catalyst()! : l.repo;
      const id = followupId(repo, l.kind, l.title);
      const brief = sourcePaths(l.brief);
      const have = match({ id, repo, kind: l.kind, brief });
      if (have) {
        // A rerun or a second report adds its PR as a source and starts nothing. @req FR:reactor/followups/track.rerun
        if (!have.sources.some((s) => lc(s.pr) === lc(source))) {
          have.sources.push({ pr: source, origin: 'report' });
          if (have.state === 'dismissed') { have.state = 'waiting'; delete have.reason; }
          touched.push(source);
        }
        continue;
      }
      const f: Followup = { id, repo, kind: l.kind, title: l.title, brief, sources: [{ pr: source, origin: 'report' }], state: 'waiting', at: new Date(now()).toISOString(), ...(parent ? { nospawn: true } : {}) };
      if (notYours(f)) { items.push(f); continue; }
      if (!repoAllowed(repo, ctxOf(f))) { f.state = 'not-allowed'; f.reason = 'That repo is not one Reactor works in'; }
      else if (l.kind === 'pr' && await inScope(repo, source, l.brief)) { f.state = 'not-allowed'; f.reason = `It changes only files of ${label(source)}, so it is fixed on that PR, not in a second one`; }
      else {
        looked.set(id, now());
        const url = (await d.openMatch?.(repo, id).catch(() => undefined)) ?? (await fixedBy(f));
        if (url) { f.state = 'already-open'; f.reason = url; f.url = url; }
      }
      f.noticed = f.state === 'waiting';
      items.push(f);
    }
    touch(touched);
  };

  const startNow = (f: Followup, by: 'owner' | 'auto') => {
    f.state = 'queued';
    delete f.reason; delete f.run;
    if (by === 'auto') f.autoAt = new Date(now()).toISOString();
  };

  return {
    list: () => items.map(fresh),
    forPr: (pr) => items.filter((f) => f.sources.some((s) => lc(s.pr) === lc(pr))).map(fresh),
    report: (pr, text, o = {}) => ingest(pr, text, o),

    tick() {
      let changed = false;
      const prs: string[] = [];
      // A suggested task of a closed or merged PR goes after 30 days. @req FR:reactor/followups/track.drop
      if (d.sourceClosed) {
        for (const f of [...items]) {
          if (f.state === 'queued' || f.state === 'running') continue;
          if (f.sources.length && f.sources.every((s) => d.sourceClosed!(s.pr))) {
            const since = closedAt.get(f.id) ?? now();
            closedAt.set(f.id, since);
            if (now() - since >= DROP_MS) { items = items.filter((x) => x !== f); closedAt.delete(f.id); changed = true; }
          } else closedAt.delete(f.id);
        }
      }
      // A task that waits is looked at again each hour, and one of the older rules leaves. @req FR:reactor/followups/report.dedupe.fixed @req FR:reactor/followups/list.owner
      for (const f of items) {
        if (f.state !== 'waiting') continue;
        if (notYours(f)) { changed = true; continue; }
        if (!d.prs || now() - (looked.get(f.id) ?? 0) < HOUR_MS) continue;
        looked.set(f.id, now());
        void fixedBy(f).then((url) => { if (url && f.state === 'waiting') { f.state = 'already-open'; f.reason = url; f.url = url; touch(f.sources.map((s) => s.pr)); } });
      }
      // The copy of the repo: a missing one is cloned first. @req FR:reactor/followups/repo.clone
      for (const f of items) {
        if (f.state !== 'queued' || ready.has(f.id)) continue;
        if (!d.hasRepo || !d.clone) { ready.add(f.id); continue; }
        if (cloning.has(f.id)) continue;
        cloning.add(f.id);
        const clone = d.clone;
        const go = (has: boolean) => {
          if (has) { cloning.delete(f.id); ready.add(f.id); touch(); return; }
          // @req FR:reactor/followups/repo.clone.state
          f.reason = `Cloning ${f.repo}`;
          touch(f.sources.map((s) => s.pr));
          void clone(f.repo).then((r) => {
            cloning.delete(f.id);
            // @req FR:reactor/followups/repo.clone.fail
            if (r.ok) { ready.add(f.id); delete f.reason; } else { f.state = 'failed'; f.reason = clip(r.error) ?? `No access to ${f.repo}`; note(f, 'Suggested task not started', 'failed', f.reason); }
            touch(f.sources.map((s) => s.pr));
          });
        };
        const has = d.hasRepo(f.repo);
        if (typeof has === 'boolean') go(has); else void has.then(go, () => go(false));
      }
      // Auto-start: the narrow policy, off by default. @req FR:reactor/followups/policy.auto @req FR:reactor/followups/policy.off
      if (followupsAuto(d.values()) === 'safe' && d.autoOn()) {
        for (const f of items) {
          const src = f.sources[0];
          if (!src || src.origin !== 'report' || !autoSafe(f, repoOf(src.pr), catalyst()) || !allowedNow(f)) continue;
          const recent = items.filter((x) => x.autoAt && now() - Date.parse(x.autoAt) < HOUR_MS).length;
          const samePr = items.some((x) => x.autoAt && lc(x.sources[0]?.pr) === lc(src.pr));
          if (recent >= AUTO_PER_HOUR || samePr) continue;
          startNow(f, 'auto');
          note(f, `Started a suggested task by itself: ${f.title}`, 'done');
          prs.push(src.pr);
          changed = true;
        }
      }
      if (changed) { save(); d.changed?.(); for (const pr of prs) syncContext(pr); }
    },

    pending() {
      const out: Work[] = [];
      for (const f of items) {
        if (f.state !== 'queued' || !ready.has(f.id) || f.run) continue;
        if (!allowedNow(f)) { f.state = 'not-allowed'; f.reason = 'That repo is not one Reactor works in'; save(); continue; }
        out.push({ id: `followup:${f.id}`, key: f.repo, kind: 'assist', repoClass: 'other', at: f.at, task: followupTask(f), followup: f.id, runIn: 'local' });
      }
      return out.sort((a, b) => a.at.localeCompare(b.at));
    },

    started(id, run) {
      const f = find(id);
      if (!f) return;
      f.state = 'running'; f.run = run; delete f.reason;
      note(f, `Started a suggested task: ${f.title}`, 'done');
      touch(f.sources.map((s) => s.pr));
    },

    resumed(id, run) {
      const f = find(id);
      if (!f) return;
      f.state = 'running'; f.run = run; delete f.reason;
      touch(f.sources.map((s) => s.pr));
    },

    ended(id, o) {
      const f = find(id);
      if (!f) return;
      delete f.run;
      if (o.status === 'done') { f.state = 'done'; delete f.reason; note(f, `Finished a suggested task: ${f.title}`, 'done'); }
      else {
        f.state = 'failed';
        f.reason = clip(o.error) ?? (o.status === 'cancelled' ? 'The session was stopped.' : 'The session did not finish.');
        note(f, `Suggested task: ${f.title}`, 'failed', f.reason);
      }
      ready.delete(id);
      touch(f.sources.map((s) => s.pr));
    },

    start(id) {
      const f = find(id);
      if (!f) return { ok: false, status: 404, message: 'That suggested task is gone.' };
      if (f.state !== 'waiting' && f.state !== 'failed') return { ok: false, status: 409, message: `A suggested task that is ${STATE_WORD[f.state].toLowerCase()} cannot start.` };
      if (!allowedNow(f)) { f.state = 'not-allowed'; f.reason = 'That repo is not one Reactor works in'; touch(f.sources.map((s) => s.pr)); return { ok: false, status: 403, message: f.reason }; }
      ready.delete(f.id);
      startNow(f, 'owner');
      touch(f.sources.map((s) => s.pr));
      return { ok: true, followup: fresh(f) };
    },

    dismiss(id) {
      const f = find(id);
      if (!f) return { ok: false, status: 404, message: 'That suggested task is gone.' };
      if (f.state === 'queued' || f.state === 'running') return { ok: false, status: 409, message: 'It already started.' };
      f.state = 'dismissed'; delete f.reason;
      touch(f.sources.map((s) => s.pr));
      return { ok: true, followup: fresh(f) };
    },

    edit(id, brief) {
      const f = find(id);
      if (!f) return { ok: false, status: 404, message: 'That suggested task is gone.' };
      if (f.state !== 'waiting') return { ok: false, status: 409, message: 'Only a suggested task that waits can change.' };
      f.brief = brief.trim().slice(0, 4000);
      save();
      d.changed?.();
      return { ok: true, followup: fresh(f) };
    },

    options(pr) {
      const c = catalyst();
      const repos = [...new Set([repoOf(pr), ...d.repos(), ...(c ? [c] : [])].filter(Boolean).map((r) => r))];
      const seen = new Set<string>();
      return { repos: repos.filter((r) => !seen.has(lc(r)) && !!seen.add(lc(r))), ...(c ? { catalyst: c } : {}) };
    },

    async startOwn(i) {
      const text = i.text?.trim() ?? '';
      if (!text) return { ok: false, status: 400, message: 'Write the comment first. It is the brief of the suggested task.' };
      if (!(FOLLOWUP_KINDS as readonly string[]).includes(i.kind)) return { ok: false, status: 400, message: 'Pick pr, issue, or catalyst-fix.' };
      const kind = i.kind as FollowupKind;
      if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+#\d+$/.test(i.pr)) return { ok: false, status: 400, message: 'That is not a PR.' };
      // The allow-list holds for the owner too. @req FR:reactor/followups/own.dedupe.allow
      if (!repoAllowed(i.repo, { source: repoOf(i.pr), known: d.repos(), ...(catalyst() ? { catalyst: catalyst()! } : {}) })) return { ok: false, status: 403, message: 'Reactor does not work in that repo. Pick one from the list.' };
      if (kind === 'catalyst-fix' && lc(i.repo) !== lc(catalyst())) return { ok: false, status: 400, message: 'catalyst-fix is for the Catalyst repo only.' };
      const title = clip(text.split(/\r?\n/).find((l) => l.trim()) ?? text, 80)!;
      const id = followupId(i.repo, kind, title);
      const have = match({ id, repo: i.repo, kind, brief: text });
      // A match is shown, never merged away in silence. @req FR:reactor/followups/own.dedupe
      if (have && !i.anyway) return { ok: false, status: 409, message: 'A suggested task like this exists.', match: fresh(have) };
      let open: string | undefined;
      if (!have && !i.anyway) open = await d.openMatch?.(i.repo, id).catch(() => undefined);
      if (open) return { ok: false, status: 409, message: 'An open PR or issue already tracks this.', match: { id, repo: i.repo, kind, title, brief: text, sources: [{ pr: i.pr, origin: 'owner' }], state: 'already-open', reason: open, url: open, at: new Date(now()).toISOString() } };
      if (have && (have.state === 'queued' || have.state === 'running')) return { ok: false, status: 409, message: 'That suggested task is already running.', match: fresh(have) };
      // The comment goes first, with the Reactor prefix. @req FR:reactor/followups/own.post
      if (!d.post) return { ok: false, status: 501, message: 'This version of Reactor cannot post comments.' };
      try { await d.post(i.pr, `${REACTOR_PREFIX} Starting a suggested task (${kind}) in ${i.repo}.\n\n${text}`); }
      catch (e) { return { ok: false, status: 502, message: `The comment was not posted: ${clip(e instanceof Error ? e.message : String(e)) ?? 'GitHub did not answer.'}` }; }
      let f = have && have.id === id ? have : undefined;
      if (!f) { f = { id, repo: i.repo, kind, title, brief: text, sources: [], state: 'waiting', at: new Date(now()).toISOString() }; items.push(f); }
      if (!f.sources.some((s) => lc(s.pr) === lc(i.pr) && s.origin === 'owner')) f.sources.push({ pr: i.pr, origin: 'owner' });
      f.brief = text;
      delete f.nospawn;
      ready.delete(f.id);
      startNow(f, 'owner');
      touch(f.sources.map((s) => s.pr));
      return { ok: true, followup: fresh(f) };
    },

    /** One info notice for every suggested task that waits; it updates in place and leaves when none waits. @req FR:reactor/followups/list.notice */
    notices() {
      const waiting = items.filter((f) => f.state === 'waiting' && f.noticed);
      if (!waiting.length) return [];
      const n = waiting.length;
      const prs = [...new Set(waiting.flatMap((f) => (f.sources[0] ? [label(f.sources[0].pr)] : [])))];
      const at = waiting.map((f) => f.at).sort().at(-1)!;
      return [{
        id: 'followups', at, kind: 'info' as const,
        text: `${n} suggested ${n === 1 ? 'task' : 'tasks'} from AI`,
        details: { explain: `The AI found ${n} suggested ${n === 1 ? 'task' : 'tasks'} that wait for you. Review them in Focus, or open the list to start or dismiss each one.`, prs },
        // @req FR:reactor/followups/list.notice.focus @req FR:reactor/followups/list.notice.list
        action: { label: 'Review in Focus', open: 'focus-suggested' as const },
        action2: { label: 'Open list', open: 'suggested-list' as const },
      }];
    },
  };
}
