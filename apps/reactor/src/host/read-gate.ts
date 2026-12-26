/**
 * The board read goes first: a new install waits for a read in flight, for a few seconds at most, so a slow disk or a busy CPU never stretches the read.
 * @req FR:reactor/sweep-driver/read.priority
 */
export const READ_WAIT_MS = 5_000;

export interface ReadGate {
  /** A board read began; the answer ends it. */
  begin(): () => void;
  /** Resolves when no read is in flight, or after `maxMs`, or when the signal aborts. */
  idle(signal?: AbortSignal, maxMs?: number): Promise<void>;
  /** The reads in flight. */
  active(): number;
}

export function createReadGate(wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms).unref?.())): ReadGate {
  let n = 0;
  let waiters: (() => void)[] = [];
  const flush = () => { const w = waiters; waiters = []; for (const f of w) f(); };
  return {
    begin() {
      n++;
      let ended = false;
      return () => { if (ended) return; ended = true; n--; if (n === 0) flush(); };
    },
    idle(signal, maxMs = READ_WAIT_MS) {
      if (n === 0 || signal?.aborted) return Promise.resolve();
      return new Promise<void>((res) => {
        let done = false;
        const fin = () => { if (done) return; done = true; res(); };
        waiters.push(fin);
        signal?.addEventListener('abort', fin, { once: true });
        void wait(maxMs).then(fin);
      });
    },
    active: () => n,
  };
}

/** The gate of this host: one process, one board. */
export const readGate: ReadGate = createReadGate();
