/**
 * The sign-in of Claude Code: the host starts `claude auth login`, which opens the browser itself, then checks again and resumes.
 * It never answers the trust dialog and never edits the Claude settings file.
 * @req FR:reactor/sweep-driver/signin.start
 */
import type { Preflight } from './preflight';

export interface SignIn {
  /** Starts the sign-in; false when one already runs. */
  start(): { started: boolean };
  running(): boolean;
}

export function createSignIn({ run, check, resume, log = () => undefined }: {
  run: (cmd: string, args: string[]) => Promise<{ code: number; out: string }>;
  check: () => Promise<Pick<Preflight, 'ok'>>;
  /** Lifts the sign-in hold. */
  resume: () => void;
  log?: (event: string, fields?: Record<string, unknown>) => void;
}): SignIn {
  let on = false;
  return {
    running: () => on,
    start() {
      if (on) return { started: false };
      on = true;
      log('driver.signin.start');
      void run('claude', ['auth', 'login'])
        .catch((): { code: number; out: string } => ({ code: 1, out: '' }))
        .then(async (r) => {
          const p = await check().catch(() => ({ ok: false }));
          log('driver.signin.end', { code: r.code, signedIn: p.ok });
          if (p.ok) resume();
        })
        .finally(() => { on = false; });
      return { started: true };
    },
  };
}
