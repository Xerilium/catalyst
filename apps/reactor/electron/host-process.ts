/**
 * The host process: the entry that Electron starts as a utility process when `REACTOR_HOST=isolated`.
 * It builds the same host as the main process does and answers the shell over the parent port. The access secret arrives over the port, never in the arguments or the environment.
 * @req FR:reactor/app/host.isolated
 */
import { flushLazy } from '../src/host/atomic';
import { createRpc } from '../src/host/rpc';
import { parseHosts } from '../src/host/webread';
import { policyFile } from '../src/host/queue';
import { readValues } from '../src/host/driver/host';
import type { AppMetric } from '../src/host/driver/memory';
import { isActive } from '../src/host/driver/types';
import { buildHost } from './host-core';
import type { HostState, MetricsPush } from './host-link';
import { HOST_PROCESS_STATE_MS as STATE_MS } from '../src/host/limits';
export { STATE_MS };


interface ParentPort { postMessage(m: unknown): void; on(ev: 'message', fn: (e: { data: unknown }) => void): void }
const parent = (process as unknown as { parentPort?: ParentPort }).parentPort;

if (parent) {
  const rpc = createRpc({ postMessage: (m) => parent.postMessage(m), onMessage: (fn) => parent.on('message', (e) => fn(e.data)) });
  let latest: MetricsPush = { metrics: [] as AppMetric[], kinds: {} };
  let focused = false;
  rpc.on('metrics', (d) => { latest = d as MetricsPush; });
  rpc.on('focus', (d) => { focused = !!d; });
  rpc.on('init', (d) => {
    const init = d as { secret: string; port: number; restarted: boolean };
    void (async () => {
      const core = await buildHost({
        appDir: __dirname,
        secret: init.secret,
        ...(init.port ? { port: init.port } : {}),
        restarted: init.restarted,
        metrics: () => latest.metrics,
        kindOf: (pid) => latest.kinds[pid],
        readPage: (url: string) => rpc.call<{ url: string; text: string }>('readPage', { url, hosts: parseHosts(readValues(policyFile(process.env, __dirname))['queue.agent.webSites']) }, 60_000),
        restart: () => rpc.emit('restart'),
        focused: () => focused,
      });
      const { host, store, sweep } = core;
      const state = (): HostState => ({ active: sweep.driver.runs().filter((r) => isActive(r) && r.backend !== 'cloud').length, sweeping: sweep.driver.sweeping(), awake: sweep.driver.keepAwake() });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const push = () => { timer = undefined; rpc.emit('state', state()); };
      sweep.driver.subscribe(() => { timer ??= setTimeout(push, STATE_MS); });
      rpc.on('metrics', (d) => { latest = d as MetricsPush; rpc.emit('state', state()); });
      sweep.driver.onQuitAction = (a) => rpc.emit('quit-action', a);
      rpc.handle('start', () => { sweep.start(); push(); });
      rpc.handle('stop', async () => { await sweep.stop(); flushLazy(); });
      rpc.handle('close', async () => { await host.close(); flushLazy(); });
      rpc.on('drain', (on) => sweep.driver.drain(!!on));
      rpc.on('quit', (s) => sweep.driver.setQuit(s as never));
      rpc.on('catchUp', (reason) => void store.catchUp(reason as 'resume' | 'unlock' | 'focus'));
      if (init.restarted) sweep.driver.record({ key: 'reactor', kind: 'action', action: 'host-restarted', what: 'Host restarted: Reactor started its host again. Running sessions kept working.', outcome: 'done' });
      rpc.emit('ready', { origin: host.origin, entry: host.entry, port: host.port });
    })().catch((e) => { process.stderr.write(`host failed: ${e instanceof Error ? e.message : String(e)}\n`); process.exit(1); });
  });
}
