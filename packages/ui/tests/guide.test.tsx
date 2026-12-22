import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { describe, expect, it, vi } from 'vitest';
import { GROUP_ORDER, GROUP_TREE, PARENT_ORDER, isNeedsMe } from '@xerilium/catalyst-queue/schema';
import { EN, groupDesc, groupTitle } from '../src/strings';
import { GroupsGuideProvider, guideCounts, useGuide, useGuideCounts } from '../src/guide';
import { GroupSection } from '../src/rows';

const ids = [...GROUP_ORDER, ...PARENT_ORDER];
const wrap = (ui: React.ReactNode) => render(<FluentProvider theme={webLightTheme}><GroupsGuideProvider>{ui}</GroupsGuideProvider></FluentProvider>);

describe('groups guide source', () => {
  /** @req FR:reactor/board-page/guide.source */
  it('has one description for each group id of the tree, and no other', () => {
    const keys = Object.keys(EN).filter((k) => k.startsWith('gdesc_')).map((k) => k.slice(6)).sort();
    expect(keys).toEqual([...ids].sort());
    for (const id of ids) {
      expect(groupDesc(id)).toMatch(/\S/);
      expect(groupDesc(id).split(/\s+/).length).toBeLessThan(15);
    }
    expect(PARENT_ORDER.flatMap((p) => GROUP_TREE[p]).every((g) => ids.includes(g))).toBe(true);
  });

  /** @req FR:reactor/queue/groups.autopilot-approved */
  it('says that others approved the PR and the owner signs off with Autopilot', () => {
    expect(groupDesc('autopilot-approved')).toBe('Others approved it. Add Autopilot to sign off.');
  });

  /**
   * @req FR:reactor/board-page/open.groups.titles
   * @req FR:reactor/board-page/act.mark.group
   */
  it('names the group of queued work Queued for AI, and says the AI does it without Auto-sweep', () => {
    expect(groupTitle('pending')).toBe('⏳ Queued for AI');
    expect(groupDesc('pending')).not.toMatch(/auto-sweep/i);
    expect(groupDesc('pending')).toMatch(/capacity/);
  });
});

describe('group header info', () => {
  /**
   * @req FR:reactor/board-page/open.groups.info
   * @req FR:reactor/board-page/guide
   * @req FR:reactor/board-page/guide.target
   * @req FR:reactor/board-page/guide.keys
   */
  it('gives every group header a balloon with its description and Learn more, which opens the guide at that group', async () => {
    const user = userEvent.setup();
    for (const id of ids) {
      const { unmount } = wrap(<GroupSection id={id} count={1} isOpen={false} onToggle={() => undefined} parent={(PARENT_ORDER as readonly string[]).includes(id)} sub={!!GROUP_ORDER.find((g) => g === id) && PARENT_ORDER.some((p) => GROUP_TREE[p].includes(id as never))}>{null}</GroupSection>);
      const info = screen.getByRole('button', { name: 'About this group' });
      await user.hover(info);
      const balloon = await screen.findByRole('dialog', { name: 'About this group' });
      expect(balloon).toHaveTextContent(groupDesc(id));
      expect(within(balloon).getByRole('button', { name: 'Learn more' })).toBeInTheDocument();
      unmount();
    }
  });
  /**
   * @req FR:reactor/board-page/guide
   * @req FR:reactor/board-page/guide.target
   * @req FR:reactor/board-page/guide.keys
   */
  it('opens the guide in board order with each parent over its sub-groups, marks the group, and closes on Esc with the focus back', async () => {
    const user = userEvent.setup();
    wrap(<GroupSection id="changes" count={1} isOpen={false} onToggle={() => undefined} sub>{null}</GroupSection>);
    const info = screen.getByRole('button', { name: 'About this group' });
    await user.hover(info);
    await user.click(await screen.findByRole('button', { name: 'Learn more' }));
    const guide = await screen.findByRole('dialog', { name: 'PR groups' });
    const heads = within(guide).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(heads[0]).toBe(groupTitle('pinned'));
    expect(heads[1]).toBe(groupTitle('pending'));
    expect(heads).toContain(groupTitle('grp-waiting'));
    const waiting = within(guide).getByRole('region', { name: groupTitle('grp-waiting') });
    expect(within(waiting).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(GROUP_TREE['grp-waiting'].map(groupTitle));
    expect(within(guide).getAllByText(/\S/, { selector: 'p.rx-gdesc' })).toHaveLength(ids.length);
    const mark = within(guide).getByText(groupDesc('changes')).closest('[aria-current]');
    expect(mark).toHaveAttribute('aria-current', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'PR groups' })).toBeNull());
  });
});

