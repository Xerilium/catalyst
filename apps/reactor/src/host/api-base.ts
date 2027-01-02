/**
 * The address of the GitHub API. A test may point it at a fake on this machine with `REACTOR_GITHUB_API=http://127.0.0.1:{port}`; any other value is ignored, so no token ever goes to another host.
 * @req FR:reactor/github-connection/read.base
 */
const LOOPBACK = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fetch = (url: string, init: any) => any;

/** The base to use for `https://api.github.com`, or undefined for the real one. */
export const apiBaseOf = (env: NodeJS.ProcessEnv = process.env): string | undefined => {
  const v = env.REACTOR_GITHUB_API?.trim().replace(/\/+$/, '');
  return v && LOOPBACK.test(v) ? v : undefined;
};

/** A fetch that sends the calls for the GitHub API to the fake base when one is set, and every other call as it is. */
export const withApiBase = <F extends Fetch>(fetchFn: F, env: NodeJS.ProcessEnv = process.env): F => {
  const base = apiBaseOf(env);
  if (!base) return fetchFn;
  return ((url: string, init: unknown) => fetchFn(url.startsWith('https://api.github.com') ? base + url.slice('https://api.github.com'.length) : url, init)) as F;
};
