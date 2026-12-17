import { DEFAULT_POLICY, type PrPolicy } from '../src/policy';
import type { RuleCtx } from '../src/rules';
import type { QueueFacts } from '../src/schema';

export const NOW = new Date('2026-11-12T12:00:00Z');
export const HEAD = 'abc1234def';
let n = 0;

/** An open PR by the owner, Autopilot-labelled, green, with an agent review of its head. */
export const pr = (o: Partial<QueueFacts> = {}): QueueFacts => {
  const num = o.number ?? ++n + 500;
  return {
    url: `https://github.com/acme/app/pull/${num}`, repo: 'acme/app', number: num, title: `PR ${num}`, author: 'owner', draft: false,
    createdAt: '2026-11-10T12:00:00Z', updatedAt: '2026-11-11T11:00:00Z', headOid: HEAD, headAt: '2026-11-11T11:30:00Z', body: '',
    labels: [], assignees: [], requested: [], mergeable: 'MERGEABLE', checks: [{ name: 'ci', state: 'pass' }], threads: [], comments: [],
    reviews: [{ author: 'owner', state: 'COMMENTED', body: '🤖 [AI] Review: clean.', commitOid: HEAD }], ...o,
  };
};
export const unreviewed = (o: Partial<QueueFacts> = {}) => pr({ reviews: [], ...o });
export const policy = (o: Partial<PrPolicy> = {}): PrPolicy => ({ ...DEFAULT_POLICY, user: 'owner', ...o });
export const ctx = (o: Partial<Omit<RuleCtx, 'policy'>> & { policy?: Partial<PrPolicy> } = {}): RuleCtx => ({
  user: 'owner', now: NOW, agentPrs: new Set(), ...o, policy: policy(o.policy),
});
