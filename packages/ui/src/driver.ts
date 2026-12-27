/**
 * The sweep driver as the page sees it: the state, the runs, the history of the meters, and the log of holds, kept from the polls.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAutoRun, type AutoRun } from './autoRun';
import { emptyHistory, heldReason, pushHistory, type DriverView, type History, type Run, type Usage, type Verification } from './capacity';
import type { QueueHost } from './host';
import { t } from './strings';
import { errorText } from './errorText';

/** The poll, never faster than 5 seconds. @req FR:reactor/sweep-driver/gauge.live.rate */
export const POLL_MS = 5000;
const LOG_MAX = 50;

/** One queued AI request or saved comment, which Monitoring lists with Cancel. @req FR:reactor/sweep-driver/monitor.queued */
export interface Queued { key: string; kind: 'review' | 'sweep' | 'assist' | 'autopilot' | 'comment'; at: string; /** The text of a saved comment. */ text?: string }
/** How a session started. @req FR:reactor/sweep-driver/view.sessions */
export type SessionKind = 'desktop' | 'cli' | 'reactor' | 'cloud' | 'other';
/** One agent session on the machine. `id` is the run id for a Reactor run, else `pid:{pid}`. @req FR:reactor/sweep-driver/view.sessions */
export interface Session { id: string; /** The title or first prompt when known, else the folder name. */ name: string; kind: SessionKind; /** `Claude Desktop`, `CLI`, `Reactor run`, or `Other`. */ kindLabel: string; /** The last folder name; empty when not known. */ folder: string; /** ISO 8601, from the process start. */ startedAt: string; cpu: number; memMB: number; status: 'active' | 'idle'; owner: 'reactor' | 'outside'; pid: number; /** True only for a session Reactor started. */ stoppable: boolean; /** The session that started it, when known. */ parentId?: string; /** The link of a cloud session. */ url?: string; /** True while the host can save the work of the session before it stops it. @req FR:reactor/sweep-driver/monitor.procs.stop */ canSaveStop?: boolean; /** The repo, PR number, and PR title of its run; an older host leaves them out. @req FR:reactor/sweep-driver/monitor.procs.detail */ repo?: string; number?: number; title?: string; /** The literal command that started it. */ command?: string }
/** One dev server on the machine. @req FR:reactor/sweep-driver/view.servers */
export interface Server { /** The PR of a live test: `owner/repo#n`, and its parts. @req FR:reactor/sweep-driver/servers.context */ key?: string; repo?: string; number?: number; kind?: 'live' | 'session' | 'other'; url?: string; project?: string; /** True only for a server Reactor started. */ stoppable?: boolean; pid: number; /** The program and stem, with `…` for the arguments. */ command: string; port?: number; /** The last folder name. */ cwd?: string; owner: 'reactor' | 'outside'; /** The `Session.id` that started it, when found. */ sessionId?: string; cpu: number; memMB: number; startedAt: string }
/** The folders Reactor works in. `root` is read-only, with `~` for the home folder. @req FR:reactor/sweep-driver/view.workspace */
export interface Workspace { root: string; worktrees: number; branches: number; /** The worktrees and the cache clones. */ diskMB: number; /** The worktrees alone. @req FR:reactor/sweep-driver/monitor.storage */ worktreeMB?: number; /** The system storage; absent when it cannot be read. @req FR:reactor/sweep-driver/monitor.storage */ volume?: { usedMB: number; totalMB: number }; /** The size limit of the worktrees, in GB. */ limitGB?: number }
/** What the host asked GitHub for. @req FR:reactor/sweep-driver/monitor.github */
export interface GithubView { lastHour: { requests: number; notModified: number; graphql: number }; /** Requests for each hour, oldest first; the last ends now. */ hours: number[]; quota: { resource: string; /** The name to show, such as REST or GraphQL. */ label?: string; used: number; limit: number; resetAt?: string }[] }
/** One History entry that is not a run or a hold. @req FR:reactor/sweep-driver/context.history */
export interface Note { at: string; key: string; kind: 'followups' | 'context' | 'status' | 'config' | 'action' | 'check'; text: string; items?: string[]; /** An owner click or a step with no AI: its icon id, outcome, cause, PR, and local time with zone. @req FR:reactor/sweep-driver/monitor.table.step */ action?: string; outcome?: 'done' | 'failed'; cause?: string; repo?: string; number?: number; title?: string; when?: string; /** The old and the new value of a `config` note. @req FR:reactor/sweep-driver/config.history */ from?: string; to?: string; by?: 'owner' }
/** One thing the owner must fix; the page puts each new `id` in the Notifications tray. @req FR:reactor/sweep-driver/verify.notice */
/** What a notice offers beyond its short text. Mirrors the host. @req FR:reactor/board-page/notify.details.flyout */
export interface NoticePayload { explain: string; step?: string; cause?: string; tried?: string; prs?: string[]; runLog?: boolean; choices?: { label: string; path: string }[] }
export interface DriverNotice { id: string; /** More than the short text: a notice with none shows no Details link. */ details?: NoticePayload; /** A state, not an event: the tray shows it once, with no toast. @req FR:reactor/board-page/notify.persistent */ persistent?: boolean; at: string; kind: 'info' | 'warning' | 'error'; text: string; /** The group of the host: a code and a repo, with no PR number; an older host has none. @req FR:reactor/board-page/notify.group.host */ group?: string; /** The title of the group. */ groupTitle?: string; fix?: string; /** The one action that fixes it. @req FR:reactor/board-page/notify.action */ action?: NoticeAction; /** A second, quiet action. @req FR:reactor/board-page/notify.cta */ action2?: NoticeAction; /** When its cause cleared, and what fixed it. @req FR:reactor/board-page/notify.resolved */ resolved?: { at: string; outcome: string } }
/** A host route the page posts to, or a page step it opens. Mirrors the host. @req FR:reactor/sweep-driver/block.notice.action */
export interface NoticeAction { label: string; path?: string; open?: 'auto-setup' | 'details' | 'storage' | 'focus-suggested' | 'suggested-list' | 'focus-decisions' }
/** The details of a notice. Mirrors the host. @req FR:reactor/board-page/notify.details */
export interface NoticeDetail extends DriverNotice { key?: string; label?: string; url?: string; output?: string }
/** The choices of a setup prompt. Mirrors the host. @req FR:reactor/sweep-driver/cloud.hold.choices */
export type PromptChoiceId = 'setup' | 'local-pr' | 'local-repo' | 'local-collection' | 'local-all';
/** One choice the owner must make before held cloud work runs. Mirrors the host. @req FR:reactor/sweep-driver/$prompt */
export interface DriverPrompt { id: string; at: string; kind: 'cloud-setup'; repo: string; collection: string; /** The held PRs, `owner/repo#n`. */ keys: string[]; text: string; missing: string[]; choices: { id: PromptChoiceId; label: string }[]; started?: boolean }

