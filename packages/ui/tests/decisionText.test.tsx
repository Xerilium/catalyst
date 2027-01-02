import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../src/markdown';
import { fieldLines } from '../src/format';

const Q = 'The AI cannot resolve the rebase without a choice of yours. Which side wins for the whole branch?\nA) collapse the two migrations into one and drop the older file\nB) keep both and rename the newer one\nC) stop and let you do it by hand `x.sql`';

describe('decision text', () => {
  // @req FR:reactor/board-page/details.full
  it('shows a long multi-option question whole: the question as a paragraph, each option as a list item, code as code', () => {
    const { container } = render(<Markdown text={Q} open={() => undefined} />);
    expect(container.querySelectorAll('li')).toHaveLength(3);
    expect(container.textContent).toContain('Which side wins for the whole branch?');
    expect(container.textContent).toContain('stop and let you do it by hand');
    expect(container.textContent).not.toContain('…');
    expect(container.querySelector('code')?.textContent).toBe('x.sql');
  });
  // @req FR:reactor/board-page/details.full
  it('splits a one-line question at A) and B) options', () => {
    expect(fieldLines('Which? A) one B) two C) three').map((l) => l.text)).toEqual(['Which?', 'A) one', 'B) two', 'C) three']);
  });
});
