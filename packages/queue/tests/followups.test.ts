import { describe, expect, it } from 'vitest';
import { FOLLOWUP_PROMPT, autoSafe, followupId, followupMarker, followupsAuto, normTitle, parseFollowupLines, repoAllowed, sameCause } from '../src/followups';

const line = (o: Record<string, unknown>) => `REACTOR-FOLLOWUP: ${JSON.stringify(o)}`;
const ok = { repo: 'acme/web', kind: 'pr', title: 'Fix the cache', brief: 'The cache never expires.' };

describe('followup lines', () => {
  /** @req FR:reactor/followups/report.parse */
  it('reads each line of a report into one item and ignores the rest', () => {
    const r = parseFollowupLines(`Done.\n${line(ok)}\n- ${line({ ...ok, kind: 'issue', title: 'Another' })}\nBye`);
    expect(r.bad).toEqual([]);
    expect(r.items.map((i) => [i.kind, i.title])).toEqual([['pr', 'Fix the cache'], ['issue', 'Another']]);
  });
  /** @req FR:reactor/followups/report.parse @req FR:reactor/followups/report.parse.bad */
  it('drops a line with no repo, a kind outside the three, no title, or no JSON, and says why', () => {
    const r = parseFollowupLines([line({ ...ok, repo: '' }), line({ ...ok, kind: 'task' }), line({ ...ok, title: ' ' }), 'REACTOR-FOLLOWUP: not json', line({ ...ok, repo: 'not a repo' })].join('\n'));
    expect(r.items).toEqual([]);
    expect(r.bad).toEqual(['The line has no repo.', 'The kind is not pr, issue, or catalyst-fix.', 'The line has no title.', 'The line is not valid JSON.', 'The line has no repo.']);
  });
  it('takes no line from a report with none', () => { expect(parseFollowupLines(undefined)).toEqual({ items: [], bad: [] }); });
});

describe('followup ids', () => {
  /** @req FR:reactor/followups/track.id */
  it('is stable for the same repo, kind, and title, ignoring case and spacing, and differs otherwise', () => {
    const a = followupId('Acme/Web', 'pr', 'Fix  the cache');
    expect(a).toBe(followupId('acme/web', 'pr', ' fix the CACHE '));
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(a).not.toBe(followupId('acme/web', 'issue', 'fix the cache'));
    expect(a).not.toBe(followupId('acme/api', 'pr', 'fix the cache'));
    expect(normTitle('  A   B ')).toBe('a b');
  });
  /** @req FR:reactor/followups/track.marker */
  it('writes the tracking line from the id', () => { expect(followupMarker('abc')).toBe('<!-- reactor-followup:abc -->'); });
});

describe('the allow-list', () => {
  const c = { source: 'acme/web', known: ['acme/api'], catalyst: 'xerilium/catalyst' };
  /** @req FR:reactor/followups/report.allow @req NFR:reactor/followups/safe */
  it('allows the repo of the PR, a known repo, and the Catalyst repo, and no other', () => {
    expect(['ACME/web', 'acme/api', 'xerilium/catalyst'].map((r) => repoAllowed(r, c))).toEqual([true, true, true]);
    expect(['evil/secret', 'acme/other', 'x'].map((r) => repoAllowed(r, c))).toEqual([false, false, false]);
    expect(repoAllowed('xerilium/catalyst', { known: [] })).toBe(false);
  });
});

describe('the same cause', () => {
  /** @req FR:reactor/followups/report.dedupe.cause */
  it('matches briefs that share most of their words and not short or different ones', () => {
    const a = 'The cache layer never expires entries because the ttl value is read as a string and compared to a number';
    expect(sameCause(a, `${a} again`)).toBe(true);
    expect(sameCause(a, 'Rename the build script and update the readme for the new release process everywhere')).toBe(false);
    expect(sameCause('short brief', 'short brief')).toBe(false);
  });
});

describe('auto-start', () => {
  const f = { repo: 'acme/web', kind: 'pr' as const, state: 'waiting' as const };
  /** @req FR:reactor/followups/policy.setting */
  it('reads the setting as off unless it says safe', () => {
    expect(followupsAuto({})).toBe('off');
    expect(followupsAuto({ 'queue.followups.auto': 'Safe' })).toBe('safe');
    expect(followupsAuto({ 'queue.followups.auto': 'yes' })).toBe('off');
  });
  /** @req FR:reactor/followups/policy.auto @req FR:reactor/followups/policy.never */
  it('starts by itself only a waiting pr of the source repo that is not the Catalyst repo', () => {
    expect(autoSafe(f, 'ACME/web', 'xerilium/catalyst')).toBe(true);
    expect(autoSafe({ ...f, repo: 'acme/api' }, 'acme/web', undefined)).toBe(false);
    expect(autoSafe({ ...f, kind: 'issue' }, 'acme/web', undefined)).toBe(false);
    expect(autoSafe({ ...f, kind: 'catalyst-fix' }, 'acme/web', undefined)).toBe(false);
    expect(autoSafe({ ...f, state: 'not-allowed' }, 'acme/web', undefined)).toBe(false);
    expect(autoSafe({ ...f, nospawn: true }, 'acme/web', undefined)).toBe(false);
    expect(autoSafe(f, 'acme/web', 'acme/web')).toBe(false);
  });
});

describe('the prompt line', () => {
  /** @req FR:reactor/followups/report.line @req FR:reactor/followups/report.line.brief */
  it('asks for one line per item with the four fields and a brief a fresh session can act on', () => {
    expect(FOLLOWUP_PROMPT).toContain('REACTOR-FOLLOWUP:');
    for (const w of ['repo', 'kind', 'title', 'brief', 'catalyst-fix', 'no other context']) expect(FOLLOWUP_PROMPT).toContain(w);
  });
});
