/**
 * Opens the Claude session of a run in the Claude Desktop app, in the working folder of the run.
 * @req FR:reactor/sweep-driver/talk.desktop
 */
import { basename, dirname } from 'node:path';
import type { Run } from './types';

export interface DesktopDeps {
  /** The fixed folder of the worktrees. */
  root: () => string;
  exists: (dir: string) => boolean;
  /** Makes the worktree of a PR again at the folder name it had. */
  restore: (key: string, folder: string) => Promise<void>;
  /** Starts `claude --desktop --resume <session>` in the folder; it hands the session to the app and ends. */
  launch: (cwd: string, sessionId: string) => Promise<void>;
}

export type DesktopResult = { ok: true; restored: boolean } | { ok: false; status: 404 | 409 | 500; message: string };

export function createDesktop(d: DesktopDeps): { open(run: Run | undefined): Promise<DesktopResult> } {
  return {
    // @req FR:reactor/sweep-driver/talk.desktop.restore
    // @req FR:reactor/sweep-driver/talk.desktop.refuse
    async open(run) {
      if (!run) return { ok: false, status: 404, message: 'This run is gone.' };
      if (run.backend === 'cloud') return { ok: false, status: 409, message: 'A cloud session opens on the web, not in Claude Desktop.' };
      if (!run.sessionId || !/^[\w-]{8,}$/.test(run.sessionId)) return { ok: false, status: 409, message: 'This run has no saved session to open yet.' };
      if (!run.cwd) return { ok: false, status: 409, message: 'This run did not record its working folder.' };
      let restored = false;
      if (!d.exists(run.cwd)) {
        // Only a folder under the worktrees root is made again; any other folder is the owner's.
        if (dirname(run.cwd) !== d.root()) return { ok: false, status: 409, message: 'The working folder of this run is gone.' };
        try { await d.restore(run.key, basename(run.cwd)); } catch (e) { return { ok: false, status: 500, message: `The working folder of this run is gone, and Reactor could not make it again${e instanceof Error && e.message ? `: ${e.message}` : ''}.` }; }
        if (!d.exists(run.cwd)) return { ok: false, status: 409, message: 'The working folder of this run is gone.' };
        restored = true;
      }
      try { await d.launch(run.cwd, run.sessionId); } catch (e) { return { ok: false, status: 500, message: `Claude Desktop did not open${e instanceof Error && e.message ? `: ${e.message}` : ''}.` }; }
      return { ok: true, restored };
    },
  };
}
