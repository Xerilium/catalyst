import { afterEach, describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { emojiOf, milestoneChips, repoChips } from '../src/board';
import { repoIcon } from '../src/emoji';
import { repoIconOf, setRepoIcons } from '../src/repoIcon';
import { listRepos } from '../src/policy';

const row = (n: number, repo: string, emoji?: string): QueueRow => ({ url: `https://github.com/${repo}/pull/${n}`, repo, number: n, title: 't', action: 'review', reason: '', minutes: 1, collection: 'Other', group: 'review', detail: { subject: 's', ...(emoji ? { emoji } : {}), milestone: { name: 'v16' } } } as QueueRow);
const SEL = { repos: [], milestones: [], search: '' };
const TOOLBOX = 'fluent:Toolbox';
afterEach(() => setRepoIcons([]));

/** @req FR:reactor/board-page/filter.repo.emoji */
describe('one icon for a repo everywhere', () => {
  it('takes the value of Settings first (the repo, then its owner), then the icon of the host, then the default', () => {
    setRepoIcons([['acme/FTK', TOOLBOX], ['owner', 'fluent:Cloud']]);
    expect(repoIconOf('acme/ftk', 'fluent:Flash')).toBe(TOOLBOX);
    expect(repoIconOf('owner/x', undefined)).toBe('fluent:Cloud');
    setRepoIcons([]);
    expect(repoIconOf('acme/ftk', 'fluent:Flash')).toBe('fluent:Flash');
    expect(repoIconOf('acme/ftk', undefined)).toBe(repoIcon('acme/ftk'));
  });
  it('gives a repo whose rows disagree one icon in the flyout chips, never the default of a row that has none', () => {
    const rows = [row(1, 'acme/ftk', TOOLBOX), row(2, 'acme/ftk'), row(3, 'acme/other')];
    const chips = repoChips(rows, SEL).flatMap((c) => c.chips);
    expect(chips.find((c) => c.repo === 'acme/ftk')!.emoji).toBe(TOOLBOX);
    expect(repoChips([...rows].reverse(), SEL).flatMap((c) => c.chips).find((c) => c.repo === 'acme/ftk')!.emoji).toBe(TOOLBOX);
  });
  it('renders the same icon for the chips, the rows, and the milestone repos, from the Settings value', () => {
    setRepoIcons([['acme/ftk', TOOLBOX]]);
    const rows = [row(1, 'acme/ftk', 'fluent:Flash'), row(2, 'acme/ftk')];
    expect(emojiOf(rows[0]!)).toBe(TOOLBOX);
    expect(emojiOf(rows[1]!)).toBe(TOOLBOX);
    expect(repoChips(rows, SEL)[0]!.chips[0]!.emoji).toBe(TOOLBOX);
    expect(milestoneChips(rows, SEL)[0]!.repos[0]!.emoji).toBe(TOOLBOX);
  });
  it('shows the same icon in Settings, with the owner value as the fallback', () => {
    const lines = listRepos({ file: 'f', values: { 'queue.emoji': 'acme=fluent:Cloud;acme/ftk=fluent:Toolbox', 'queue.owners': 'acme' }, repos: [{ repo: 'acme/ftk', collection: 'Other', excluded: false }, { repo: 'acme/b', collection: 'Other', excluded: false }] } as never);
    expect(lines.find((l) => l.repo === 'acme/ftk')!.emoji).toBe(TOOLBOX);
    expect(lines.find((l) => l.repo === 'acme/b')!.emoji).toBe('fluent:Cloud');
  });
  it('gives one repo one icon in the flyout, the rail chips, the rows, the pane crumb, and Settings, and no surface draws the default on its own', () => {
    setRepoIcons([['acme/ftk', TOOLBOX]]);
    const rows = [row(1, 'acme/ftk', 'fluent:Flash'), row(2, 'acme/ftk')];
    const seen = new Set([
      ...repoChips(rows, SEL).flatMap((c) => c.chips).filter((c) => c.repo === 'acme/ftk').map((c) => c.emoji),
      ...milestoneChips(rows, SEL).flatMap((m) => m.repos).filter((r) => r.repo === 'acme/ftk').map((r) => r.emoji),
      ...rows.map(emojiOf), repoIconOf('acme/ftk', rows[0]!.detail?.emoji),
    ]);
    expect([...seen]).toEqual([TOOLBOX]);
    const { readFileSync, readdirSync } = require('node:fs') as typeof import('node:fs');
    const direct = readdirSync('src').filter((f) => /\.tsx?$/.test(f) && !/^(emoji|repoIcon)\.ts$/.test(f)).filter((f) => /\brepoIcon\(/.test(readFileSync(`src/${f}`, 'utf8')));
    expect(direct, 'only the picker of Settings reads the pure default').toEqual(['SettingsPage.tsx']);
  });
});
