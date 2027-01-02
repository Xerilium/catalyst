import { createRoot } from 'react-dom/client';
import { QueuePage, setupGenesis, type QueueHost } from '@xerilium/catalyst-ui';

/**
 * Loads Genesis (config and words; the page package loads the values), then mounts the page. Settings is a view of the page itself.
 * @req FR:reactor/app/host.genesis
 * @req FR:reactor/app/host.genesis.theme
 * @req FR:reactor/board-page/settings.@view
 */
export async function boot(el: HTMLElement, host: QueueHost): Promise<() => void> {
  await setupGenesis();
  const root = createRoot(el);
  root.render(<QueuePage host={host} />);
  return () => root.unmount();
}
