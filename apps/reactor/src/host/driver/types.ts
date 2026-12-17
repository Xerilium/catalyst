/**
 * The shapes the driver answers on `/api/driver` and `/api/runs`. Pure types: the UI package imports or mirrors this file.
 */

/** @req FR:reactor/sweep-driver/switch.state */
export type DriverState = 'off' | 'running' | 'paused' | 'held';
export type PausedBy = 'owner' | 'driver' | 'unknown';
export type Hold = 'load' | 'lock' | 'stop';
export type MeterKind = 'sessions' | 'servers' | 'cpu' | 'mem';

/** One metric against its limit. CPU and memory are percents of the machine. */
export interface Meter { kind: MeterKind; used: number; limit: number }

/** @req FR:reactor/sweep-driver/$capacity */
export interface Capacity { meters: Meter[]; binding: MeterKind }

/** One point of the load history, for the Monitoring meters. */
export interface HistoryPoint { at: string; cpu: number; mem: number; sessions: number; servers: number }

/** One hold or resume of the governor, for the Monitoring log. @req FR:reactor/sweep-driver/monitor.log */
export interface HoldEvent { at: string; event: 'hold' | 'resume'; reason: string }

/** @req FR:reactor/sweep-driver/$driver-view */
export interface DriverView {
  enabled: boolean;
  state: DriverState;
  /** Why the state is `held`, or `paused` by the driver itself. */
  reason?: string;
  /** While the driver stopped itself: the failed runs in a row, the last error, and when. @req FR:reactor/sweep-driver/breaker.status */
  trip?: { failures: number; error?: string; at: string };
  /** While paused: who paused. `unknown` is a pause an older build saved with no reason. @req FR:reactor/sweep-driver/switch.state.who */
  pausedBy?: PausedBy;
  /** While held: what holds. @req FR:reactor/sweep-driver/switch.state.who */
  hold?: Hold;
  capacity: Capacity;
  /** The last samples, oldest first. */
  history: HistoryPoint[];
  /** The last holds and resumes, oldest first. */
  events: HoldEvent[];
}

export type RunKind = 'review' | 'sweep' | 'assist' | 'server';
export type RunStatus = 'starting' | 'running' | 'done' | 'failed' | 'gaveup' | 'cancelled' | 'timeout';

/** @req FR:reactor/sweep-driver/$run */
export interface Run {
  id: string;
  /** `owner/repo#n` */
  key: string;
  kind: RunKind;
  /** `manager`, `sdk`, `cli`, or another executor name. */
  backend: string;
  pid?: number;
  /** ISO 8601 */
  startedAt: string;
  status: RunStatus;
  /** Percent of one core. */
  cpu?: number;
  memMB?: number;
  /** Servers in its process tree. */
  servers: number;
  /** The try of the request: 1, then 2, up to the retry limit plus one. */
  attempt: number;
  /** Why a failed run failed, in plain words. @req FR:reactor/sweep-driver/run.retry.reason */
  error?: string;
  /** The id of the dispatch request the run serves. */
  request?: string;
  /** ISO 8601, set when the run ends. */
  endedAt?: string;
}

/** True while a run holds a session. */
/** A run that ended without success. */
export const isFailed = (r: Pick<Run, 'status'>): boolean => r.status === 'failed' || r.status === 'gaveup' || r.status === 'timeout';

export const isActive = (r: Pick<Run, 'status'>): boolean => r.status === 'starting' || r.status === 'running';
