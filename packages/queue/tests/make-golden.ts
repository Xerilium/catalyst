// One-off generator for the golden board; run with `npx tsx tests/make-golden.ts` then review the diff.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildQueue } from '../src/queue';
import { renderMd } from '../src/render';
import { NOW, ctx, pr } from './helpers';

const R = (repo: string, n: number) => ({ repo, number: n, url: `https://github.com/${repo}/pull/${n}` });
const spec = (adds: number) => [{ path: '.xe/features/x/spec.md', additions: adds, deletions: 0 }];
const T = (author: string, body: string) => ({ resolved: false, lastAuthor: author, lastBody: body });
const facts = [
  pr({ ...R('acme/app', 1), title: 'Add export command', files: spec(10) }),
  pr({ ...R('acme/app', 2), title: 'Fix login redirect loop', author: 'dev', requested: ['owner'] }),
  pr({ ...R('acme/core', 3), title: 'Rework the retry policy', threads: [T('owner', 'Hold until I ack the new limits')], files: spec(80) }),
  pr({ ...R('acme/app', 4), title: 'Release automation', labels: ['Status: 🤖 Autopilot'] }),
  pr({ ...R('acme/app', 5), title: 'Unreviewed work', reviews: [] }),
  pr({ ...R('acme/app', 6), title: 'Waits on a teammate', requested: ['dev'] }),
  pr({ ...R('acme/app', 7), title: 'Needs a call', draft: true, labels: ['Needs: Attention'] }),
  pr({ ...R('acme/app', 11), title: 'License question', draft: true, comments: [{ author: 'owner', body: '🤖 [AI] 🧭 Which license do we ship?' }] }),
  pr({ ...R('acme/app', 8), title: 'Draft with broken CI', draft: true, checks: [{ name: 'ci', state: 'fail' }] }),
  pr({ ...R('acme/app', 9), title: 'Live check first', labels: ['Needs: Live test'], body: '## Live validation\n- [ ] Open the page' }),
  pr({ ...R('acme/app', 10), title: 'Review comments ready', author: 'dev', requested: ['owner'], pendingReview: { url: 'u', body: 'Looks good', comments: [{ path: 'a.ts', body: 'nit' }] } }),
];
const c = ctx({ policy: { collections: [{ name: 'Core', match: ['acme'] }] } });
const dir = join(import.meta.dirname, 'fixtures', 'boards');
writeFileSync(join(dir, 'mixed.facts.json'), `${JSON.stringify({ user: 'owner', now: NOW.toISOString(), policy: { collections: c.policy.collections }, facts }, null, 2)}\n`);
const list = buildQueue(facts, c);
writeFileSync(join(dir, 'mixed.queue.json'), `${JSON.stringify(list, null, 2)}\n`);
writeFileSync(join(dir, 'mixed.queue.md'), renderMd(list));
