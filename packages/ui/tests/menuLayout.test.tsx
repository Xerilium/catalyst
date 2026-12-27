import { readFileSync, readdirSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Menu, MenuItem, MenuPopover, MenuTrigger, Button } from '../src/genesis';
import { CommandMenu } from '../src/menuLayout';
import './setup';

afterEach(cleanup);

// @req FR:reactor/board-page/act.select.groups
describe('a menu with an icon command row', () => {
  it('always renders the commands slot first, then a divider, then the items', () => {
    render(<Menu open><MenuTrigger disableButtonEnhancement><Button>m</Button></MenuTrigger><MenuPopover><CommandMenu commands={<div role="group" aria-label="Quick actions" />}><MenuItem>Run now</MenuItem><MenuItem>Sweep</MenuItem></CommandMenu></MenuPopover></Menu>);
    const list = screen.getByRole('menu');
    const kids = [...list.children].map((c) => (c.className.includes('MenuDivider') ? 'separator' : c.getAttribute('role')) + ':' + (c.getAttribute('aria-label') ?? c.textContent));
    expect(kids[0]).toBe('group:Quick actions');
    expect(kids[1]).toMatch(/^separator/);
    expect(kids.slice(2)).toEqual(['menuitem:Run now', 'menuitem:Sweep']);
  });
  it('is the only place where the quick-action row is built, so no item can sit above it', () => {
    const rows = readFileSync('src/rows.tsx', 'utf8');
    const menu = rows.slice(rows.indexOf('export function ActionMenu'));
    // The row of icons is the `commands` of the shared component; the items go in its children.
    expect(menu).toMatch(/<CommandMenu commands=\{/);
    const hits = readdirSync('src').filter((f) => /\.tsx$/.test(f) && readFileSync(`src/${f}`, 'utf8').includes('rx-cbar"')).sort();
    expect(hits).toEqual(['rows.tsx']);
    // No MenuItem comes before the commands in the popover.
    const pop = menu.slice(menu.indexOf('<MenuPopover className="rx-menu rx-cbar-menu"'));
    expect(pop.indexOf('<CommandMenu')).toBeGreaterThan(-1);
    expect(pop.slice(0, pop.indexOf('<CommandMenu')).includes('<MenuItem')).toBe(false);
  });
});
