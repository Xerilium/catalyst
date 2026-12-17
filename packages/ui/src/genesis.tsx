/**
 * The one file of this package that imports Genesis and Fluent UI. A Genesis API change lands here.
 * It loads the Genesis values once, so every page of this package reads the `--gen-` names.
 * @req FR:reactor/app/host.genesis
 */
import '@xerilium/genesis-ui/values.css';
import { useState, type ReactNode } from 'react';
import { Popover, PopoverSurface, PopoverTrigger, Tooltip } from '@fluentui/react-components';
import { Info16Regular } from '@fluentui/react-icons';

export { AppError, Config, ErrorBoundary, getActiveI18n, initI18n, querystring, resolveString } from '@xerilium/genesis-core';
export { ThemeRegion, useTheme } from '@xerilium/genesis-ui';
export { Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Link, Menu, MenuDivider, MenuItem, MenuItemCheckbox, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, ProgressBar, MessageBar, MessageBarActions, MessageBarBody, Select, Switch, Textarea, ToggleButton, Tooltip, Combobox, Option, OptionGroup, Slider, OverlayDrawer, DrawerHeader, DrawerHeaderTitle, DrawerBody, PortalMountNodeProvider } from '@fluentui/react-components';
export { ArrowClockwise16Regular, ArrowLeft16Regular, Desktop16Regular, ErrorCircle16Regular, WeatherMoon16Regular, WeatherSunny16Regular, ArrowRight16Regular, ChevronDown16Regular, ChevronRight16Regular, ClockAlarm16Regular, Dismiss16Regular, ErrorCircle24Regular, LockClosed16Regular, MoreHorizontal16Regular, Navigation16Regular, Open16Regular, PanelLeft16Regular, PanelRight16Regular, Search16Regular, Settings16Regular, TaskListSquareLtr24Regular, Flag16Regular, Target16Regular, TextBulletListLtr16Regular, Filter16Regular, Checkmark16Regular, ArrowSync16Regular, PersonSwap16Regular, PersonAlert20Regular, Settings20Regular, Flag20Regular, Person16Regular, Dismiss12Regular, Bot24Regular, Folder16Regular, Edit16Regular, Play16Regular, ArrowExit16Regular, Key16Regular, ArrowDownload16Regular, Rename16Regular, Emoji16Regular, ArrowUp16Regular, ArrowDown16Regular, Delete16Regular, FolderArrowRight16Regular, Info16Regular, Warning16Regular, Add16Regular, CheckmarkCircle16Regular, DismissCircle16Regular, Circle16Regular, PauseCircle16Regular, Broom16Regular, Bot16Regular } from '@fluentui/react-icons';

/**
 * A label with an info icon. The Fluent tooltip shows the words on hover and on keyboard focus, and `Esc` closes them; a click or tap focuses the icon, so it shows them too.
 * Fluent's InfoLabel shows them only on a click, so this one takes its place.
 * @req FR:reactor/board-page/look.controls.info
 */
export function InfoLabel({ info, children, className, more, label = 'Information' }: { info: string; children?: ReactNode; className?: string; /** A link in the balloon, which makes it a popover the owner can reach. */ more?: InfoMore; /** The name of the icon and of its balloon. */ label?: string }) {
  return (
    <span className={className ? `rx-infol ${className}` : 'rx-infol'}>
      {children}
      {more ? <InfoBalloon text={info} more={more} label={label} />
        : <Tooltip content={info} relationship="description" withArrow positioning="above">
            <button type="button" className="rx-infob" aria-label={label} onClick={(e) => e.currentTarget.focus()}><Info16Regular aria-hidden /></button>
          </Tooltip>}
    </span>
  );
}

/** A link in an info balloon. */
export interface InfoMore { label: string; onClick: () => void }

/**
 * An info icon whose balloon holds words and a link. It opens on hover and on keyboard focus, and on a click or tap; `Esc` closes it.
 * The balloon sits next to the icon in the page, so `Tab` from the icon reaches the link.
 * @req FR:reactor/board-page/look.controls.info
 * @req FR:reactor/board-page/open.groups.info
 */
export function InfoBalloon({ text, more, label }: { text: string; more: InfoMore; label: string }) {
  const [open, setOpen] = useState(false);
  // A click on the icon opens the balloon and never closes it, since focus may have opened it a moment before.
  return (
    <Popover open={open} onOpenChange={(e, d) => { if (!d.open && e?.type === 'click' && (e.target as Element | null)?.closest?.('.rx-infob')) return; setOpen(d.open); }} openOnHover mouseLeaveDelay={300} withArrow positioning="above" inline>
      <PopoverTrigger disableButtonEnhancement>
        <button type="button" className="rx-infob" aria-label={label} aria-expanded={open} onFocus={() => setOpen(true)}><Info16Regular aria-hidden /></button>
      </PopoverTrigger>
      <PopoverSurface className="rx-infop" role="dialog" aria-label={label}>
        <p className="rx-infot">{text}</p>
        <button type="button" className="rx-infom" onClick={() => { setOpen(false); more.onClick(); }}>{more.label}</button>
      </PopoverSurface>
    </Popover>
  );
}
