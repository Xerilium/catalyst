/**
 * The sweep driver as the page sees it: the state, the runs, the history of the meters, and the log of holds, kept from the polls.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAutoRun, type AutoRun } from './autoRun';
import { emptyHistory, heldReason, pushHistory, type DriverView, type History, type Run } from './capacity';
import type { QueueHost } from './host';
import { t } from './strings';

/** The poll, never faster than 5 seconds. @req FR:reactor/sweep-driver/gauge.live.rate */
export const POLL_MS = 5000;
const LOG_MAX = 50;

/** One line of the governor log. */
export interface LogLine { at: number; text: string }

export interface Driver {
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
  /** Removes the failed runs. Answers how many. @req FR:reactor/sweep-driver/monitor.clear */
  clearFailed: () => Promise<number>;
  setPaused: (paused: boolean) => Promise<void>;
  /** Why Resume cannot work now (the failed required checks), or an empty text. @req FR:reactor/sweep-driver/breaker.page.blocked */
  resumeBlock: string;
  /** Runs the check again. */
  recheck: () => Promise<void>;
  stop: (id: string) => Promise<void>;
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
    if (v.state === 'held' && last.current !== 'held') setLog((l) => [...l, { at: now(), text: t('monLogHeld', { reason: heldReason(v) }) }].slice(-LOG_MAX));
    else if (v.state !== 'held' && last.current === 'held') setLog((l) => [...l, { at: now(), text: t('monLogResumed') }].slice(-LOG_MAX));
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
    view, runs, history, log, error, now, refresh, resumeBlock, recheck, setEnabled, autoRun,
    clearFailed: async () => { try { const n = (await host.clearFailedRuns?.()) ?? 0; refresh(); return n; } catch (e) { fail(e); return 0; } },
    setPaused: async (paused) => { try { take(await host.pauseDriver!(paused)); refresh(); } catch (e) { fail(e); if (paused === false) void recheck(); } },
    stop: async (id) => { try { await host.stopRun?.(id); refresh(); } catch (e) { fail(e); } },
  };
}
