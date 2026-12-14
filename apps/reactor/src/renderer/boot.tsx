import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueuePage, SettingsPage, setupGenesis, type QueueHost } from '@xerilium/catalyst-ui';

/** True for the address of the Settings window, `#/settings`. */
const isSettings = () => location.hash.replace(/^#\/?/, '').startsWith('settings');

/**
 * One bundle, two windows: `#/settings` is the Settings window, any other address is the board.
 * @req FR:reactor/board-page/settings.@page
 */
function App({ host }: { host: QueueHost }) {
  const [settings, setSettings] = useState(isSettings);
  useEffect(() => { const f = () => setSettings(isSettings()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return settings ? <SettingsPage host={host} /> : <QueuePage host={host} />;
}

/**
 * Loads Genesis (config and words; the page package loads the values), then mounts the page.
 * @req FR:reactor/app/host.genesis
 * @req FR:reactor/app/host.genesis.theme
 */
export async function boot(el: HTMLElement, host: QueueHost): Promise<void> {
  await setupGenesis();
  createRoot(el).render(<App host={host} />);
}
