/**
 * The account route: which source the sign-in token comes from, and a pick of the source. The token never leaves this process.
 */
import { getToken, type RunGh } from '@xerilium/catalyst-queue/github';
import { execTool } from './proc';
import { ActionError } from './actions';
import { TOOL_PROBE_MS } from './limits';

export type SourceId = 'env' | 'gh';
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

const ORDER: SourceId[] = ['env', 'gh'];
const LABEL: Record<SourceId, string> = { env: 'GITHUB_TOKEN', gh: 'GitHub CLI' };

/** Runs `gh` through the launcher, so it finds the tool where the board does. */
const runGh: RunGh = (args) => execTool('gh', args, { timeout: TOOL_PROBE_MS }).then((r) => { if (r.code !== 0) throw new Error('gh failed. Run `gh auth login`.'); return r.out; });

/**
 * @req FR:reactor/github-connection/auth.account
 * @req FR:reactor/github-connection/auth.account.source
 * @req FR:reactor/github-connection/auth.account.private
 */
export function createAccount({ env, store, ghRun = runGh, hasGh = () => getToken({}, ghRun).then(() => true, () => false) }: { env: NodeJS.ProcessEnv; store: { refresh(): Promise<unknown> }; /** Runs `gh`; a test replaces it. */ ghRun?: RunGh; /** True when the board's own lookup finds a `gh` token. */ hasGh?: () => Promise<boolean> }): AccountApi {
  const saved = env.GITHUB_TOKEN;
  let picked: SourceId | 'auto' = 'auto';
  const view = async (): Promise<AccountView> => {
    const has: Record<SourceId, boolean> = { env: !!env.GITHUB_TOKEN, gh: await hasGh() };
    return { source: ORDER.find((s) => has[s]) ?? null, picked, order: ORDER, sources: ORDER.map((id) => ({ id, label: LABEL[id], has: id === 'env' ? !!saved : has.gh })) };
  };
  return {
    get: view,
    async pick(source) {
      if (source !== 'auto' && !ORDER.includes(source as SourceId)) throw new ActionError(400, 'That source is not known.');
      const next = source as SourceId | 'auto';
      if (next === 'env' && !saved) throw new ActionError(400, 'GITHUB_TOKEN is empty.');
      if (next === 'gh' && !(await hasGh())) throw new ActionError(400, 'The GitHub CLI is not signed in. Run `gh auth login`.');
      picked = next;
      if (next === 'gh') delete env.GITHUB_TOKEN; else if (saved) env.GITHUB_TOKEN = saved;
      await store.refresh().catch(() => undefined);
      return view();
    },
  };
}
