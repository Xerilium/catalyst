/**
 * The page's host over the local HTTP routes. The shell bridge opens links when there is one.
 */
import type { QueueAction, QueueHost } from '@xerilium/catalyst-ui';

declare global { interface Window { reactor?: { open(url: string): void } } }

/**
 * @req FR:reactor/app/host.bridge
 * @req FR:reactor/board-page/$queue-host
 */
export function httpHost(): QueueHost {
  return {
    async queue() {
      const res = await fetch('/api/queue');
      const body = await res.json();
      if (!res.ok) throw new Error((body as { message?: string }).message ?? 'Read failed.');
      return body;
    },
    async status() { return (await fetch('/api/status')).json(); },
    subscribe(fn) {
      const es = new EventSource('/api/events');
      es.addEventListener('change', fn);
      return () => es.close();
    },
    async act(a: QueueAction) {
      if (a.type === 'refresh') await fetch('/api/refresh', { method: 'POST' });
    },
    open(url) {
      (globalThis as { reactor?: { open(u: string): void } }).reactor?.open(url);
    },
  };
}
