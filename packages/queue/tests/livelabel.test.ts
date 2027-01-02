import { describe, expect, it } from 'vitest';
import { liveTestOf } from '../src/board';
import { buildQueue } from '../src/queue';
import { nextActionOf } from '../src/rules';
import { ctx, pr } from './helpers';

const body = '## Validation\n- Run the tests\n- Check the log';
const none = { actions: [], comments: [] };

// @req FR:reactor/queue/groups.live.label
describe('a live test needs the live test label', () => {
  it('infers nothing from a validation heading with a list', () => {
    const p = pr({ body });
    const row = buildQueue([p], ctx(), none).rows[0]!;
    expect(row.group).not.toMatch(/^live/);
    expect(row.action).not.toBe('validate');
    expect(row.detail?.liveTest).toBeUndefined();
    expect(nextActionOf(p, ctx(), 'pending')).not.toBe('validate');
  });
  it('takes no live group from a report with no label', () => {
    const p = pr({ body });
    const reports = new Map([[p.url.toLowerCase(), { owner: 'none', headSha: p.headOid, group: 'live' }]]);
    expect(buildQueue([p], ctx({ reports }), none).rows[0]!.group).not.toMatch(/^live/);
  });
  it('shows the group and the steps of a labelled PR', () => {
    const p = pr({ body: '## Live validation\n- [ ] Open the page', labels: ['Needs: Live test'] });
    expect(buildQueue([p], ctx(), none).rows[0]!.group).toBe('live');
    expect(liveTestOf(p, undefined)).toMatchObject({ done: false });
  });
});
