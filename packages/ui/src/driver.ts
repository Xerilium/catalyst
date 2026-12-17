/**
 * The sweep driver as the page sees it: the state, the runs, the history of the meters, and the log of holds, kept from the polls.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAutoRun, type AutoRun } from './autoRun';
import { emptyHistory, heldReason, pushHistory, type DriverView, type History, type Run, type Usage, type Verification } from './capacity';
import type { QueueHost } from './host';
import { t } from './strings';

/** The poll, never faster than 5 seconds. @req FR:reactor/sweep-driver/gauge.live.rate */
export const POLL_MS = 5000;
const LOG_MAX = 50;

/** One queued AI request or saved comment, which Monitoring lists with Cancel. @req FR:reactor/sweep-driver/monitor.queued */
export interface Queued { key: string; kind: 'review' | 'sweep' | 'assist' | 'autopilot' | 'comment'; at: string; /** The text of a saved comment. */ text?: string }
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
  /** Why Resume cannot work now (the failed required checks), or an empty text. @req FR:reactor/sweep-driver/breaker.page.blocked */
  resumeBlock: string;
  /** Runs the check again. */
  recheck: () => Promise<void>;
  stop: (id: string) => Promise<void>;
  /** What uses the machine now, or null when the host cannot say. @req FR:reactor/sweep-driver/governor.top.@http */
  readUsage: () => Promise<Usage | null>;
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
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  const take = useCallback((v: DriverView) => {
    setView(v);
    setHistory((h) => pushHistory(h, v));
    const add = (line: Omit<LogLine, 'at'>) => setLog((l) => [...l, { at: now(), ...line }].slice(-LOG_MAX));
    const prev = last.current;
    if (v.state === 'held' && prev !== 'held') add({ kind: 'hold', text: t('monLogHeld', { reason: heldReason(v) }) });
    else if (v.state === 'paused' && prev !== 'paused') add({ kind: 'pause', text: v.pausedBy === 'owner' ? t('monLogPausedYou') : v.reason ? t('monLogPaused', { reason: v.reason }) : t('capPausedWord') });
    else if (v.state === 'running' && (prev === 'held' || prev === 'paused')) add({ kind: 'resume', text: t('monLogResumed') });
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
  // Resume needs the check to pass, so the page asks first and says why when it fails. @req FR:reactor/sweep-driver/breaker.page.blocked
  const [resumeBlock, setResumeBlock] = useState('');
  const recheck = useCallback(async () => {
    if (!host.preflight) { setResumeBlock(''); return; }
    try { const p = await host.preflight(); setResumeBlock(p.ok ? '' : p.checks.filter((c) => !c.ok && !c.optional).map((c) => c.reason).join(' ') || t('tripBlockedFallback')); } catch { setResumeBlock(''); }
  }, [host]);
  // Every pause offers Resume, so each one checks. @req FR:reactor/sweep-driver/why.card.paused
  const stoppedAt = view?.state === 'paused' ? (view.trip?.at ?? view.reason ?? view.pausedBy ?? 'paused') : '';
  useEffect(() => { if (stoppedAt) void recheck(); else setResumeBlock(''); }, [stoppedAt, recheck]);
  const autoRun = useAutoRun(host, setEnabled);
  if (!has) return undefined;
  return {
    host, view, runs, history, log, error, now, refresh, resumeBlock, recheck, setEnabled, autoRun,
    verify: async () => { if (!host.verifyAi) return undefined; refresh(); try { return await host.verifyAi(); } catch (e) { fail(e); return undefined; } finally { refresh(); } },
    clearFailed: async () => { try { const n = (await host.clearFailedRuns?.()) ?? 0; refresh(); return n; } catch (e) { fail(e); return 0; } },
    setPaused: async (paused) => { try { take(await host.pauseDriver!(paused)); refresh(); } catch (e) { fail(e); if (paused === false) void recheck(); } },
    stop: async (id) => { try { await host.stopRun?.(id); refresh(); } catch (e) { fail(e); } },
    readUsage: async () => { if (!host.driverUsage) return null; try { return await host.driverUsage(); } catch { return null; } },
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
