import { QUIT_WAIT_MS, QUIT_FAST_MS, DONE_POLL_MS, DRAIN_CAP_MS, IDLE_MS, QUIT_RECHECK_MS as RECHECK_MS, SNOOZE_MS } from '../src/host/limits';
export { QUIT_WAIT_MS, QUIT_FAST_MS, DONE_POLL_MS, DRAIN_CAP_MS, IDLE_MS, RECHECK_MS, SNOOZE_MS };
/**
 * The quit step of the shell: the owner confirms when runs are active, then the driver stops and lets its runs go, so each local run keeps working and the next start adopts it.
 * Quit when done waits for the runs and the sweep in flight, with no new start, and never stops a run.
 */


/** The seconds of the countdown, and the wait of a snooze. */
export const COUNT_FROM = 10;

/** What the page shows once the runs are done: the hold-off while the owner works, or the countdown with the seconds left. */
export type QuitState = { stage: 'wait' } | { stage: 'countdown'; left: number };
/** What the owner does with it. `now` quits, `cancel` keeps the app open, `snooze` waits a minute. */
export type QuitAction = 'now' | 'cancel' | 'snooze';

/** What the owner chose at quit. */
export type QuitChoice = 'quit' | 'when-done' | 'cancel';

/** The words of the check at quit. @req FR:reactor/sweep-driver/run.stop.quit.ask @req FR:reactor/sweep-driver/run.stop.quit.done */
export const quitAsk = (n: number) => ({
  message: `${n} ${n === 1 ? 'run is' : 'runs are'} active. ${n === 1 ? 'It keeps' : 'They keep'} working after you quit, and Reactor picks ${n === 1 ? 'it' : 'them'} up when it opens again.`,
  detail: 'Quit when done starts no new run, lets the running ones and the sweep finish, then quits. It never stops a run.',
  confirm: 'Quit',
  whenDone: 'Quit when done',
  cancel: 'Cancel',
});

/**
 * A `before-quit` listener. With active runs, the first quit asks the owner first; Cancel keeps the app open.
 * Then the quit is held until the driver stopped (or the wait ran out) and the host closed; then it quits for real.
 * Quit when done holds the quit with no new start until no run and no sweep is left; a second quit asks again.
 * @req FR:reactor/sweep-driver/run.stop.quit
 * @req FR:reactor/sweep-driver/run.stop.quit.ask
 * @req FR:reactor/sweep-driver/run.stop.quit.done
 */
