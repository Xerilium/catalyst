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

describe('markdown edge cases in chat', () => {
  /** @req FR:reactor/chat/read.markdown.edges */
  it('renders a blockquote, a rule, and strikethrough', () => {
    const { container } = render(<Markdown rich text={'> quoted **text**\n> second line\n\n---\n\nold ~~gone~~ new'} open={vi.fn()} />);
    expect(container.querySelector('blockquote')?.textContent).toBe('quoted text second line');
    expect(container.querySelector('hr')).not.toBeNull();
    expect(container.querySelector('del')?.textContent).toBe('gone');
  });
  /** @req FR:reactor/chat/read.markdown.edges */
  it('renders task items as read-only checkboxes, nested lists, and loose lists as one list', () => {
    const md = ['- [x] done', '- [ ] open', '  - nested', '    - deeper', '', '- after a gap'].join('\n');
    const { container } = render(<Markdown rich text={md} open={vi.fn()} />);
    const boxes = [...container.querySelectorAll('input[type=checkbox]')] as HTMLInputElement[];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([[true, true], [false, true]]);
    expect(container.querySelectorAll('ul')).toHaveLength(3);
    expect(container.textContent).toContain('after a gap');
    expect(container.textContent).not.toContain('[x]');
  });
  /** @req FR:reactor/chat/read.markdown.edges */
  it('shows an image as a link to it and never loads it', () => {
    const { container } = render(<Markdown rich text={'![the chart](https://example.com/a.png) and ![x](javascript:alert(1))'} open={vi.fn()} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: 'the chart' })).toHaveAttribute('href', 'https://example.com/a.png');
    expect(screen.queryByRole('link', { name: 'x' })).toBeNull();
  });
});
