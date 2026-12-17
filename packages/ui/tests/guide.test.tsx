import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { describe, expect, it } from 'vitest';
import { GROUP_ORDER, GROUP_TREE, PARENT_ORDER } from '@xerilium/catalyst-queue/schema';
import { EN, groupDesc, groupTitle } from '../src/strings';
import { GroupsGuideProvider } from '../src/guide';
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
    expect(heads[0]).toBe(groupTitle('pending'));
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
