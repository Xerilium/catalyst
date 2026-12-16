/**
 * The account route: which source the sign-in token comes from, and a pick of the source. The token never leaves this process.
 */
import { execFile } from 'node:child_process';
import { ActionError } from './actions';
import type { Store } from './store';

export type SourceId = 'GITHUB_TOKEN' | 'gh';
export interface AccountView {
  /** The source the reader uses now, or null when none holds a token. */
  source: SourceId | null;
  /** The pick of the owner. */
  picked: SourceId | 'auto';
  /** The order of the sources when the owner picks none. */
  order: SourceId[];
  sources: { id: SourceId; label: string; has: boolean }[];
}
export interface AccountApi { get(): Promise<AccountView>; pick(source: unknown): Promise<AccountView> }

const ORDER: SourceId[] = ['GITHUB_TOKEN', 'gh'];
const LABEL: Record<SourceId, string> = { GITHUB_TOKEN: 'GITHUB_TOKEN', gh: 'GitHub CLI' };

/** True when `gh auth token` answers a token. */
const ghHasToken = () => new Promise<boolean>((ok) => { execFile('gh', ['auth', 'token'], { timeout: 4000 }, (e, out) => ok(!e && String(out).trim() !== '')); });

/**
 * @req FR:reactor/github-connection/auth.account
 * @req FR:reactor/github-connection/auth.account.source
 * @req FR:reactor/github-connection/auth.account.private
 */
export function createAccount({ env, store, hasGh = ghHasToken }: { env: NodeJS.ProcessEnv; store: Pick<Store, 'refresh'>; hasGh?: () => Promise<boolean> }): AccountApi {
  const saved = env.GITHUB_TOKEN;
  let picked: SourceId | 'auto' = 'auto';
  const view = async (): Promise<AccountView> => {
    const has: Record<SourceId, boolean> = { GITHUB_TOKEN: !!env.GITHUB_TOKEN, gh: await hasGh() };
    return { source: ORDER.find((s) => has[s]) ?? null, picked, order: ORDER, sources: ORDER.map((id) => ({ id, label: LABEL[id], has: id === 'GITHUB_TOKEN' ? !!saved : has.gh })) };
  };
  return {
    get: view,
    async pick(source) {
      if (source !== 'auto' && !ORDER.includes(source as SourceId)) throw new ActionError(400, 'That source is not known.');
      const next = source as SourceId | 'auto';
      if (next === 'GITHUB_TOKEN' && !saved) throw new ActionError(400, 'GITHUB_TOKEN holds no token.');
      if (next === 'gh' && !(await hasGh())) throw new ActionError(400, 'The GitHub CLI holds no token. Run `gh auth login`.');
      picked = next;
      if (next === 'gh') delete env.GITHUB_TOKEN; else if (saved) env.GITHUB_TOKEN = saved;
      await store.refresh().catch(() => undefined);
      return view();
    },
  };
}
