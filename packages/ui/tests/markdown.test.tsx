import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Markdown, Inline } from '../src/markdown';

describe('markdown', () => {
  /** @req FR:reactor/board-page/details.markdown */
  it('renders code spans, bold, italics, and links as formatted text, never as raw markers', () => {
    const { container } = render(<Markdown text={'Run `?app.mode=test` and **fix this** now, *soon*. See [the docs](https://example.com/a).'} open={vi.fn()} />);
    expect(container.querySelector('code')?.textContent).toBe('?app.mode=test');
    expect(container.querySelector('strong')?.textContent).toBe('fix this');
    expect(container.querySelector('em')?.textContent).toBe('soon');
    expect(screen.getByRole('link', { name: 'the docs' })).toHaveAttribute('href', 'https://example.com/a');
    expect(container.textContent).not.toMatch(/[`*\[\]]/);
  });
  /** @req FR:reactor/board-page/details.markdown */
  it('renders ordered and unordered lists with sub-bullets, and fenced code', () => {
    const md = ['1. First step', '   - a sub bullet', '   - another', '2. Second step', '', '```', 'npm test', '```'].join('\n');
    const { container } = render(<Markdown text={md} open={vi.fn()} />);
    const ol = container.querySelector('ol')!;
    expect(ol.querySelectorAll(':scope > li')).toHaveLength(2);
    expect([...ol.querySelectorAll('ul > li')].map((l) => l.textContent)).toEqual(['a sub bullet', 'another']);
    expect(container.querySelector('pre code')?.textContent).toBe('npm test');
  });
  /** @req FR:reactor/board-page/details.markdown.safe */
  it('sanitizes: no raw HTML, and only http and https links', () => {
    const { container } = render(<Markdown text={'<img src=x onerror=alert(1)> [bad](javascript:alert(1)) [ok](https://example.com)'} open={vi.fn()} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(screen.queryByRole('link', { name: 'bad' })).toBeNull();
    expect(screen.getByRole('link', { name: 'ok' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/link.external */
  it('opens a link through the shared helper: in Reactor on a plain click, in the browser on Shift', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    render(<Inline text="[a](https://example.com/x)" open={open} />);
    await user.click(screen.getByRole('link', { name: 'a' }));
    expect(open).toHaveBeenLastCalledWith('https://example.com/x');
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('link', { name: 'a' }));
    expect(open).toHaveBeenLastCalledWith('https://example.com/x', { external: true });
    expect(within(document.body).getAllByRole('link')).toHaveLength(1);
  });
});