/** Sample sessions for tests and previews. */
export const FIXTURE_SESSIONS: Session[] = [
  { id: 'run-1', name: 'Sweep acme/api#54', kind: 'reactor', kindLabel: 'Reactor run', folder: 'run-1', startedAt: '2026-12-17T10:00:00.000Z', cpu: 12.5, memMB: 410, status: 'active', owner: 'reactor', pid: 4101, stoppable: true },
  { id: 'pid:3001', name: 'Fix the login redirect', kind: 'desktop', kindLabel: 'Claude Desktop', folder: 'web', startedAt: '2026-12-17T08:30:00.000Z', cpu: 0.2, memMB: 280, status: 'idle', owner: 'outside', pid: 3001, stoppable: false },
  { id: 'pid:3002', name: 'catalyst', kind: 'cli', kindLabel: 'CLI', folder: 'catalyst', startedAt: '2026-12-17T09:15:00.000Z', cpu: 4, memMB: 190, status: 'active', owner: 'outside', pid: 3002, stoppable: false },
];
/** Sample servers for tests and previews. */
export const FIXTURE_SERVERS: Server[] = [
  { pid: 4120, command: 'node vite …', port: 5173, cwd: 'run-1', owner: 'reactor', sessionId: 'run-1', cpu: 1.1, memMB: 120, startedAt: '2026-12-17T10:02:00.000Z' },
  { pid: 3050, command: 'node next dev …', port: 3000, cwd: 'web', owner: 'outside', sessionId: 'pid:3001', cpu: 0.4, memMB: 300, startedAt: '2026-12-17T08:40:00.000Z' },
];
/** A sample workspace for tests and previews. */
export const FIXTURE_WORKSPACE: Workspace = { root: '~/.xe/reactor/worktrees', worktrees: 1, branches: 1, diskMB: 640 };
/** Sample notes for tests and previews. */
export const FIXTURE_NOTES: Note[] = [
  { at: '2026-12-17T10:20:00.000Z', key: 'acme/api#54', kind: 'followups', text: '2 suggested tasks', items: ['Add a test for the retry path', 'Update the API docs'] },
  { at: '2026-12-17T10:30:00.000Z', key: 'acme/web#12', kind: 'context', text: 'Closed the saved context: PR merged' },
  { at: '2026-12-17T10:40:00.000Z', key: 'acme/api#61', kind: 'status', text: 'Updated the status: The label was out of date' },
];
/** Sample notices for tests and previews. */
export const FIXTURE_NOTICES: DriverNotice[] = [
  { id: 'verify:2026-12-17T10:00:00.000Z', at: '2026-12-17T10:00:00.000Z', kind: 'error', text: 'The AI check failed: Claude Code is not signed in.', fix: 'Sign in to Claude Code.' },
];

