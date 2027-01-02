import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ActionMenu } from '../src/rows';

// @req FR:reactor/board-page/act.menu.shared
describe('the strip action menu button', () => {
  const props = { labels: [], hasComment: false, onOpen: vi.fn(), onPick: vi.fn(), open: false };
  it('keeps the fixed ellipsis icon when an action is pending', () => {
    const { container, rerender } = render(<ActionMenu {...props} strip />);
    const none = container.querySelector('button.rx-tbb svg')!.outerHTML;
    rerender(<ActionMenu {...props} strip kind="sweep" />);
    expect(screen.getAllByRole('button')[0]!.querySelector('svg')!.outerHTML).toBe(none);
  });
  it('shows no busy or waiting state at all while an action runs', () => {
    const { container, rerender } = render(<ActionMenu {...props} strip />);
    const idle = container.querySelector('button.rx-tbb')!.cloneNode(true) as HTMLElement;
    rerender(<ActionMenu {...props} strip kind="sweep" busy="sweep" />);
    const b = container.querySelector('button.rx-tbb')!;
    expect(b.outerHTML).toBe(idle.outerHTML.replace(/ data-kind="[^"]*"/, ''));
    expect(b.hasAttribute('data-busy')).toBe(false);
    expect(b.hasAttribute('aria-busy')).toBe(false);
  });
  it('keeps the swap in a list row', () => {
    const { container, rerender } = render(<ActionMenu {...props} />);
    const none = container.querySelector('button svg')!.outerHTML;
    rerender(<ActionMenu {...props} kind="sweep" />);
    expect(container.querySelector('button svg')!.outerHTML).not.toBe(none);
  });
});
