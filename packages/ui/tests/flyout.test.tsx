import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Flyout, FlyoutRoot } from '../src/flyout';

function Rig({ root }: { root?: boolean }) {
  const [open, setOpen] = useState(false);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const body = (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      <button type="button">Outside</button>
      <Flyout open={open} onClose={() => setOpen(false)} title="Groups"><input aria-label="Find" /><button type="button">Last</button></Flyout>
    </>
  );
  return (
    <FluentProvider theme={webLightTheme}>
      <div className="rx-board">{root ? <FlyoutRoot value={el}>{body}</FlyoutRoot> : body}</div>
      <div className="rx-pane" data-testid="pane" />
      <div className="rx-region-root" data-testid="region" ref={setEl} />
    </FluentProvider>
  );
}

describe('flyout', () => {
  /**
   * @req FR:reactor/board-page/look.flyout
   * @req FR:reactor/app/pane.layer.region
   */
  it('opens in the board region it is given, with a scrim in that region only, never in the pane', async () => {
    const user = userEvent.setup();
    render(<Rig root />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    const panel = screen.getByRole('dialog', { name: 'Groups' });
    expect(screen.getByTestId('region')).toContainElement(panel);
    expect(screen.getByTestId('region')).toContainElement(screen.getByTestId('flyout-scrim'));
    expect(screen.getByTestId('pane')).toBeEmptyDOMElement();
    expect(panel.closest('.rx-flyl')).toHaveAttribute('data-root', 'board');
  });

  /** @req FR:reactor/board-page/look.flyout */
  it('opens over the window where there is no board region', async () => {
    const user = userEvent.setup();
    render(<Rig />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('dialog', { name: 'Groups' }).closest('.rx-flyl')).toHaveAttribute('data-root', 'window');
  });

  /** @req FR:reactor/board-page/look.flyout.keys */
  it('takes the focus, keeps Tab inside, closes on Esc, and gives the focus back', async () => {
    const user = userEvent.setup();
    render(<Rig root />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await user.click(opener);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Find' })).toHaveFocus());
    await user.tab();
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  /** @req FR:reactor/board-page/look.flyout.keys */
  it('closes on its Close button, on the scrim, and on a press outside', async () => {
    const user = userEvent.setup();
    render(<Rig root />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByTestId('flyout-scrim'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  /** @req FR:reactor/board-page/look.flyout.keys */
  it('keeps the Esc from the page under it', async () => {
    const user = userEvent.setup();
    const page = vi.fn();
    window.addEventListener('keydown', page);
    render(<Rig root />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Find' })).toHaveFocus());
    page.mockClear();
    await user.keyboard('{Escape}');
    expect(page.mock.calls.filter(([e]) => (e as KeyboardEvent).key === 'Escape')).toHaveLength(0);
    window.removeEventListener('keydown', page);
  });

  /** @req FR:reactor/board-page/look.flyout.keys */
  it('closes on Esc before it takes the focus', async () => {
    const user = userEvent.setup();
    render(<Rig root />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  /** @req FR:reactor/board-page/look.flyout.keys */
  it('gives the focus back on close only when nothing else took it', async () => {
    const user = userEvent.setup();
    render(<Rig root />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    const outside = screen.getByRole('button', { name: 'Outside' });
    outside.focus();
    await new Promise((r) => setTimeout(r, 50));
    expect(outside).toHaveFocus();
  });
});

describe('flyout layout contract', () => {
  const css = readFileSync(join(__dirname, '../src/flyout.css'), 'utf8');
  const rule = (sel: string) => css.split('\n').find((l) => l.startsWith(sel + ' {')) ?? '';
  /**
   * @req FR:reactor/app/pane.layer.region
   * @req FR:reactor/board-page/look.flyout
   */
  it('ends the flyout region and the layer region where the pane strip starts, and fills only that region', () => {
    for (const sel of ['.rx-flyroot', '.rx-layer']) {
      expect(rule(sel)).toContain('position: absolute');
      expect(rule(sel)).toContain('inset-inline-start: 0');
      expect(rule(sel)).toContain('inset-inline-end: var(--rx-pane-w, 0px)');
    }
    expect(rule('.rx-layer')).toContain('overflow: clip');
    expect(rule('.rx-flyl')).toMatch(/position: absolute; inset: 0;/);
    expect(rule('.rx-flys')).toMatch(/position: absolute; inset: 0;/);
    expect(rule('.rx-flyp')).toContain('max-width: 100%');
  });
});
