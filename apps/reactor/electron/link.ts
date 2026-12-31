/**
 * The `reactor://` links of the shell. A link only shows a PR: Its checked parts go to the board page, and nothing else comes from it.
 */
import { parsePrLink, type PrLink } from '@xerilium/catalyst-queue/prLink';

const SCHEME = 'reactor';

/** The link among the start arguments, as Windows and Linux send it. @req FR:reactor/app/link.scheme */
export const linkInArgv = (argv: readonly string[]): string | null => argv.find((a) => a.toLowerCase().startsWith(`${SCHEME}:`)) ?? null;

/**
 * Holds a link until the board page listens. `reset` says the page loads again.
 * @req FR:reactor/app/link.wait
 * @req FR:reactor/app/link.parse
 * @req FR:reactor/app/link.safe
 */
export function createLinkGate({ send, log }: { send: (l: PrLink) => void; log: (event: string, fields: Record<string, unknown>) => void }) {
  let ready = false;
  let held: PrLink | null = null;
  return {
    /** False for a link the shell refuses. */
    receive(url: unknown): boolean {
      const link = parsePrLink(url);
      // The text is from outside, so the log never holds it.
      if (!link) { log('link.refused', { length: typeof url === 'string' ? url.length : 0 }); return false; }
      if (ready) send(link); else held = link;
      return true;
    },
    ready() {
      ready = true;
      const link = held;
      held = null;
      if (link) send(link);
    },
    reset() { ready = false; },
  };
}

export interface SchemeApp {
  setAsDefaultProtocolClient(protocol: string, path?: string, args?: string[]): boolean;
  getApplicationNameForProtocol(url: string): string;
  getAppPath(): string;
}

/**
 * Registers the scheme. A run from source, which lives under `node_modules`, never takes it from another app.
 * @req FR:reactor/app/link.scheme
 * @req FR:reactor/app/link.scheme.dev
 */
export function claimScheme(app: SchemeApp, run: { execPath: string; defaultApp: boolean }): void {
  const source = run.defaultApp || run.execPath.replace(/\\/g, '/').includes('/node_modules/');
  if (source && app.getApplicationNameForProtocol(`${SCHEME}://`)) return;
  // The stock Electron needs the app folder to start Reactor.
  if (run.defaultApp) app.setAsDefaultProtocolClient(SCHEME, run.execPath, [app.getAppPath()]);
  else app.setAsDefaultProtocolClient(SCHEME);
}
