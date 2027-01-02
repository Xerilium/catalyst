// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach } from 'vitest';
import { FocusRail } from '../src/focus/FocusRail';

afterEach(cleanup);
const css = (f: string) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

describe('the progress rail of a focus card', () => {
  // @req FR:reactor/focus/back.show
  // @req FR:reactor/focus/progress.track
  it('draws one segment per card between a Back and a Skip chevron', () => {
    const hit: string[] = [];
    render(<FocusRail keys={['a', 'b', 'c']} at="b" done={['a']} onBack={() => hit.push('back')} onSkip={() => hit.push('skip')} />);
    expect(screen.getAllByTestId('focus-step').map((e) => e.dataset.s)).toEqual(['cleared', 'cur', 'step']);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(hit).toEqual(['back', 'skip']);
  });
  it('shows no Back with no card to return to, and one bar for a long queue', () => {
    render(<FocusRail keys={Array.from({ length: 60 }, (_, i) => String(i))} at="0" done={[]} onSkip={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryAllByTestId('focus-step')).toHaveLength(0);
  });
});

describe('the card layout', () => {
  // @req FR:reactor/focus/layout.context.state
  it('keeps the parts of a card aligned', () => {
    // What a section opens sits under its title, never to the left of it.
    expect(css('settings.css')).toMatch(/\.rx-disc-r \{[^}]*padding-inline-start/);
    // The note link sits at the left, not stretched across the card.
    expect(css('chat.css')).toMatch(/\.rx-qnote[^{]*\{[^}]*align-self: flex-start/);
  });
});
