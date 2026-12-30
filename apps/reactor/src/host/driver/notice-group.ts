/**
 * The group of a notice: a stable code and the repo, with no PR number, so the page groups by it and never reads the text.
 * @req FR:reactor/sweep-driver/notice.group
 */
import { repoLabel } from '@xerilium/catalyst-queue/settings';
import type { Notice } from './types';

export interface NoticeGroup { group: string; groupTitle: string }

const repoOf = (key: string | undefined, id: string): string | undefined => {
  const k = key ?? id.slice(id.indexOf(':') + 1);
  const r = k.includes('#') ? k.slice(0, k.indexOf('#')) : k;
  return /^[^/\s]+\/[^/\s]+$/.test(r) ? r.toLowerCase() : undefined;
};

/** The cause of a failed status update, from the first error line the notice carries. */
const statusCause = (fix = ''): string => (/install|registry|package/i.test(fix) ? 'install-failed' : /did not finish|timed out|timeout/i.test(fix) ? 'timeout' : 'failed');

/**
 * `key` is the PR or the repo the notice is about, when the host knows it; `names` is the `queue.names` setting.
 */
export function groupOfNotice(n: Notice, { key, names }: { key?: string | undefined; names?: string | undefined }): NoticeGroup {
  const id = n.id;
  const repo = repoOf(key, id);
  const name = repo ? repoLabel(repo, names) : '';
  const at = (code: string) => (repo ? `${code}:${repo}` : code);
  if (id === 'breaker') return { group: 'runs.on-hold', groupTitle: 'Auto-sweep is waiting' };
  if (id === 'check') return { group: 'runs.check-failed', groupTitle: 'AI actions are off' };
  if (id === 'signin') return { group: 'ai.signin', groupTitle: n.text.startsWith('Sign-in expired') ? 'Sign-in expired' : 'Not signed in' };
  if (id === 'verify:ai') return { group: 'ai.test-failed', groupTitle: 'The AI test failed' };
  if (id.startsWith('setup:')) return { group: at('cloud.setup'), groupTitle: `Cloud setup needed for ${name}` };
  if (id.startsWith('local:')) return { group: at('cloud.stopped'), groupTitle: `Cloud runs stopped for ${name} PRs` };
  if (id.startsWith('stray:')) return { group: at('cloud.no-result'), groupTitle: `Cloud sessions left no result for ${name} PRs` };
  if (id.startsWith('status:')) return { group: at(`status.${statusCause(n.fix)}`), groupTitle: `Status update failed for ${name} PRs` };
  if (id.startsWith('catalyst:')) {
    const code = /needs Catalyst .* or later|is older than|too old|^Upgrade Catalyst|newer Catalyst/i.test(n.text) ? 'old' : /could not build/i.test(n.text) ? 'build' : 'missing';
    return { group: at(`catalyst.${code}`), groupTitle: code === 'old' ? `Catalyst is too old for ${name} PRs` : code === 'build' ? `Catalyst could not build in ${name}` : `${name} has no Catalyst` };
  }
  return { group: 'notice.other', groupTitle: n.text.split(/(?<=\.)\s/)[0] ?? n.text };
}
