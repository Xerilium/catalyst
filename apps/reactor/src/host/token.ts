/**
 * The one place the host reads the GitHub token.
 * The sign-in is read at most once a minute for each environment, because reading it starts a process. A read that fails is never kept.
 * @req FR:reactor/actions/intent.speed
 * @req FR:reactor/github-connection/auth.token.private.output
 */
import { getToken, type RunGh } from '@xerilium/catalyst-queue/github';
import { TOKEN_TTL_MS } from './limits';
export { TOKEN_TTL_MS };


export interface TokenSource {
  /** The token, from the last read when it is under a minute old. Throws when there is none. */
  get(): Promise<string>;
  /** Forgets the last read, so the next `get` reads the sign-in again. */
  invalidate(): void;
}

export function createTokenSource(env: NodeJS.ProcessEnv, o: { gh?: RunGh; now?: () => number; ttlMs?: number } = {}): TokenSource {
  const now = o.now ?? Date.now;
  const ttl = o.ttlMs ?? TOKEN_TTL_MS;
  let last: { token: string; at: number } | undefined;
  let reading: Promise<string> | undefined;
  return {
    get() {
      if (last && now() - last.at < ttl) return Promise.resolve(last.token);
      // Callers that ask together share one read.
      reading ??= (o.gh ? getToken(env, o.gh) : getToken(env)).then((token) => { last = { token, at: now() }; return token; }).finally(() => { reading = undefined; });
      return reading;
    },
    invalidate() { last = undefined; },
  };
}

const shared = new WeakMap<NodeJS.ProcessEnv, TokenSource>();
/** The token source of an environment: every caller of the same environment shares one. */
export function tokenSource(env: NodeJS.ProcessEnv): TokenSource {
  let s = shared.get(env);
  if (!s) { s = createTokenSource(env); shared.set(env, s); }
  return s;
}