const AI_KINDS: readonly string[] = ['review', 'sweep', 'assist', 'autopilot'];

/** One line of the pause log: a hold, a pause, or a resume. @req FR:reactor/sweep-driver/monitor.log */
export interface LogLine { at: number; text: string; kind?: 'hold' | 'pause' | 'resume' }

export interface Driver {
  /** The host, for the inline setup of the popover. @req FR:reactor/sweep-driver/gauge.popover.setup */
  host: QueueHost;
  view: DriverView | null;
  runs: Run[];
  history: History;
  log: LogLine[];
  error: string;
  /** The clock of the page. */
  now: () => number;
  /** Reads the state and the runs now. */
  refresh: () => void;
  /** Sets the switch in the policy file, then reads. */
  setEnabled: (on: boolean) => Promise<void>;
  /** The switch with its check and its sheet. Turning it on goes through the check. @req FR:reactor/sweep-driver/preflight.page */
  autoRun: AutoRun;
  /** Runs the AI test, then reads the state again; undefined when the host cannot test or the call failed. @req FR:reactor/sweep-driver/verify.page */
  verify: () => Promise<Verification | undefined>;
  /** Removes the failed runs. Answers how many. @req FR:reactor/sweep-driver/monitor.clear */
  clearFailed: () => Promise<number>;
  setPaused: (paused: boolean) => Promise<void>;
  /** Asks the host to read GitHub again, which lifts a hold for a sign-in or a network that is back. @req FR:reactor/sweep-driver/breaker.fatal.github-signin */
  checkAgain: () => Promise<void>;
  /** Pauses, then asks every running session to save and stop. @req FR:reactor/sweep-driver/gauge.popover.state */
  stopAndSave: () => Promise<void>;
  /** Pauses, ends the sweep step, and lets running work finish. @req FR:reactor/sweep-driver/stop.finish */
  stopFinish: () => Promise<void>;
  /** Ends every session now. @req FR:reactor/sweep-driver/monitor.force */
  forceStop: () => Promise<void>;
  /** Reads every repo and looks for work now. @req FR:reactor/sweep-driver/sweep.now */
  sweepNow: () => Promise<void>;
  /** Rebuilds the queue; absent when the host cannot. @req FR:reactor/sweep-driver/rebuild */
  rebuildQueue?: () => Promise<void>;
  /** A sweep runs now, or Run now was just picked and the host has not answered. @req FR:reactor/sweep-driver/sweep.run.now */
  sweeping: boolean;
  /** The sessions left while a stop and save runs, else null. */
  stopping: number | null;
  /** Why Resume cannot work now (the failed required checks), or an empty text. @req FR:reactor/sweep-driver/breaker.resume */
  resumeBlock: string;
  /** Runs the check again. */
  recheck: () => Promise<void>;
  /** Stops one run; `save` saves its work first. @req FR:reactor/sweep-driver/monitor.procs.stop */
  stop: (id: string, opts?: { save?: boolean }) => Promise<void>;
  /** What uses the machine now, or null when the host cannot say. @req FR:reactor/sweep-driver/governor.top.@http */
  readUsage: (top?: number) => Promise<Usage | null>;
  /** The queued AI requests and saved comments, oldest first. @req FR:reactor/sweep-driver/monitor.queued */
  readQueued: () => Promise<Queued[]>;
  /** Clears one queued request or saved comment. */
  cancelQueued: (q: Queued) => Promise<void>;
}

