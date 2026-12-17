/**
 * The one file of this package that imports Genesis and Fluent UI. A Genesis API change lands here.
 * It loads the Genesis values once, so every page of this package reads the `--gen-` names.
 * @req FR:reactor/app/host.genesis
 */
import '@xerilium/genesis-ui/values.css';

export { AppError, Config, ErrorBoundary, getActiveI18n, initI18n, querystring, resolveString } from '@xerilium/genesis-core';
export { ThemeRegion, useTheme } from '@xerilium/genesis-ui';
export { Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Link, Menu, MenuDivider, MenuItem, MenuItemCheckbox, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, ProgressBar, MessageBar, MessageBarActions, MessageBarBody, Select, Switch, Textarea, ToggleButton, Tooltip, Combobox, Option, OptionGroup, Checkbox, Slider, InfoLabel } from '@fluentui/react-components';
export { ArrowClockwise16Regular, ArrowLeft16Regular, Desktop16Regular, ErrorCircle16Regular, WeatherMoon16Regular, WeatherSunny16Regular, ArrowRight16Regular, ChevronDown16Regular, ChevronRight16Regular, ClockAlarm16Regular, Dismiss16Regular, ErrorCircle24Regular, LockClosed16Regular, MoreHorizontal16Regular, Navigation16Regular, Open16Regular, PanelLeft16Regular, PanelRight16Regular, Search16Regular, Settings16Regular, TaskListSquareLtr24Regular, Flag16Regular, Target16Regular, TextBulletListLtr16Regular, Filter16Regular, Checkmark16Regular, ArrowSync16Regular, PersonSwap16Regular, PersonAlert20Regular, Settings20Regular, Flag20Regular, Person16Regular, Dismiss12Regular, Bot24Regular, Folder16Regular, Edit16Regular, Play16Regular, ArrowExit16Regular, Key16Regular, ArrowDownload16Regular, Rename16Regular, Emoji16Regular, ArrowUp16Regular, ArrowDown16Regular, Delete16Regular, FolderArrowRight16Regular, Info16Regular, Warning16Regular, Add16Regular, CheckmarkCircle16Regular, DismissCircle16Regular, Circle16Regular, PauseCircle16Regular, Broom16Regular } from '@fluentui/react-icons';
