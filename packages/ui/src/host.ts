/**
 * What a shell gives the page. No credential is part of it: a host keeps any secret itself.
 */
import type { OpenOptions, PaneHost } from './pane';
import type { Platform } from './platform';
import type { Banner, PageState, QueueList, ReadStep, SavedActions, PrAction } from '@xerilium/catalyst-queue/schema';

/** What the host reports while it reads. */
export interface LoadStatus { step?: ReadStep; ownOnly?: boolean }

/** A menu command the shell sends to the page. */
export type ShellCommand = 'settings' | 'scope' | 'shortcuts' | 'refresh' | 'nav' | 'nav-size';

/** The repo rules the Settings window reads and saves, as the policy route answers them. */
export interface PolicyView { file: string; values: Record<string, string>; repos: { repo: string; collection: string; excluded: boolean }[] }

/** Where the sign-in token comes from, as the account route answers it. The token is never part of it. @req FR:reactor/github-connection/auth.account */
export interface AccountView { source: 'GITHUB_TOKEN' | 'gh' | null; picked: 'auto' | 'GITHUB_TOKEN' | 'gh'; order: ('GITHUB_TOKEN' | 'gh')[]; sources: { id: 'GITHUB_TOKEN' | 'gh'; label: string; has: boolean }[] }

/** What the page asks of the host. Nothing here merges, approves, or closes a PR. */
export type QueueAction = { type: 'refresh' } | { type: 'run'; /** The `approve` and `autopilot` keys the owner confirmed. */ confirm?: string[] };

/**
 * @req FR:reactor/board-page/open.input
 * @req FR:reactor/board-page/$queue-host
 * @req FR:reactor/board-page/keep.save
 * @req FR:reactor/board-page/read.@host
 * @req FR:reactor/board-page/read.input
 */
export interface QueueHost {
  /** The queue. Rejects with a readable message when the read fails. */
  queue(): Promise<QueueList>;
  /** Calls `fn` when the list may have changed. Returns the unsubscribe. */
  subscribe(fn: () => void): () => void;
  act(action: QueueAction): Promise<void>;
  /** The read step now, and whether only the owner's own repos are read. */
  status?(): Promise<LoadStatus>;
  /** Loads a PR url in the pane, or in the default browser with `external`. */
  open(url: string, options?: OpenOptions): void;
  /** The pane beside the board, when the shell has one. */
  pane?: PaneHost;
  /** The saved actions and comments. @req FR:reactor/actions/$pr-action */
  actions?(): Promise<SavedActions>;
  /** Saves the action of one PR (`owner/repo#n`), or clears it with null. */
  setAction?(key: string, action: Pick<PrAction, 'kind'> | null): Promise<void>;
  /** Saves the comment of one PR, or clears it with null. */
  setComment?(key: string, text: string | null): Promise<void>;
  /** Without an argument, reads the saved page state; with one, saves it. */
  state?(next?: PageState): Promise<PageState>;
  /** Repos (`owner/repo`) where Autopilot is not offered. @req FR:reactor/board-page/act.select.focus */
  focusRepos?(): string[];
  /** Repos (`owner/repo`) that offer the release actions. @req FR:reactor/board-page/act.select.release */
  releaseRepos?(): string[];
  /** The banners above the list; none when there are none. @req FR:reactor/queue-feed/$banner */
  banners?(): Promise<Banner[]>;
  /** The platform of the shell, so the page writes the right keys. @req FR:reactor/app/native.keys */
  platform?: Platform;
  /** Calls `fn` for a menu command of the shell. Returns the unsubscribe. @req FR:reactor/board-page/keys.settings */
  onCommand?(fn: (c: ShellCommand) => void): () => void;
  /** Asks the owner in a native sheet; the page uses its own dialog without one. @req FR:reactor/app/host.bridge.confirm */
  confirm?(o: { message: string; detail?: string; confirm: string; cancel: string }): Promise<boolean>;
  /** Sets the system theme of the window: system, light, or dark. */
  setTheme?(mode: 'system' | 'light' | 'dark'): void;
  /** Whether the window is full screen, so the traffic lights are gone. @req FR:reactor/app/native.titlebar.lights */
  fullscreen?(): Promise<boolean>;
  /** Calls `fn` when the window enters or leaves full screen. Returns the unsubscribe. */
  onFullscreen?(fn: (on: boolean) => void): () => void;
  /** Opens the shell's menu under the header button, on a platform whose menu bar hides. @req FR:reactor/app/native.menu.windows.button */
  menu?(): void;
  /** The app version, when the shell has one. @req FR:reactor/app/host.bridge.version */
  version?: string;
  /** Opens the About panel, when the shell has one. */
  about?(): void;
  /** Without an argument, reads the repo rules; with one, saves those `queue.*` keys and answers the new rules. @req FR:reactor/board-page/settings.input */
  policy?(next?: Record<string, string>): Promise<PolicyView>;
  /** Without an argument, reads where the sign-in comes from; with a source, reads from it and answers the new view. @req FR:reactor/board-page/settings.account */
  account?(pick?: AccountView['picked']): Promise<AccountView>;
  /** Up to 20 `owner/repo` names on GitHub that match the text. */
  searchRepos?(q: string): Promise<string[]>;
}
