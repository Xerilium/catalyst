import { homedir } from 'node:os';

/**
 * Plain words for the output of a command that failed: the first line that says what went wrong, with no stack frames and no runtime footer.
 */

/** A line that says nothing on its own: a stack frame, the Node.js footer, a brace, a caret, a source line, or a blank. */
const NOISE = [
  /^\s*$/,
  /^\s*at\s/,
  /^\s*Node\.js v\d/,
  /^\s*[{}[\]()^~,;]+\s*$/,
  /^\s*[\w$]+:\s.*,?$/, // an error object field, such as `code: 1,`
  /^\s*(file:\/\/)?[/\\A-Za-z].*:\d+(:\d+)?\s*$/, // a source location, such as `/x/cli.js:812`
  /^\s*throw\b/,
  /^\s*node:internal\//,
  /^\s*\(Use `node --trace/,
];
/** A line that names an error, such as `SyntaxError: Unexpected end of JSON input` or `error: no such PR`. */
const ERROR = /^\s*((?:[A-Z]\w*)?Error(?:\s*\[[^\]]+\])?|error|fatal|failed)\b\s*:?\s*\S/i;

/**
 * The first line of the output that says what went wrong, as one sentence, or undefined when none does.
 * @req FR:reactor/sweep-driver/status.history.plain
 */
export function errorLine(output: string | undefined, max = 200): string | undefined {
  const lines = (output ?? '').split(/\r?\n/);
  const named = lines.find((l) => ERROR.test(l) && !/^\s*at\s/.test(l));
  const line = named ?? [...lines].reverse().find((l) => !NOISE.some((re) => re.test(l)));
  const text = line?.replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  const cut = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  return /[.!?…]$/.test(cut) ? cut : `${cut}.`;
}

/** True when the output ends as Node.js ends a process on an uncaught exception. */
export const crashed = (output: string | undefined): boolean => /^\s*Node\.js v\d+/m.test(output ?? '');

/** The most output a notice keeps: the last 8 KB. @req FR:reactor/sweep-driver/status.details.keep */
export const DETAIL_MAX = 8 * 1024;
const TOKENS = /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{10,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/g;
const SECRETS = /\b(token|authorization|password|passwd|secret|api[_-]?key)(["']?\s*[:=]\s*["']?|\s+)(bearer\s+|basic\s+)?[^\s"',;]+/gi;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The output a notice keeps: its last 8 KB, with each token and secret value hidden and the home folder of the user as `~`.
 * @req FR:reactor/sweep-driver/status.details.keep
 */
export function redact(output: string | undefined, home: string = homedir()): string | undefined {
  if (!output) return undefined;
  let s = output.length > DETAIL_MAX ? output.slice(-DETAIL_MAX) : output;
  if (home && home.length > 1) s = s.replace(new RegExp(escape(home.replace(/[\\/]+$/, '')), 'g'), '~');
  // Any other home folder, such as one in a cloud image.
  s = s.replace(/(^|[\s"'(=:])(\/Users\/|\/home\/|[A-Z]:\\Users\\)[^/\\\s"')]+/g, '$1~');
  return s.replace(TOKENS, '[redacted]').replace(SECRETS, (_m, k: string, sep: string, scheme = '') => `${k}${sep}${scheme}[redacted]`);
}

/** The causes a package or `catalyst` command shows in its output, in plain words, first match wins. @req FR:reactor/sweep-driver/cause */
const CAUSES: [RegExp, string][] = [
  [/ERR_PNPM_ADDING_TO_ROOT|adding to the root|workspace root/i, 'The repo is a workspace, and Reactor must add Catalyst to its root.'],
  [/\bENOSPC\b|no space left on device/i, 'The disk is full.'],
  [/\bENOTEMPTY\b|directory not empty/i, 'A folder blocked the install.'],
  [/\bEACCES\b|\bEPERM\b|permission denied/i, 'Reactor cannot write to a folder in the repo. Check its permissions.'],
  [/\bE401\b|\bE403\b|\bENEEDAUTH\b|\b401 Unauthorized\b|\b403 Forbidden\b|ERR_PNPM_FETCH_40[13]/i, 'The package registry denied access.'],
  [/\bE404\b|\bETARGET\b|No matching version|NO_MATCHING_VERSION|\bnotarget\b|Couldn't find any versions|ERR_PNPM_FETCH_404|404 Not Found/i, 'A package version was not found in the registry.'],
  [/\bERESOLVE\b|ERR_PNPM_PEER_DEP|conflicting peer dependency|unable to resolve dependency tree/i, 'The repo has conflicting dependencies.'],
  [/\bENOTFOUND\b|\bETIMEDOUT\b|\bECONNRESET\b|\bECONNREFUSED\b|\bEAI_AGAIN\b|ERR_SOCKET_TIMEOUT|network request.*failed/i, 'Reactor could not reach the package registry. Check your network.'],
];

/** The failed edit of a PR by `catalyst pr`. @req FR:reactor/sweep-driver/status.permanent */
export const PERMANENT_EDIT = /GitHubPREditNotFound/;
export const EDIT_CAUSE = 'Catalyst could not edit the PR: GitHub did not find a label, person, or milestone it set. Check the labels of the repo.';
/** A bot login, which GitHub assigns to no PR. */
export const BOT_AUTHOR = /^app\/|\[bot\]$|^(?:dependabot|renovate|github-actions)$/i;
/** The cause and the fix when the author is a bot: Catalyst assigns the author of a PR that needs attention. */
export const botEditCause = (author: string) => `GitHub cannot assign ${author.replace(/^app\//, '')}, the bot that wrote this PR. This is a fault of Catalyst: its status update must skip bot authors.`;

/** The scoped package a registry URL or an npm line names, with its version when the URL has one; never a token. */
export function packageOf(out: string): string | undefined {
  const url = /https?:\/\/[\w.-]+\/(?:download\/)?(@[\w.-]+)(?:\/|%2[fF])([\w.-]+)(?:\/(\d[\w.+-]*))?/.exec(out);
  if (url) return `${url[1]}/${url[2]}${url[3] ? ` ${url[3]}` : ''}`;
  const npm = /'?(@[\w.-]+\/[\w.-]+)@(\d[\w.+-]*)'? is not in this registry/.exec(out);
  return npm ? `${npm[1]} ${npm[2]}` : undefined;
}

/**
 * The cause of a failed package or `catalyst` command, in plain words, only when its output clearly shows it; undefined otherwise, so the caller says a generic sentence.
 * @req FR:reactor/sweep-driver/cause
 */
export function causeOf(output: string | undefined, repo?: string): string | undefined {
  const out = output ?? '';
  // A module that does not load, or a run from the npx cache, means the repo has no working Catalyst of its own.
  if (/Cannot find module|ERR_MODULE_NOT_FOUND|[\\/]_npx[\\/]|could not determine executable to run|npx canceled due to missing packages/i.test(out)) return `Catalyst is not installed in ${repo ?? 'the repo'}.`;
  // The registry that denied access is named, so the cause is a fact. @req FR:reactor/sweep-driver/decision.credential
  const denied = /ERR_PNPM_FETCH_40[13]|\bE40[13]\b|\b40[13] (?:Unauthorized|Forbidden)\b/i.test(out) ? /https?:\/\/([\w.-]+)\//.exec(out)?.[1] : undefined;
  // A 404 of GitHub Packages is a version it does not have, or a package it will not give: the output shows neither. @req FR:reactor/sweep-driver/cause
  const host = /https?:\/\/([\w.-]+)\//.exec(out)?.[1];
  const ghDenied = !denied && host === 'npm.pkg.github.com' && /ERR_PNPM_FETCH_404|\bE404\b|404 Not Found|Not Found - 404/i.test(out) ? host : undefined;
  const pkg = packageOf(out);
  for (const [re, words] of CAUSES) {
    if (!re.test(out)) continue;
    if (denied && words.startsWith('The package registry denied')) return `The package registry ${denied} denied access${pkg ? ` to ${pkg}` : ''}.`;
    if (ghDenied && /^(A package version was not found|The package registry denied)/.test(words)) return `The package ${pkg ?? 'it needs'} is missing from ${ghDenied}, or access to it is denied.`;
    if (pkg && words.startsWith('A package version was not found')) return `The package ${pkg} was not found in the registry.`;
    return denied && words.startsWith('The package registry denied') ? `The package registry ${denied} denied access.` : words;
  }
  // GitHub did not find something the command sets on the PR; no retry mends it. @req FR:reactor/sweep-driver/status.permanent
  if (PERMANENT_EDIT.test(out)) return EDIT_CAUSE;
  // The reason that `catalyst` itself prints, with its code, is a fact. @req FR:reactor/sweep-driver/cause
  const stopped = /↳ ([^(\r\n]+?) \(([A-Za-z]\w+)\)/.exec(out);
  if (stopped) return `Catalyst stopped: ${stopped[1]} (${stopped[2]}).`;
  // A tool the shell or the launcher cannot find.
  const tool = /(?:^|\s)([\w.@/-]+): (?:command )?not found\b/m.exec(out)?.[1] ?? /'([\w.-]+)' is not recognized as an internal or external command/.exec(out)?.[1] ?? /spawn ([\w.-]+) ENOENT/.exec(out)?.[1];
  if (tool) return `${tool.split('/').pop()} is not installed.`;
  return undefined;
}

/** The first error line of the output, redacted and short, for the details. @req FR:reactor/sweep-driver/cause */
export const detailLine = (output: string | undefined): string | undefined => {
  const out = redact(output) ?? '';
  const line = out.split(/\r?\n/).find((l) => /npm (error|ERR!)|\bERR_PNPM_|\berror\b|\bERR!/i.test(l)) ?? errorLine(out);
  const text = line?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 300) : undefined;
};

/**
 * The cause of a failed clone or push, only when the output of git shows it.
 * @req FR:reactor/sweep-driver/cause
 */
export function gitCause(out: string): string | undefined {
  if (/Could not resolve host|ENOTFOUND|ETIMEDOUT|Connection timed out|Connection reset/i.test(out)) return 'Reactor could not reach GitHub.';
  if (/already exists and is not an empty/i.test(out)) return 'A folder with that name already exists.';
  if (/Repository not found|HTTP 404|Could not resolve to a Repository/i.test(out)) return 'GitHub did not find the repo.';
  if (/Permission to .* denied|permission denied|HTTP 403|returned error: 403/i.test(out)) return 'GitHub denied your account access to the repo.';
  return causeOf(out);
}
