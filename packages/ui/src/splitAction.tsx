/**
 * The split button of the app, as in Refresh list: a primary button and a chevron that always opens a menu. Enter runs the primary; Alt+Down on the primary, or a click on the chevron, opens the menu.
 * Nothing is remembered between uses, so the primary stays the same.
 * @req FR:reactor/actions/loop.split
 */
import { useState, type ReactNode } from 'react';
import { Button, ChevronDown16Regular, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger } from './genesis';

export interface SplitItem { id: string; label: string; hint?: string; icon?: ReactNode; onPick: () => void }

export function SplitAction({ label, icon, onPrimary, items, group, more, testId, size = 'small', appearance = 'secondary', disabled }: {
  label: string; icon?: ReactNode; onPrimary: () => void; items: readonly SplitItem[]; /** The accessible name of the pair. */ group: string; /** The accessible name of the chevron. */ more: string; testId?: string;
  size?: 'small' | 'medium' | 'large'; appearance?: 'primary' | 'secondary' | 'subtle'; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="rx-split2 rx-splita" role="group" aria-label={group} {...(testId ? { 'data-testid': testId } : {})}>
      <Button appearance={appearance} size={size} className="rx-cb rx-rf" icon={icon as never} disabled={disabled} data-testid={testId ? `${testId}-primary` : undefined}
        onClick={onPrimary} onKeyDown={(e) => { if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } }}>{label}</Button>
      <Menu open={open} onOpenChange={(_, d) => setOpen(d.open)}>
        <MenuTrigger disableButtonEnhancement>
          <Button appearance={appearance} size={size} className="rx-cb rx-cbm" icon={<ChevronDown16Regular />} aria-label={more} title={more} disabled={disabled} data-testid={testId ? `${testId}-more` : undefined} />
        </MenuTrigger>
        <MenuPopover className="rx-menu">
          <MenuList>
            {items.map((it) => (
              <MenuItem key={it.id} icon={it.icon as never} data-testid={testId ? `${testId}-${it.id}` : undefined} onClick={it.onPick}>
                <span className="rx-fmi">{it.label}{it.hint && <span className="rx-fsl">{it.hint}</span>}</span>
              </MenuItem>
            ))}
          </MenuList>
        </MenuPopover>
      </Menu>
    </span>
  );
}
