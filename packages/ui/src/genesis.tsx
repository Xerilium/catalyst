/**
 * The one file of this package that imports Genesis and Fluent UI. A Genesis API change lands here.
 * It loads the Genesis values once, so every page of this package reads the `--gen-` names.
 * @req FR:reactor/app/host.genesis
 */
import '@xerilium/genesis-ui/values.css';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Dialog as FluentDialog, Popover, PopoverSurface, PopoverTrigger, Tooltip } from '@fluentui/react-components';
import { Info16Regular } from '@fluentui/react-icons';

export { AppError, Config, ErrorBoundary, getActiveI18n, initI18n, querystring, resolveString } from '@xerilium/genesis-core';
export { ThemeRegion, useTheme } from '@xerilium/genesis-ui';
/** Placeholder rows while a block reads; Genesis has no loading component yet. @req FR:reactor/board-page/settings.health.size */
export { Tab, TabList } from '@fluentui/react-components';
export { Skeleton, SkeletonItem } from '@fluentui/react-components';
/** An area where the focus trap of a dialog does not move the focus, such as a terminal that takes its own keys. @req FR:reactor/sweep-driver/cloud.setup.terminal.focus */
export { useUncontrolledFocus } from '@fluentui/react-components';
/** The busy mark of a running step; Genesis has no spinner yet. @req FR:reactor/sweep-driver/cloud.setup.icons */
export { Spinner, Persona, PresenceBadge, Card, CardHeader, Avatar as FluentAvatar } from '@fluentui/react-components';
export { Badge, Button, Checkbox, Radio, RadioGroup, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Link, Menu, MenuDivider, MenuItem, SplitButton, MenuItemCheckbox, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, ProgressBar, MessageBar, MessageBarActions, MessageBarBody, MenuButton, Select, Switch, Textarea, ToggleButton, Tooltip, Popover, PopoverSurface, PopoverTrigger, Combobox, Option, OptionGroup, Slider, OverlayDrawer, DrawerHeader, DrawerHeaderTitle, DrawerBody, PortalMountNodeProvider } from '@fluentui/react-components';
export { Clock16Regular, Bug16Regular, Comment16Regular, CommentEdit16Regular, Eye16Regular, Flash16Regular, Prohibited16Regular, Star16Regular, ThumbLike16Regular, ThumbDislike16Regular, Wand16Regular, Hourglass16Regular, Pin16Regular, Pin16Filled } from '@fluentui/react-icons';
export { ArrowClockwise20Regular, ArrowLeft20Regular, ArrowRight20Regular, Dismiss20Regular, Filter20Regular, MoreHorizontal20Regular, Navigation20Regular, Open20Regular, PanelLeft20Regular, PanelRight20Regular } from '@fluentui/react-icons';
export { BranchFork16Regular, ArrowRepeatAll16Regular, ChatMultiple16Regular, ArrowClockwise16Regular, ArrowLeft16Regular, ChevronLeft16Regular, Desktop16Regular, ErrorCircle16Regular, WeatherMoon16Regular, WeatherSunny16Regular, ArrowRight16Regular, ChevronDown16Regular, ChevronRight16Regular, ClockAlarm16Regular, Dismiss16Regular, ErrorCircle24Regular, LockClosed16Regular, MoreHorizontal16Regular, Navigation16Regular, Open16Regular, PanelLeft16Regular, PanelRight16Regular, Search16Regular, Settings16Regular, TaskListSquareLtr24Regular, Flag16Regular, Target16Regular, TextBulletListLtr16Regular, Filter16Regular, Checkmark16Regular, ArrowSync16Regular, PersonSwap16Regular, PersonAlert20Regular, Pin20Regular, Settings20Regular, Flag20Regular, Person16Regular, Dismiss12Regular, Bot24Regular, Folder16Regular, Edit16Regular, Play16Regular, ArrowExit16Regular, Key16Regular, ArrowDownload16Regular, Rename16Regular, Emoji16Regular, ArrowUp16Regular, ArrowDown16Regular, Delete16Regular, FolderArrowRight16Regular, Info16Regular, Warning16Regular, Add16Regular, CheckmarkCircle16Regular, DismissCircle16Regular, Circle16Regular, PauseCircle16Regular, Broom16Regular, Bot16Regular, Alert16Regular, Alert20Regular, Alert16Filled, Alert20Filled, ArrowSyncDismiss16Regular } from '@fluentui/react-icons';
/** The icons of Monitoring. */
export { CheckmarkCircle24Filled, DismissCircle24Filled } from '@fluentui/react-icons';
export { ArrowSync20Regular, Person20Regular, ChevronRight20Regular, ErrorCircle12Filled, Pause12Filled, Pause20Regular, Play20Regular, Stop20Regular, Warning12Filled, Window20Regular } from '@fluentui/react-icons';
export { Beaker16Regular, Copy16Regular, DataUsage16Regular, Save16Regular, Stop16Filled, Stop16Regular, PersonFeedback20Regular } from '@fluentui/react-icons';
/** The icons of cloud runs. */
export { ArrowStepOver16Regular, Cloud16Regular, CloudCheckmark16Regular, CloudDismiss16Regular, CloudSync16Regular } from '@fluentui/react-icons';
/** The icons of the setup prompt: a PR, a repo, a collection, and all repos. */
export { Warning16Filled, Info16Filled, CheckmarkCircle16Filled, ErrorCircle16Filled, RadioButton16Filled, RadioButton16Regular, Rocket16Filled, Rocket16Regular, Star16Filled } from '@fluentui/react-icons';
export { Apps16Regular, BranchRequest16Regular, Collections16Regular } from '@fluentui/react-icons';

