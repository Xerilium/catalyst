/**
 * The one file of this package that imports Genesis and Fluent UI. A Genesis API change lands here.
 * It loads the Genesis values once, so every page of this package reads the `--gen-` names.
 * @req FR:reactor/app/host.genesis
 */
import '@xerilium/genesis-ui/values.css';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Popover, PopoverSurface, PopoverTrigger, Tooltip } from '@fluentui/react-components';
import { Info16Regular } from '@fluentui/react-icons';

export { AppError, Config, ErrorBoundary, getActiveI18n, initI18n, querystring, resolveString } from '@xerilium/genesis-core';
export { ThemeRegion, useTheme } from '@xerilium/genesis-ui';
/** Placeholder rows while a block reads; Genesis has no loading component yet. @req FR:reactor/board-page/settings.health.size */
export { Skeleton, SkeletonItem } from '@fluentui/react-components';
export { Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Link, Menu, MenuDivider, MenuItem, MenuItemCheckbox, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, ProgressBar, MessageBar, MessageBarActions, MessageBarBody, Select, Switch, Textarea, ToggleButton, Tooltip, Combobox, Option, OptionGroup, Slider, OverlayDrawer, DrawerHeader, DrawerHeaderTitle, DrawerBody, PortalMountNodeProvider } from '@fluentui/react-components';
export { ArrowClockwise16Regular, ArrowLeft16Regular, Desktop16Regular, ErrorCircle16Regular, WeatherMoon16Regular, WeatherSunny16Regular, ArrowRight16Regular, ChevronDown16Regular, ChevronRight16Regular, ClockAlarm16Regular, Dismiss16Regular, ErrorCircle24Regular, LockClosed16Regular, MoreHorizontal16Regular, Navigation16Regular, Open16Regular, PanelLeft16Regular, PanelRight16Regular, Search16Regular, Settings16Regular, TaskListSquareLtr24Regular, Flag16Regular, Target16Regular, TextBulletListLtr16Regular, Filter16Regular, Checkmark16Regular, ArrowSync16Regular, PersonSwap16Regular, PersonAlert20Regular, Settings20Regular, Flag20Regular, Person16Regular, Dismiss12Regular, Bot24Regular, Folder16Regular, Edit16Regular, Play16Regular, ArrowExit16Regular, Key16Regular, ArrowDownload16Regular, Rename16Regular, Emoji16Regular, ArrowUp16Regular, ArrowDown16Regular, Delete16Regular, FolderArrowRight16Regular, Info16Regular, Warning16Regular, Add16Regular, CheckmarkCircle16Regular, DismissCircle16Regular, Circle16Regular, PauseCircle16Regular, Broom16Regular, Bot16Regular } from '@fluentui/react-icons';
/** The icons of Monitoring. */
export { Copy16Regular, DataUsage16Regular } from '@fluentui/react-icons';

/** The words and the info icon of a label: the icon stays on the line of the last word. */
const JOIN = '\u2060';

/**
 * The top layer of the page: one fixed layer at the end of the theme region, so a balloon inherits the theme and shows over every card, flyout, and scroll area.
 * Outside a theme region (a test, a bare page) Fluent's own portal stands in.
 * @req FR:reactor/board-page/look.controls.info.layer
 */
function useTopLayer(): [(el: HTMLElement | null) => void, HTMLElement | undefined] {
  const [node, setNode] = useState<HTMLElement | undefined>(undefined);
  const ref = useCallback((el: HTMLElement | null) => {
    const root = el?.closest('.rx-region') ?? el?.closest('[data-gen-mode]');
    if (!root) return;
    let top = root.querySelector<HTMLElement>(':scope > .rx-toplayer');
    if (!top) { top = el!.ownerDocument.createElement('div'); top.className = 'rx-toplayer'; root.appendChild(top); }
    setNode(top);
  }, []);
  return [ref, node];
}

