/**
 * A stray error in a timer or a promise never ends the host: it goes to the log, and the host keeps working.
 * A full disk is the usual cause, and the next write works when space is free again.
 * @req FR:reactor/sweep-driver/failure.survive
 */
export interface ProcessLike { on(event: 'uncaughtException' | 'unhandledRejection', fn: (e: unknown) => void): unknown }

/** The most logged errors in one minute, so a loop of them never fills the log. */
const PER_MINUTE = 10;

export function guardProcess(proc: ProcessLike, log: (event: string, fields: Record<string, unknown>) => void, now: () => number = Date.now): void {
  let windowStart = 0;
  let n = 0;
  const seen = (kind: string) => (e: unknown): void => {
    const t = now();
    if (t - windowStart > 60_000) { windowStart = t; n = 0; }
    if (++n > PER_MINUTE) return;
    const err = e instanceof Error ? e : new Error(String(e));
    const code = (err as { code?: unknown }).code;
    log('host.error', { kind, error: err.message.slice(0, 300), ...(typeof code === 'string' ? { code } : {}) });
  };
  proc.on('uncaughtException', seen('exception'));
  proc.on('unhandledRejection', seen('rejection'));
}
