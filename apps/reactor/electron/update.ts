/**
 * Update rules of the shell. Pure, so a test can hold them.
 */

const parse = (v: string) => { const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined; };

/**
 * A version is offered only when it is newer than the running one.
 * @req FR:reactor/app/install.update
 */
export function shouldOffer(current: string, available: string): boolean {
  const a = parse(current), b = parse(available);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return b[i]! > a[i]!;
  return false;
}

/**
 * Restart now quits through the same check as a quit, so no window closes first. The update installs when the check lets the app go; a stay forgets it.
 * @req FR:reactor/app/install.update.restart
 */
export function createRestart(o: { quit: () => void; install: () => void }) {
  let pending = false;
  return {
    now: () => { pending = true; o.quit(); },
    finish: () => { const install = pending; pending = false; if (install) o.install(); else o.quit(); },
    stayed: () => { pending = false; },
  };
}

/**
 * True once Reactor publishes to a release feed of its own. The updater reads the latest GitHub release of the repo, which is a Catalyst CLI release, so it stays off until then.
 * @req FR:reactor/app/install.update.feed
 */
export const RELEASE_FEED = false;

/**
 * Why the shell skips its update check, or undefined when it checks.
 * @req FR:reactor/app/install.update
 * @req FR:reactor/app/install.update.feed
 */
export function updateSkip(packaged: boolean, env: NodeJS.ProcessEnv, feed: boolean = RELEASE_FEED): string | undefined {
  if (!packaged) return 'A build that is not installed does not update.';
  if (env.REACTOR_NO_UPDATE === '1') return 'REACTOR_NO_UPDATE is set.';
  if (!feed) return 'Reactor has no release feed of its own yet, so the update check is off.';
  return undefined;
}

/**
 * Only an installed app with a release feed checks for updates; `REACTOR_NO_UPDATE=1` turns it off.
 * @req FR:reactor/app/install.update
 */
export const updateEnabled = (packaged: boolean, env: NodeJS.ProcessEnv, feed: boolean = RELEASE_FEED): boolean => !updateSkip(packaged, env, feed);