describe('group header line', () => {
  /** @req FR:reactor/board-page/open.groups.info */
  it('toggles the group on a click in the free part of the header line, but not on the info icon', async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    wrap(<GroupSection id="changes" count={1} isOpen={false} onToggle={toggle}>{null}</GroupSection>);
    const line = screen.getByRole('heading', { level: 3 });
    await user.click(line);
    expect(toggle).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'About this group' }));
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});

describe('groups guide list', () => {
  const Opener = ({ counts }: { counts?: Record<string, number> }) => {
    const open = useGuide();
    const setCounts = useGuideCounts();
    return <button type="button" onClick={() => { if (counts) setCounts?.(counts); open?.(); }}>Groups</button>;
  };
  /**
   * @req FR:reactor/board-page/guide.find
   * @req FR:reactor/board-page/look.flyout
   */
  it('filters the groups as the owner types, keeps a parent over a matching sub-group, and says when none match', async () => {
    const user = userEvent.setup();
    wrap(<Opener />);
    await user.click(screen.getByRole('button', { name: 'Groups' }));
    const guide = await screen.findByRole('dialog', { name: 'PR groups' });
    const find = within(guide).getByRole('searchbox', { name: 'Find a group' });
    await waitFor(() => expect(find).toHaveFocus());
    await user.type(find, 'merge');
    const heads = within(guide).getAllByRole('heading').map((h) => h.textContent);
    expect(heads).toContain(groupTitle('grp-waiting'));
    expect(heads).toContain(groupTitle('waiting'));
    expect(heads).not.toContain(groupTitle('pending'));
    await user.clear(find);
    await user.type(find, 'zzzz');
    expect(within(guide).getByRole('status')).toHaveTextContent('No group matches “zzzz”.');
  });
  /** @req FR:reactor/board-page/guide.keys */
  it('clears the search on the first Esc in its search box, then closes on the next', async () => {
    const user = userEvent.setup();
    wrap(<Opener />);
    await user.click(screen.getByRole('button', { name: 'Groups' }));
    const guide = await screen.findByRole('dialog', { name: 'PR groups' });
    const find = within(guide).getByRole('searchbox', { name: 'Find a group' });
    await waitFor(() => expect(find).toHaveFocus());
    await user.type(find, 'zzzz');
    await user.keyboard('{Escape}');
    expect(find).toHaveValue('');
    expect(screen.getByRole('dialog', { name: 'PR groups' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'PR groups' })).toBeNull());
  });
  /**
   * @req FR:reactor/board-page/guide.you
   * @req FR:reactor/board-page/guide.count
   */
  it('tags each group where the owner acts next, and shows the count the board shows', async () => {
    const user = userEvent.setup();
    const groups = [{ id: 'approval' as const, rows: [1, 2] }, { id: 'waiting' as const, rows: [1] }];
    wrap(<Opener counts={guideCounts(groups)} />);
    await user.click(screen.getByRole('button', { name: 'Groups' }));
    const guide = await screen.findByRole('dialog', { name: 'PR groups' });
    const item = (id: Parameters<typeof groupTitle>[0]) => within(guide).getByText(groupDesc(id)).closest('.rx-gitem') as HTMLElement;
    for (const id of ids) expect(within(item(id)).queryByText('You act') !== null).toBe(id in GROUP_TREE ? GROUP_TREE[id as keyof typeof GROUP_TREE].some((g) => isNeedsMe(g)) : isNeedsMe(id as never));
    expect(within(item('approval')).getByLabelText('PRs on the board now: 2')).toHaveTextContent('2');
    expect(within(item('grp-review')).getByLabelText('PRs on the board now: 2')).toBeInTheDocument();
    expect(within(item('grp-waiting')).getByLabelText('PRs on the board now: 1')).toBeInTheDocument();
    expect(within(item('pending')).getByLabelText('PRs on the board now: 0')).toHaveAttribute('data-zero');
  });
});
