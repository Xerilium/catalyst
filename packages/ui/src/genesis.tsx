/**
 * The one file of this package that imports Genesis and Fluent UI. A Genesis API change lands here.
 * It loads the Genesis values once, so every page of this package reads the `--gen-` names.
 * @req FR:reactor/app/host.genesis
 */
import '@xerilium/genesis-ui/values.css';

export { AppError, Config, ErrorBoundary, getActiveI18n, initI18n, querystring, resolveString } from '@xerilium/genesis-core';
export { ThemeRegion, useTheme } from '@xerilium/genesis-ui';
export { Badge, Button, Input, Link, Menu, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarActions, MessageBarBody, Select, Textarea, ToggleButton } from '@fluentui/react-components';
export { ArrowClockwise16Regular, ChevronDown16Regular, ChevronRight16Regular } from '@fluentui/react-icons';
