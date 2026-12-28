import { readdirSync, readFileSync } from 'node:fs';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Disclosure } from '../src/disclosure';
import { FactsStrip } from '../src/focus/FactsStrip';
import './setup';

afterEach(cleanup);

/** @req FR:reactor/focus/path.details */
describe('the one disclosure', () => {
  it('is a button with a chevron and aria-expanded that shows its content on click, Enter, and Space', async () => {
    const user = userEvent.setup();
    const Host = () => { const [o, set] = require('react').useState(false); return <Disclosure label="Details" open={o} onToggle={() => set(!o)}><p>body</p></Disclosure>; };
    render(<Host />);
    const b = screen.getByRole('button', { name: 'Details' });
    expect(b).toHaveAttribute('aria-expanded', 'false');
    expect(b.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('body')).not.toBeVisible();
    await user.click(b);
    expect(b).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('body')).toBeVisible();
    expect(b.getAttribute('aria-controls')).toBe(screen.getByText('body').parentElement!.id);
    b.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('body')).not.toBeVisible();
    await user.keyboard(' ');
    expect(screen.getByText('body')).toBeVisible();
  });
  it('leaves no native details element or summary in any component, so no browser triangle shows', () => {
    const offenders = readdirSync('src').concat(readdirSync('src/focus').map((f) => `focus/${f}`)).filter((f) => /\.tsx$/.test(f)).filter((f) => /<details\b|<summary\b/.test(readFileSync(`src/${f}`, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

const row = (d: Record<string, unknown>): QueueRow => ({ url: 'u', repo: 'acme/app', number: 1, title: 't', action: 'review', reason: '', minutes: 1, collection: 'Core', group: 'review', detail: { subject: 's', ...d } } as QueueRow);
const NOW = Date.parse('2026-12-13T12:00:00Z');

/** @req FR:reactor/focus/review.facts @req FR:reactor/focus/path.details */
describe('the facts of a PR as one strip', () => {
  const strip = () => render(<FactsStrip row={row({ author: 'octo', ci: 'failing', files: 4, added: 108, deleted: 5, xeLines: 25, updatedAt: '2026-12-12T20:00:00Z' })} now={NOW} />).container.firstElementChild as HTMLElement;
  it('is a wrapping row of icon and value items with no table and no label column', () => {
    const s = strip();
    expect(s.querySelector('dl, table, dt')).toBeNull();
    expect(s.getAttribute('role')).toBe('list');
    const items = [...s.querySelectorAll('[data-fact]')].map((x) => x.getAttribute('data-fact'));
    expect(items).toEqual(['author', 'size', 'checks', 'review', 'activity']);
    for (const i of s.querySelectorAll('[data-fact]')) expect(i.getAttribute('role')).toBe('listitem');
  });
  it('draws the author as the shared circle avatar, the size with green and red numbers, and the checks as a dot', () => {
    const s = strip();
    const author = s.querySelector('[data-fact=author]')!;
    expect(author.querySelector('.rx-pav')).not.toBeNull();
    expect(author).toHaveTextContent('octo');
    const size = s.querySelector('[data-fact=size]')!;
    expect(size).toHaveTextContent('4 files');
    expect(size.querySelector('.rx-fadd')).toHaveTextContent('+108');
    expect(size.querySelector('.rx-fdel')).toHaveTextContent('-5');
    expect(size).toHaveTextContent('25 spec lines');
    const checks = s.querySelector('[data-fact=checks]')!;
    expect(checks.querySelector('.rx-fdot[data-state=failing]')).not.toBeNull();
    expect(checks).toHaveTextContent('Failing');
    expect(s.querySelector('[data-fact=review]')).toHaveTextContent('Not approved yet');
    expect(s.querySelector('[data-fact=review] svg')).not.toBeNull();
    expect(s.querySelector('[data-fact=activity]')).toHaveTextContent('16h ago');
    expect(s.querySelector('[data-fact=activity] svg')).not.toBeNull();
  });
  it('names each fact for a screen reader, with no visible label column', () => {
    const s = strip();
    expect(within(s).getAllByRole('listitem').every((i) => !!i.getAttribute('aria-label'))).toBe(true);
  });
  it('has no container box and uses the 4px scale', () => {
    const css = readFileSync('src/focus/focus.css', 'utf8');
    const rule = /\.rx-fo-facts \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).not.toMatch(/border:|background:|box-shadow/);
    expect(rule).toMatch(/flex-wrap: wrap/);
    expect(rule).toMatch(/gap: 4px 16px/);
  });
});

/** @req FR:reactor/focus/path.details */
describe('the Details of a Focus step', () => {
  it('stays closed by default, and one choice applies to every step and the next session', async () => {
    sessionStorage.removeItem('reactor.focus.details');
    const { FocusView } = await import('../src/focus/FocusView');
    expect(FocusView).toBeTypeOf('function');
    const src = readFileSync('src/focus/FocusView.tsx', 'utf8');
    expect(src).toMatch(/sessionStorage\.getItem\('reactor\.focus\.details'\) === '1'/);
    expect(src).toMatch(/<Disclosure[^>]*label=\{S\.focusDetails\}/);
  });
});

/** @req FR:reactor/focus/review.facts */
describe('the progress block of Focus', () => {
  it('keeps 32 px between the progress and the PR identity, the finish, and the empty state, and the track and counts 4 px apart', () => {
    const css = readFileSync('src/focus/focus.css', 'utf8');
    expect(css).toMatch(/\.rx-sh-wrap \{[^}]*margin-block-end: 32px/);
    expect(css).toMatch(/\.rx-sh-line \{[^}]*margin-top: 4px/);
  });
});
