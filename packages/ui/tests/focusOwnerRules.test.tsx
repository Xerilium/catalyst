import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const appr = (n: number) => mk(n, 'approval', {}, { action: 'approve', minutes: 1 });
const go = async () => {
  const user = userEvent.setup();
  await show(rig([appr(1), appr(2), appr(3)], { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never));
  await user.click(screen.getByTestId('focus-start'));
  return user;
};
const css = readFileSync(resolve(process.cwd(), 'src/focus/focus.css'), 'utf8');

/**
 * The owner rules of Focus: icons on its commands, left-aligned content, a due chip with no icon.
 * @req FR:reactor/focus/view.commands.over
 */
describe('Focus, by the rules of the owner', () => {
  it('gives Leave focus, Start over, and the scope control an icon each', async () => {
    const user = await go();
    expect(screen.getByTestId('focus-leave').querySelector('svg')).not.toBeNull();
    await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByTestId('focus-startover').querySelector('svg')).not.toBeNull();
    const scope = screen.getByTestId('focus-scope');
    expect(scope.parentElement?.querySelector('svg'), 'an icon beside Show all').not.toBeNull();
  });
  it('left-aligns the content: no centered text in the card or its commands', () => {
    expect(css).not.toMatch(/\.rx-fo[^{]*\{[^}]*text-align:\s*center/);
  });
  // @req FR:reactor/focus/path.finish
  it('keeps the next action of the summary in view at the foot of the window, whatever the length of the lists', () => {
    expect(css).toMatch(/\.rx-fo-sum > \.rx-fo-acts \{[^}]*position: sticky;[^}]*bottom: 0/);
  });
  it('draws the due date as text in a chip with no icon', async () => {
    const rule = css.split('\n').find((l) => /\.rx-fo-due|\.rx-due/.test(l)) ?? '';
    expect(rule).not.toMatch(/background-image|content:\s*url/);
  });
});
