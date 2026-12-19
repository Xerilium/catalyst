/**
 * Error details made safe to send in a bug report: no personal paths, names, emails, or tokens.
 * @req FR:reactor/app/host.report.anonymize
 */
import { homedir, userInfo } from 'node:os';
import { redact } from './driver/errors';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** The names that identify the person: the sign-in names of the machine and of GitHub, and any the caller adds. */
export function personalNames(extra: string[] = [], env: NodeJS.ProcessEnv = process.env): string[] {
  let os: string | undefined;
  try { os = userInfo().username; } catch { os = undefined; }
  return [...new Set([os, env.USER, env.USERNAME, env.LOGNAME, ...extra].filter((n): n is string => !!n && n.trim().length >= 3).map((n) => n.trim()))];
}

/**
 * The text with each home folder as `~`, each token and secret value hidden, each email as `[email]`, and each personal name as `[user]`.
 * The text keeps its whole length: the report is the full detail, not the last 8 KB.
 */
export function anonymize(text: string, names: string[] = personalNames(), home: string = homedir()): string {
  // `redact` keeps the last 8 KB, so it runs on each line: a long detail keeps all its lines, and no token is cut in two.
  let s = text.split("\n").map((l) => redact(l, home) ?? "").join("\n");
  s = s.replace(EMAIL, '[email]');
  for (const n of names) s = s.replace(new RegExp(`(?<![\\w])${escape(n)}(?![\\w])`, 'gi'), '[user]');
  return s;
}
