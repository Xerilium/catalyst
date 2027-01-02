/**
 * The folder where cloud runs keep their base clone of each repo.
 * @req FR:reactor/sweep-driver/cloud.dir
 */
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { reactorPath } from '../userdir';

export const CLOUD_DIR_KEY = 'queue.agent.cloudDir';

/** The folder when no setting names one: `cloud` in the Reactor folder. */
export const defaultCloudDir = (): string => reactorPath('cloud');

/** The cloud folder of the settings: an absolute path, or one that starts with `~`; any other value keeps the default. */
export function cloudRoot(values: Record<string, string>): string {
  const v = values[CLOUD_DIR_KEY]?.trim();
  if (!v) return defaultCloudDir();
  const p = v === '~' ? homedir() : v.startsWith('~/') || v.startsWith('~\\') ? join(homedir(), v.slice(2)) : v;
  return isAbsolute(p) ? p : defaultCloudDir();
}
