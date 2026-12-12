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
 * Only an installed app checks for updates; `REACTOR_NO_UPDATE=1` turns it off.
 * @req FR:reactor/app/install.update
 */
export const updateEnabled = (packaged: boolean, env: NodeJS.ProcessEnv): boolean => packaged && env.REACTOR_NO_UPDATE !== '1';