/**
 * Polls the host every 5 seconds and on its change signal, and keeps the history and the log. It does nothing when the host has no driver.
 * @req FR:reactor/sweep-driver/gauge.live
 * @req FR:reactor/sweep-driver/monitor.meters
 * @req FR:reactor/sweep-driver/monitor.log
 */
export function useDriver(host: QueueHost, now: () => number = Date.now): Driver | undefined {
  const [view, setView] = useState<DriverView | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [history, setHistory] = useState<History>(emptyHistory);
  const [log, setLog] = useState<LogLine[]>([]);
  const [error, setError] = useState('');
  const last = useRef<DriverView['state'] | undefined>(undefined);
  const has = !!host.driver;
  const fail = (e: unknown) => setError(errorText(e));

  const take = useCallback((v: DriverView) => {
    setView(v);
    setHistory((h) => pushHistory(h, v));
    const add = (line: Omit<LogLine, 'at'>) => setLog((l) => [...l, { at: now(), ...line }].slice(-LOG_MAX));
    const prev = last.current;
    if (v.state === 'waiting' && prev !== 'waiting') add({ kind: 'hold', text: t('monLogHeld', { reason: heldReason(v) }) });
    else if (v.state === 'paused' && prev !== 'paused') add({ kind: 'pause', text: v.pausedBy === 'owner' ? t('monLogPausedYou') : v.reason ? t('monLogPaused', { reason: v.reason }) : t('capPausedWord') });
    else if (v.state === 'running' && (prev === 'waiting' || prev === 'paused')) add({ kind: 'resume', text: t('monLogResumed') });
    last.current = v.state;
  }, [now]);

  const refresh = useCallback(() => {
    if (!host.driver) return;
    Promise.all([host.driver(), host.runs?.() ?? Promise.resolve([] as Run[])]).then(([v, r]) => { take(v); setRuns(r); setError(''); }).catch(fail);
  }, [host, take]);

  useEffect(() => {
    if (!has) return;
    refresh();
    const id = setInterval(refresh, POLL_MS);
    const off = host.onRuns?.(refresh);
    return () => { clearInterval(id); off?.(); };
  }, [has, host, refresh]);

  const setEnabled = async (on: boolean) => { try { await host.policy?.({ 'queue.agent.auto': on ? 'true' : 'false' }); refresh(); } catch (e) { fail(e); } };
  // Resume needs the check to pass, so the page asks first and says why when it fails. @req FR:reactor/sweep-driver/breaker.resume
  const [resumeBlock, setResumeBlock] = useState('');
  const recheck = useCallback(async () => {
    if (!host.preflight) { setResumeBlock(''); return; }
    try { const p = await host.preflight(); setResumeBlock(p.ok ? '' : p.checks.filter((c) => !c.ok && !c.optional).map((c) => c.reason).join(' ') || t('tripBlockedFallback')); } catch { setResumeBlock(''); }
  }, [host]);
  // Every pause offers Resume, so each one checks. @req FR:reactor/sweep-driver/why.card.paused
  const stoppedAt = view?.state === 'paused' ? (view.trip?.at ?? view.reason ?? view.pausedBy ?? 'paused') : '';
  useEffect(() => { if (stoppedAt) void recheck(); else setResumeBlock(''); }, [stoppedAt, recheck]);
  const autoRun = useAutoRun(host, setEnabled);
  // Stopping: the host says so, else the page tracks it until no run is active. @req FR:reactor/sweep-driver/gauge.popover.state
  const [saving, setSaving] = useState(false);
  const [asked, setAsked] = useState(false);
  const live = runs.filter((r) => r.status === 'starting' || r.status === 'running').length;
  useEffect(() => { if (saving && live === 0) setSaving(false); }, [saving, live]);
  if (!has) return undefined;
  return {
    host, view, stopping: view?.stopping ? view.stopping.left : saving ? live : null,
    stopAndSave: async () => {
      try {
        if (host.stopAndSave) take(await host.stopAndSave());
        else { setSaving(true); take(await host.pauseDriver!(true)); await Promise.all(runs.filter((r) => r.status === 'starting' || r.status === 'running').map((r) => host.stopRun?.(r.id, { save: true }))); }
        refresh();
      } catch (e) { setSaving(false); fail(e); }
    },
    stopFinish: async () => { try { if (host.stopFinish) take(await host.stopFinish()); else take(await host.pauseDriver!(true)); setAsked(false); refresh(); } catch (e) { fail(e); } },
    sweeping: asked || view?.flyout?.sweepRun?.running === true,
    rebuildQueue: host.rebuildQueue ? async () => { try { take(await host.rebuildQueue!()); refresh(); } catch (e) { fail(e); } } : undefined,
    sweepNow: async () => { setAsked(true); try { if (host.sweepNow) { const v = await host.sweepNow(); take(v); if (v?.flyout?.sweepRun?.running !== true) setAsked(false); } else setAsked(false); refresh(); } catch (e) { setAsked(false); fail(e); } },
    forceStop: async () => { try { if (host.forceStop) take(await host.forceStop()); else { take(await host.pauseDriver!(true)); await Promise.all(runs.filter((r) => r.status === 'starting' || r.status === 'running').map((r) => host.stopRun?.(r.id))); } refresh(); } catch (e) { fail(e); } }, runs, history, log, error, now, refresh, resumeBlock, recheck, setEnabled, autoRun,
    verify: async () => { if (!host.verifyAi) return undefined; refresh(); try { return await host.verifyAi(); } catch (e) { fail(e); return undefined; } finally { refresh(); } },
    clearFailed: async () => { try { const n = (await host.clearFailedRuns?.()) ?? 0; refresh(); return n; } catch (e) { fail(e); return 0; } },
    setPaused: async (paused) => { try { take(await host.pauseDriver!(paused)); refresh(); } catch (e) { fail(e); if (paused === false) void recheck(); } },
    checkAgain: async () => { try { await host.post?.('/api/refresh'); } catch (e) { fail(e); } refresh(); },
    stop: async (id, opts) => { try { await (opts?.save ? host.stopRun?.(id, { save: true }) : host.stopRun?.(id)); refresh(); } catch (e) { fail(e); } },
    readUsage: async (top?: number) => { if (!host.driverUsage) return null; try { return await host.driverUsage(top); } catch { return null; } },
    readQueued: async () => {
      if (!host.actions) return [];
      try {
        const a = await host.actions();
        const out: Queued[] = [...a.actions.filter((x) => AI_KINDS.includes(x.kind)).map((x) => ({ key: x.key, kind: x.kind as Queued['kind'], at: x.at })), ...a.comments.map((c) => ({ key: c.key, kind: 'comment' as const, at: c.at, text: c.text }))];
        return out.sort((x, y) => x.at.localeCompare(y.at));
      } catch (e) { fail(e); return []; }
    },
    cancelQueued: async (q) => { try { if (q.kind === 'comment') await host.setComment?.(q.key, null); else await host.setAction?.(q.key, null); refresh(); } catch (e) { fail(e); } },
  };
}
