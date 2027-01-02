/**
 * The menu of a PR link: a right-click, the menu key, or Shift+F10 on any link to a PR, or on a row of the board, offers to copy its address and to open it on GitHub.
 * One listener serves every list, so Focus, chat, and Monitoring links need no code of their own.
 * @req FR:reactor/board-page/ui.link.menu
 * @req FR:reactor/app/link.copy
 */
import { useEffect, useState } from 'react';
import { reactorLinkOf } from '@xerilium/catalyst-queue/prLink';
import { paneLayerFor } from './confirmPopover';
import { Copy16Regular, Menu, MenuItem, MenuList, MenuPopover, Open16Regular, PortalMountNodeProvider } from './genesis';
import { S } from './strings';

const PR = /^https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+(?:[/?#]|$)/;
const FIELD = 'input, textarea, [contenteditable=""], [contenteditable="true"]';

/** The PR address the target stands for: a PR link itself, or the line of a board row. */
function prAt(target: Element): { url: string; from: HTMLElement } | null {
  if (target.closest(FIELD)) return null;
  const link = target.closest<HTMLElement>('a[href]');
  if (link) { const url = link.getAttribute('href')!; return PR.test(url) ? { url, from: link } : null; }
  const row = target.closest<HTMLElement>('.rx-row');
  if (!row || !(target === row || target.closest('.rx-rl'))) return null;
  const url = row.querySelector('[data-cell=number] a[href]')?.getAttribute('href');
  return url && PR.test(url) ? { url, from: row } : null;
}

type At = { url: string; from: HTMLElement; x: number; y: number };

/** Mount once. */
export function PrLinkMenu({ open }: { open: (url: string, opts: { external: true }) => void }) {
  const [at, setAt] = useState<At | null>(null);
  useEffect(() => {
    const show = (e: Event, point?: { x: number; y: number }) => {
      const target = e.target as Element;
      const hit = !e.defaultPrevented && prAt(target);
      // Words the owner selected keep the menu of the browser, which copies them.
      const sel = window.getSelection();
      if (!hit || (sel?.toString() && sel.containsNode(target, true))) return;
      e.preventDefault();
      const box = hit.from.getBoundingClientRect();
      setAt({ ...hit, ...(point ?? { x: box.left, y: box.bottom }) });
    };
    const mouse = (e: MouseEvent) => show(e, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : undefined);
    // macOS sends no `contextmenu` event for these keys.
    const key = (e: KeyboardEvent) => { if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) show(e); };
    document.addEventListener('contextmenu', mouse);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('contextmenu', mouse); document.removeEventListener('keydown', key); };
  }, []);
  if (!at) return null;
  const close = () => { setAt(null); if (at.from.isConnected) setTimeout(() => at.from.focus({ preventScroll: true }), 0); };
  const layer = paneLayerFor(at.from);
  const link = reactorLinkOf(at.url);
  const menu = (
    <Menu key={`${at.x},${at.y}`} open onOpenChange={(_, d) => { if (!d.open) close(); }} positioning={{ target: { getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) }, position: 'below', align: 'start' }}>
      <MenuPopover>
        <MenuList>
          <MenuItem icon={<Copy16Regular />} onClick={() => { void navigator.clipboard?.writeText(at.url); close(); }}>{S.copyGitHubLink}</MenuItem>
          {link && <MenuItem icon={<Copy16Regular />} onClick={() => { void navigator.clipboard?.writeText(link); close(); }}>{S.copyReactorLink}</MenuItem>}
          <MenuItem icon={<Open16Regular />} onClick={() => { open(at.url, { external: true }); close(); }}>{S.sOpenOnGitHub}</MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
  return layer ? <PortalMountNodeProvider value={layer}>{menu}</PortalMountNodeProvider> : menu;
}
