/**
 * Autopilot per repo: which repos have the Autopilot label, and a scripted create of the label with no AI.
 */
import type { AutopilotCache, GitHub } from '@xerilium/catalyst-queue/github';
import { AUTOPILOT_LABEL, WriteError, type GitHubWriter } from '@xerilium/catalyst-queue/write';
import { ActionError, NOT_AVAILABLE } from './actions';

export { NOT_AVAILABLE };

/** The label that Enable Autopilot creates. */
export interface AutopilotLabel { name: string; color: string; description: string }
export interface AutopilotView { /** The named repos that do not have the label. */ missing: string[]; label: AutopilotLabel }
export interface AutopilotApi {
  get(repos: string[]): Promise<AutopilotView>;
  /** True unless the repo is known to have no label. */
  available(repo: string): Promise<boolean>;
  /** Creates the label in the repo; the page asks the owner first. */
  enable(repo: string): Promise<{ repo: string; label: AutopilotLabel; created: boolean }>;
  /**
   * Puts the label on a PR. A repo with no label gets a plain note and no error, so the caller goes on.
   * @req FR:reactor/app/host.upgrade.autopilot
   */
  attach(repo: string, number: number): Promise<{ added: boolean; label: string; note?: string }>;
}
export interface AutopilotOptions {
  cache: AutopilotCache;
  /** The label name of the policy, `queue.label.autopilot`. */
  label: () => string;
  /** A reader on the owner's sign-in. Rejects when there is none. */
  reader: () => Promise<Pick<GitHub, 'hasLabel'>>;
  /** The writer on the owner's sign-in. Rejects when there is none. */
  writer: () => Promise<Pick<GitHubWriter, 'createLabel' | 'setLabel'>>;
  /** Called after the label is created, so the board offers Autopilot there at once. */
  onEnabled?: (repo: string) => void;
}

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const statusOf = (e: WriteError): number => (e.status === 401 ? 401 : e.status >= 500 ? 502 : 409);

/**
 * @req FR:reactor/app/host.autopilot
 * @req FR:reactor/app/host.autopilot.enable
 * @req FR:reactor/app/host.autopilot.enable.fresh
 * @req FR:reactor/actions/set.kinds.autopilot
 */
export function createAutopilot({ cache, label, reader, writer, onEnabled = () => undefined }: AutopilotOptions): AutopilotApi {
  const labelOf = (): AutopilotLabel => ({ name: label(), ...AUTOPILOT_LABEL });
  /** The lowercase repos without the label. No sign-in counts every repo as available. */
  const missing = async (repos: string[]): Promise<Set<string>> => {
    const ok = repos.filter((r) => REPO.test(r));
    if (!ok.length) return new Set();
    try { return await cache.missing(await reader(), ok, label()); } catch { return new Set(); }
  };
  return {
    async get(repos) {
      const off = await missing(repos);
      return { missing: repos.filter((r) => off.has(r.toLowerCase())), label: labelOf() };
    },
    async available(repo) { return !(await missing([repo])).has(repo.toLowerCase()); },
    async enable(repo) {
      if (!REPO.test(repo)) throw new ActionError(400, 'That is not a repo.');
      const l = labelOf();
      let w: Pick<GitHubWriter, 'createLabel' | 'setLabel'>;
      try { w = await writer(); } catch (e) { throw new ActionError(401, e instanceof Error ? e.message : 'No GitHub sign-in.'); }
      const { created } = await w.createLabel(repo, l).catch((e: unknown) => { throw e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e; });
      cache.set(repo, l.name);
      onEnabled(repo);
      return { repo, label: l, created };
    },
    async attach(repo, number) {
      if (!REPO.test(repo) || !Number.isInteger(number) || number < 1) throw new ActionError(400, 'That is not a PR.');
      const name = label();
      let w: Pick<GitHubWriter, 'createLabel' | 'setLabel'>;
      try { w = await writer(); } catch (e) { throw new ActionError(401, e instanceof Error ? e.message : 'No GitHub sign-in.'); }
      try {
        const r = await w.setLabel(repo, number, 'autopilot', 'add', name);
        return { added: true, label: r.label };
      } catch (e) {
        if (e instanceof WriteError && e.status === 404) return { added: false, label: name, note: `${repo} has no ${name} label, so the PR has none. Enable Autopilot for the repo, then add it.` };
        if (e instanceof WriteError) throw new ActionError(statusOf(e), e.message);
        throw e;
      }
    },
  };
}