/**
 * A label with an info icon. The Fluent tooltip shows the words on hover and on keyboard focus, and `Esc` closes them; a click or tap focuses the icon, so it shows them too.
 * Fluent's InfoLabel shows them only on a click, so this one takes its place. The icon sits on the line of the last word, and the words show on the top layer.
 * @req FR:reactor/board-page/look.controls.info
 * @req FR:reactor/board-page/look.controls.info.inline
 * @req FR:reactor/board-page/look.controls.info.layer
 */
export function InfoLabel({ info, children, className, more, label = 'Information' }: { info: string; children?: ReactNode; className?: string; /** A link in the balloon, which makes it a popover the owner can reach. */ more?: InfoMore; /** The name of the icon and of its balloon. */ label?: string }) {
  const [ref, top] = useTopLayer();
  return (
    <span ref={ref} className={className ? `rx-infol ${className}` : 'rx-infol'}>
      {children}{children != null && children !== '' ? JOIN : null}
      {more ? <InfoBalloon text={info} more={more} label={label} />
        : <Tooltip content={{ children: info, className: 'rx-infotip' }} relationship="description" withArrow positioning={{ position: 'above', strategy: 'fixed' }} {...(top ? { mountNode: top } : {})}>
            <button type="button" className="rx-infob" aria-label={label} onClick={(e) => e.currentTarget.focus()}><Info16Regular aria-hidden /></button>
          </Tooltip>}
    </span>
  );
}

/** A link in an info balloon. */
export interface InfoMore { label: string; onClick: () => void }

/** The controls a key can reach, in page order. */
const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * An info icon whose balloon holds words and a link at the end of the sentence. It opens on hover and on keyboard focus, and on a click or tap; `Esc` closes it.
 * The balloon shows on the top layer, so no card clips it; `Tab` from the icon goes to the link, and `Tab` from the link goes on past the icon.
 * @req FR:reactor/board-page/look.controls.info
 * @req FR:reactor/board-page/look.controls.info.layer
 * @req FR:reactor/board-page/look.controls.info.more
 * @req FR:reactor/board-page/open.groups.info
 */
export function InfoBalloon({ text, more, label }: { text: string; more: InfoMore; label: string }) {
  const [open, setOpen] = useState(false);
  const [ref, top] = useTopLayer();
  const icon = useRef<HTMLButtonElement | null>(null);
  const link = useRef<HTMLButtonElement | null>(null);
  /** Moves the focus to the control after the icon, as `Tab` would with no balloon. */
  const past = () => {
    const doc = icon.current?.ownerDocument;
    if (!doc || !icon.current) return;
    const all = [...doc.querySelectorAll<HTMLElement>(TABBABLE)].filter((x) => !x.closest('.rx-infop'));
    all[all.indexOf(icon.current) + 1]?.focus();
  };
  // A click on the icon opens the balloon and never closes it, since focus may have opened it a moment before.
  return (
    <span ref={ref} className="rx-infow">
      <Popover open={open} onOpenChange={(e, d) => { if (!d.open && e?.type === 'click' && (e.target as Element | null)?.closest?.('.rx-infob')) return; setOpen(d.open); }} openOnHover mouseLeaveDelay={300} withArrow positioning={{ position: 'above', strategy: 'fixed' }} {...(top ? { mountNode: top } : {})}>
        <PopoverTrigger disableButtonEnhancement>
          <button ref={icon} type="button" className="rx-infob" aria-label={label} aria-expanded={open} onFocus={() => setOpen(true)}
            onKeyDown={(e) => { if (e.key === 'Tab' && !e.shiftKey && open && link.current) { e.preventDefault(); link.current.focus(); } }}><Info16Regular aria-hidden /></button>
        </PopoverTrigger>
        <PopoverSurface className="rx-infop" role="dialog" aria-label={label}>
          <p className="rx-infot">{text} <button ref={link} type="button" className="rx-infom"
            onKeyDown={(e) => { if (e.key === 'Tab') { e.preventDefault(); setOpen(false); if (e.shiftKey) icon.current?.focus(); else past(); } }}
            onClick={() => { setOpen(false); more.onClick(); }}>{more.label}</button></p>
        </PopoverSurface>
      </Popover>
    </span>
  );
}
