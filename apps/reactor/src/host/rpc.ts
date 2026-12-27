/**
 * The line between the shell (Electron main) and the host process: requests with an answer, and events with none.
 * A port is a message channel: the parent port of a utility process, or the child handle of main.
 * @req FR:reactor/app/host.isolated
 */

/** A message channel with two ends; both ends use this shape. */
export interface Port {
  postMessage(message: unknown): void;
  /** Calls `fn` for each message; the answer carries the message itself. */
  onMessage(fn: (message: unknown) => void): void;
}

type Wire =
  | { t: 'req'; id: number; name: string; args: unknown }
  | { t: 'res'; id: number; ok: true; value: unknown }
  | { t: 'res'; id: number; ok: false; error: string }
  | { t: 'ev'; name: string; data: unknown };

/** The longest a request waits for an answer before it fails. */
export const CALL_MS = 10_000;

const isWire = (m: unknown): m is Wire => !!m && typeof m === 'object' && typeof (m as { t?: unknown }).t === 'string';

export interface Rpc {
  /** Asks the other end; fails with a plain message when it does not answer in time. */
  call<T = unknown>(name: string, args?: unknown, timeoutMs?: number): Promise<T>;
  /** Tells the other end; nothing comes back. */
  emit(name: string, data?: unknown): void;
  /** Answers requests of this name. */
  handle(name: string, fn: (args: unknown) => unknown | Promise<unknown>): void;
  /** Hears events of this name. */
  on(name: string, fn: (data: unknown) => void): void;
  /** Fails every request that waits, e.g. when the other end is gone. */
  close(reason: string): void;
}

export function createRpc(port: Port, { timers = { set: setTimeout, clear: clearTimeout } as { set: typeof setTimeout; clear: typeof clearTimeout } }: { timers?: { set: typeof setTimeout; clear: typeof clearTimeout } } = {}): Rpc {
  let next = 1;
  const waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const handlers = new Map<string, (args: unknown) => unknown | Promise<unknown>>();
  const listeners = new Map<string, ((data: unknown) => void)[]>();
  port.onMessage((m) => {
    if (!isWire(m)) return;
    if (m.t === 'res') {
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      timers.clear(w.timer);
      if (m.ok) w.ok(m.value); else w.fail(new Error(m.error));
    } else if (m.t === 'ev') {
      for (const fn of listeners.get(m.name) ?? []) { try { fn(m.data); } catch { /* a listener never stops the line */ } }
    } else {
      const h = handlers.get(m.name);
      const send = (r: Wire) => { try { port.postMessage(r); } catch { /* the other end is gone */ } };
      if (!h) { send({ t: 'res', id: m.id, ok: false, error: `Reactor does not know the request ${m.name}.` }); return; }
      void Promise.resolve().then(() => h(m.args)).then((value) => send({ t: 'res', id: m.id, ok: true, value }), (e) => send({ t: 'res', id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) }));
    }
  });
  return {
    call: (name, args, timeoutMs = CALL_MS) => new Promise((ok, fail) => {
      const id = next++;
      const timer = timers.set(() => { waiting.delete(id); fail(new Error(`The host did not answer ${name} in time.`)); }, timeoutMs);
      (timer as { unref?: () => void }).unref?.();
      waiting.set(id, { ok: ok as (v: unknown) => void, fail, timer });
      try { port.postMessage({ t: 'req', id, name, args }); } catch (e) { waiting.delete(id); timers.clear(timer); fail(e instanceof Error ? e : new Error(String(e))); }
    }),
    emit: (name, data) => { try { port.postMessage({ t: 'ev', name, data }); } catch { /* the other end is gone */ } },
    handle: (name, fn) => { handlers.set(name, fn); },
    on: (name, fn) => { listeners.set(name, [...(listeners.get(name) ?? []), fn]); },
    close: (reason) => { for (const [id, w] of waiting) { waiting.delete(id); timers.clear(w.timer); w.fail(new Error(reason)); } },
  };
}

/** Two ports wired to each other, for tests. */
export function pairPorts(): [Port, Port] {
  const a: ((m: unknown) => void)[] = [];
  const b: ((m: unknown) => void)[] = [];
  const queue = (fns: ((m: unknown) => void)[], m: unknown) => queueMicrotask(() => { for (const f of fns) f(structuredClone(m)); });
  return [
    { postMessage: (m) => queue(b, m), onMessage: (fn) => { a.push(fn); } },
    { postMessage: (m) => queue(a, m), onMessage: (fn) => { b.push(fn); } },
  ];
}