export function quitGuard({ stop, close, quit, active = () => 0, ask = async () => 'quit', busy = active, drain = () => undefined, idleMs, typing = async () => false, announce = () => undefined, status = () => undefined, closing = () => undefined, mark = () => undefined, chosen = () => undefined, stayed = () => undefined, now = Date.now, wait = QUIT_WAIT_MS, timer = (fn, ms) => { setTimeout(fn, ms); } }: {
  stop: () => Promise<void>;
  close: () => Promise<void>;
  /** Quits again; the guard then lets it through. */
  quit: () => void;
  /** Told when the owner keeps the app open. */
  stayed?: () => void;
  /** The runs that a quit stops. */
  active?: () => number;
  /** Asks the owner: quit now, quit when done, or cancel. A plain true or false is quit or cancel. */
  ask?: (n: number) => Promise<QuitChoice | boolean>;
  /** The runs and sweeps left, for a quit when done. */
  busy?: () => number;
  /** Starts no new run while on. */
  drain?: (on: boolean) => void;
  /** The time since the last key, mouse, or pointer input in the window. With none, the app quits as soon as the runs are done. @req FR:reactor/sweep-driver/run.stop.quit.settle */
  idleMs?: () => number;
  /** Whether a text field has focus with input that is not sent. @req FR:reactor/sweep-driver/run.stop.quit.typing */
  typing?: () => Promise<boolean>;
  /** Tells the page what to show; undefined clears it. */
  announce?: (s: QuitState | undefined) => void;
  /** Called once, right before the final quit: the window may close now. @req FR:reactor/sweep-driver/run.stop.quit.window */
  closing?: () => void;
  /** Called when the owner chooses Quit when done: input before it never counts. @req FR:reactor/sweep-driver/run.stop.quit.settle */
  chosen?: () => void;
  /** Tells the page, in one plain line, what the quit does or waits for. The first line goes out in the same turn as the quit. @req NFR:reactor/sweep-driver/perf.quit */
  status?: (text: string) => void;
  /** Logs one step of the quit with its time: quit-requested, draining-set, work-stopped, exit. */
  mark?: (step: string) => void;
  now?: () => number;
  wait?: number;
  timer?: (fn: () => void, ms: number) => void;
}): ((e: { preventDefault(): void }) => void) & { act(a: QuitAction): void } {
  // Tracks the drain so a step never sets the same state twice.
  let held = false;
  const setDrain = (on: boolean) => { held = on; drain(on); };
  let phase: 'open' | 'asking' | 'draining' | 'settling' | 'stopping' | 'done' = 'open';
  const end = () => {
    phase = 'stopping';
    // The first state shows at once: no new run starts, and the page can say that the app is closing. @req FR:reactor/sweep-driver/run.stop.quit.report
    if (!held) setDrain(true);
    mark('draining-set');
    const n = active();
    status(n > 0 ? `Saving your work. ${n} ${n === 1 ? 'session keeps' : 'sessions keep'} working.` : 'Saving your work.');
    // A save that is slow says what it waits for. @req NFR:reactor/sweep-driver/perf.quit
    timer(() => { if (phase === 'stopping') status('Still saving. Reactor closes in a moment.'); }, 800);
    const capped = Promise.race([stop().catch(() => undefined), new Promise<void>((ok) => timer(ok, active() <= 0 ? Math.min(wait, QUIT_FAST_MS) : wait))]);
    void capped.then(() => { mark('work-stopped'); status('Closing Reactor.'); return close().catch(() => undefined); }).finally(() => { phase = 'done'; closing(); mark('exit'); quit(); });
  };
  const choice = (c: QuitChoice | boolean): QuitChoice => (c === true ? 'quit' : c === false ? 'cancel' : c);
  // Looks for the end of the runs; a cancel in between stops the wait.
  let loop = 0;
  let drainedAt = 0;
  const watch = () => {
    const mine = ++loop;
    timer(() => {
      if (phase !== 'draining' || mine !== loop) return;
      if (busy() <= 0 || now() - drainedAt >= DRAIN_CAP_MS) { settle(); return; }
      watch();
    }, DONE_POLL_MS);
  };
  // The runs are done. With no input for a minute the countdown starts; with input or a typed field, the app waits and looks again. @req FR:reactor/sweep-driver/run.stop.quit.settle
  let round = 0;
  const settle = () => {
    if (!idleMs) { end(); return; }
    phase = 'settling';
    const mine = ++round;
    const live = () => phase === 'settling' && mine === round;
    const quiet = async () => idleMs() >= IDLE_MS && !(await typing().catch(() => true));
    const hold = () => { announce({ stage: 'wait' }); timer(() => { void look(); }, RECHECK_MS); };
    const count = (left: number) => {
      announce({ stage: 'countdown', left });
      timer(() => {
        if (!live()) return;
        void quiet().then((ok) => {
          if (!live()) return;
          if (!ok) { hold(); return; }
          if (left <= 1) { announce(undefined); end(); } else count(left - 1);
        });
      }, 1000);
    };
    const look = async () => {
      if (!live()) return;
      if (await quiet()) { if (live()) count(COUNT_FROM); } else if (live()) hold();
    };
    void look();
  };
  const act = (a: QuitAction) => {
    // The banner's Cancel ends the wait for the runs: the app stays open and starts runs again. @req FR:reactor/sweep-driver/run.stop.quit.actions
    if (phase === 'draining') {
      if (a === 'cancel') { loop++; setDrain(false); phase = 'open'; stayed(); } else if (a === 'now') { loop++; end(); }
      return;
    }
    if (phase !== 'settling') return;
    round++;
    if (a === 'now') { announce(undefined); end(); return; }
    if (a === 'cancel') { announce(undefined); setDrain(false); phase = 'open'; stayed(); return; }
    // A snooze: the page shows nothing for a minute, then the wait looks again.
    announce(undefined);
    const mine = round;
    timer(() => { if (phase === 'settling' && mine === round) settle(); }, SNOOZE_MS);
  };
  const guard = (e: { preventDefault(): void }) => {
    if (phase === 'done') return;
    e.preventDefault();
    if (phase === 'open') { mark('quit-requested'); status('Quitting.'); }
    if (phase === 'asking' || phase === 'stopping') return;
    const n = active();
    if (phase === 'open' && n <= 0) { end(); return; }
    const was = phase;
    phase = 'asking';
    void ask(Math.max(n, busy())).catch(() => 'cancel' as const).then((c) => {
      const pick = choice(c);
      if (pick === 'quit') { round++; announce(undefined); end(); }
      // A second Quit when done while the app waits to quit looks again at once.
      else if (pick === 'when-done') {
        chosen();
        setDrain(true);
        drainedAt = now();
        // With nothing to wait for, the countdown starts now. @req FR:reactor/sweep-driver/run.stop.quit.settle
        if (was === 'settling' || busy() <= 0) { settle(); } else { phase = 'draining'; watch(); }
      }
      else if (was === 'draining' || was === 'settling') { round++; announce(undefined); setDrain(false); phase = 'open'; stayed(); }
      else { phase = 'open'; stayed(); }
    });
  };
  return Object.assign(guard, { act });
}

/**
 * Whether a text field has focus with input that is not sent. Runs in the page.
 * @req FR:reactor/sweep-driver/run.stop.quit.typing
 */
export const TYPING_SCRIPT = `(() => {
  const a = document.activeElement;
  if (!a) return false;
  if (a.isContentEditable) return (a.textContent || '').trim().length > 0;
  if (a.tagName === 'TEXTAREA') return String(a.value || '').trim().length > 0;
  if (a.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(a.type)) return String(a.value || '').trim().length > 0;
  return false;
})()`;

/** The input events that show the owner types: the keyboard only, never a click, a pointer move, or a scroll. @req FR:reactor/sweep-driver/run.stop.quit.settle */
export const isOwnerInput = (type: string): boolean => /^(keyDown|keyUp|rawKeyDown|char)$/i.test(type);
