import { createRoot } from 'react-dom/client';
import { QueuePage, setupGenesis, type QueueHost } from '@xerilium/catalyst-ui';

/**
 * Loads Genesis (config and words; the page package loads the values), then mounts the page.
 * @req FR:reactor/app/host.genesis
 * @req FR:reactor/app/host.genesis.theme
 */
export async function boot(el: HTMLElement, host: QueueHost): Promise<void> {
  await setupGenesis();
  createRoot(el).render(<QueuePage host={host} />);
}
