/**
 * A menu with a row of icon commands: the commands come first, then a divider, then the groups of items. No other path puts an item above the commands.
 * @req FR:reactor/board-page/act.select.groups
 */
import type { ReactNode } from 'react';
import { MenuDivider, MenuList } from './genesis';

export function CommandMenu({ commands, children }: { /** The row of icon buttons, always first. */ commands?: ReactNode; children: ReactNode }) {
  return (
    <MenuList>
      {commands}
      {commands ? <MenuDivider /> : null}
      {children}
    </MenuList>
  );
}