/**
 * A dialog that gives the focus back to the control that opened it, also when the page opens it from a menu or a key.
 * Fluent does that only for a trigger it wraps.
 * @req FR:reactor/board-page/look.dialog.focus
 */
export function Dialog(props: ComponentProps<typeof FluentDialog>) {
  const from = useRef<HTMLElement | null>(null);
  const open = props.open !== false;
  if (open && !from.current && typeof document !== 'undefined') from.current = document.activeElement as HTMLElement | null;
  useEffect(() => {
    if (open) return undefined;
    const el = from.current; from.current = null;
    const t = setTimeout(() => { if (el?.isConnected && (!document.activeElement || document.activeElement === document.body)) el.focus(); }, 0);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => () => { const el = from.current; if (el?.isConnected) setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) el.focus(); }, 0); }, []);
  return <FluentDialog {...props} />;
}

/** The words and the info icon of a label: the icon stays on the line of the last word. */
const JOIN = '\u2060';

/**
 * A label with an info icon. The Fluent tooltip shows the words on hover and on keyboard focus, and `Esc` closes them; a click or tap focuses the icon, so it shows them too.
 * Fluent's InfoLabel shows them only on a click, so this one takes its place. The icon sits on the line of the last word, and the words show in the layer of the page (`PortalMountNodeProvider`), never inside a card.
 * @req FR:reactor/board-page/look.controls.info
 * @req FR:reactor/board-page/look.controls.info.inline
 * @req FR:reactor/board-page/look.controls.info.layer
 */
export function InfoLabel({ info, children, className, more, label = 'Information' }: { info: string; children?: ReactNode; className?: string; /** A link in the balloon, which makes it a popover the owner can reach. */ more?: InfoMore; /** The name of the icon and of its balloon. */ label?: string }) {
  return (
    <span className={className ? `rx-infol ${className}` : 'rx-infol'}>
      {/* The words keep their own element, so the joiner does not change their text. */}
      {children != null && children !== '' ? <><span className="rx-infoc">{children}</span>{JOIN}</> : null}
      {more ? <InfoBalloon text={info} more={more} label={label} />
        : <Tooltip content={{ children: info, className: 'rx-infotip' }} relationship="description" withArrow positioning="above">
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
 * The balloon shows in the layer of the page, never inline, so no card clips it; `Tab` from the icon goes to the link, and `Tab` from the link goes on past the icon.
 * @req FR:reactor/board-page/look.controls.info
 * @req FR:reactor/board-page/look.controls.info.layer
 * @req FR:reactor/board-page/look.controls.info.more
 * @req FR:reactor/board-page/open.groups.info
 */
export function InfoBalloon({ text, more, label }: { text: string; more: InfoMore; label: string }) {
  const [open, setOpen] = useState(false);
  const icon = useRef<HTMLButtonElement | null>(null);
  const link = useRef<HTMLButtonElement | null>(null);
  /** Moves the focus to the control after the icon, as `Tab` would with no balloon. */
  const past = () => {
    const doc = icon.current?.ownerDocument;
    if (!doc || !icon.current) return;
    const all = [...doc.querySelectorAll<HTMLElement>(TABBABLE)].filter((x) => !x.closest('.rx-infop'));
    all[all.indexOf(icon.current) + 1]?.focus();
  };
  // Fluent moves the focus into a popover when it opens; off here, so the focus stays on the icon until Tab. A click on the icon opens the balloon and never closes it, since focus may have opened it a moment before.
  return (
    <span className="rx-infow">
      <Popover open={open} onOpenChange={(e, d) => { if (!d.open && e?.type === 'click' && (e.target as Element | null)?.closest?.('.rx-infob')) return; setOpen(d.open); }} openOnHover mouseLeaveDelay={300} withArrow positioning="above" unstable_disableAutoFocus>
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
export { Chat16Regular, Broom20Regular, Bot20Regular, ClipboardTaskListLtr20Regular } from '@fluentui/react-icons';
export { ArrowCounterclockwise16Regular } from '@fluentui/react-icons';
export { Checkmark24Regular, ArrowClockwise24Regular, ArrowSync24Regular, ArrowLeft24Regular, Dismiss24Regular, Filter24Regular, MoreHorizontal24Regular, Navigation24Regular, PanelLeft24Regular, PanelRight24Regular, PersonFeedback24Regular, Settings24Regular, ArrowRight24Regular, Broom24Regular, ClipboardTaskListLtr24Regular, Open24Regular, Play24Regular, Keyboard24Regular, TextBulletListLtr24Regular } from '@fluentui/react-icons';
export { PersonAdd16Regular, PersonArrowRight16Regular, ArrowUndo16Regular, ArrowDown12Regular } from '@fluentui/react-icons';
