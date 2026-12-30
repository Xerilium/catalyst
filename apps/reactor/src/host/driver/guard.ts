/**
 * The agent guard: a Claude Code `PreToolUse` hook that refuses a denied step in a Bash command, or in the script an `npm`, `pnpm`, or `yarn` command runs.
 * The tool lists are a hint to the agent; this hook is the check. Branch protection stays the backstop.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { checkPublish } from './publish';

/**
 * Why a command is refused, or undefined. `script` answers the body of a package script by name.
 * Self-contained, because the hook file carries its source.
 * @req FR:reactor/sweep-driver/switch.never.hook
 * @req FR:reactor/sweep-driver/switch.never.tools
 * @req FR:reactor/sweep-driver/merge
 * @req FR:reactor/sweep-driver/switch.never
 */
export function checkCommand(input: string, script: (name: string) => string | undefined, depth = 0, branches: string[] = ['main', 'master'], syntax?: string, untrusted = false): string | undefined {
  // The body of a quoted heredoc is data for a program that is no shell. @req FR:reactor/sweep-driver/switch.never.hook.heredoc
  // `command` is what every rule reads; `shell` is what the shell syntax rules read.
  const split = (text: string): [string, string] => {
    const lines = text.split('\n');
    const command: string[] = [];
    const shell: string[] = [];
    const outside: string[] = [];
    const quotes: string[] = [''];
    const kindOf = (before: string, after: string): number => {
      const sub = before.lastIndexOf('$(');
      // A substitution is data only as the value of a message flag; anywhere else its output may run.
      if (sub >= 0 && !/(?:\s-[mbF]|--(?:message|body|title|notes)|\s-f\s+\w+=)[\s=]*"?$/.test(before.slice(0, sub))) return 0;
      if (before.indexOf(String.fromCharCode(96)) >= 0) return 0;
      const programs = [before.split(/[;&|(]/).pop() || ''].concat(after.split(/(?:\|\|?)/).slice(1));
      let kind = 2;
      for (const p of programs) {
        const name = (p.trim().replace(/^(?:(?:env|nohup|time|command)\s+|\w+=\S*\s+)*/, '').split(/\s+/)[0] || '').replace(/^.*\//, '');
        const k = /^(?:cat|tee|gh|git|jq)$/.test(name) ? 2 : /^(?:node|nodejs|ruby|perl|python[\d.]*)$/.test(name) ? 1 : 0;
        if (k < kind) kind = k;
      }
      return kind;
    };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      command.push(l); shell.push(l); outside.push(l);
      const docs: { end: string; tabs: boolean; kind: number }[] = [];
      for (let j = 0; j < l.length; j++) {
        const c = l[j]!;
        const q = quotes[quotes.length - 1];
        if (q === "'") { if (c === "'") quotes.pop(); continue; }
        if (c === '\\') { j++; continue; }
        if (c === '$' && l[j + 1] === '(') { quotes.push('('); j++; continue; }
        if (q === '"') { if (c === '"') quotes.pop(); continue; }
        if (c === '"' || c === "'" || c === '(') { quotes.push(c); continue; }
        if (c === ')') { if (quotes.length > 1) quotes.pop(); continue; }
        if (c === '#' && (j === 0 || /\s/.test(l[j - 1]!))) break;
        if (c !== '<' || l[j + 1] !== '<') continue;
        if (l[j + 2] === '<') { j += 2; continue; }
        const m = /^<<(-?)\s*(?:'([^']+)'|"([^"]+)"|\\(\w+)|(\w+))/.exec(l.slice(j));
        if (!m) continue;
        const quoted = m[5] === undefined;
        docs.push({ end: (m[2] || m[3] || m[4] || m[5])!, tabs: m[1] === '-', kind: quoted ? kindOf(l.slice(0, j), l.slice(j + m[0].length)) : 0 });
        j += m[0].length - 1;
      }
      for (const d of docs) {
        let k = i + 1;
        while (k < lines.length && (d.tabs ? lines[k]!.replace(/^\t+/, '') : lines[k]) !== d.end) k++;
        // With no end line the text is not a heredoc that can be told apart, so all of it is checked.
        if (k >= lines.length) return [text, text];
        const body = lines.slice(i + 1, k);
        if (d.kind < 2) command.push(...body);
        if (d.kind < 1) shell.push(...body);
        command.push(lines[k]!); shell.push(lines[k]!);
        i = k;
      }
    }
    // A command that starts a shell may run what a heredoc wrote, so nothing is set aside then.
    if (/(?:^|[;&|(]\s*)(?:(?:ba|z|da|k)?sh|pwsh|source|eval|xargs|chmod|\.)(?=\s|$)|(?:^|[;&|(]\s*)\.\//m.test(outside.join('\n'))) return [text, text];
    return [command.join('\n'), shell.join('\n')];
  };
  const [command, shell] = syntax === undefined ? split(input) : [input, syntax];
  // The default branch is the one the repo names; main and master are the guess only when it is unknown. @req FR:reactor/sweep-driver/switch.never.hook.hardening
  // `git` may carry options before the verb, such as `-C dir` or `-c key=value`, so each push rule starts from this prefix.
  const gp = 'git(?:\\s+(?:-[Cc]\\s*\\S+|--[\\w-]+(?:=\\S+)?))*\\s+push\\b';
  const protectedRe = new RegExp(gp + '[^;&|\\n]*[\\s:](?:refs/heads/)?(' + branches.map((b) => b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?=[\\s;&|)`]|$)');
  const rules: [RegExp, string][] = [
    [/\bgh\s+alias\b/, 'A run MUST NOT set a gh alias.'],
    [/\bgh\s+auth\s+(?:token\b|status\b[^;&|\n]*\s(?:-t|--show-token)\b)/, 'A run MUST NOT read a secret, such as the GitHub token.'],
    [/\bgh(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+pr(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+merge\b/, 'A run MUST NOT merge a PR. Reactor merges only with `npx catalyst pr`.'],
    [/(^|[\s;&|(])sudo\b/, 'A run MUST NOT run a command as root.'],
    [/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b/, 'A run MUST NOT run a script it downloads.'],
    [/\bgh(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+pr(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+ready\b/, 'A run MUST NOT mark a PR ready. Reactor does that when the owner asks.'],
    // A PR or issue edit may change the body and the title. A label flag is refused, because Reactor changes labels.
    [/\bgh\s+(?:pr|issue)\s+edit\b[^;&|\n]*\s--(?:add|remove)-label\b/, 'A run MUST NOT change labels. Reactor does that.'],
    // A new request drops an approval from the page of the PR, so only the owner asks. @req FR:reactor/sweep-driver/switch.never.review-request
    [/\bgh\s+pr\s+(?:edit|create)\b[^;&|\n]*\s--(?:add-)?reviewer\b|\bgh\s+api\b(?=[^;&|\n]*requested_reviewers)(?=[^;&|\n]*(?:\s-[fF]\b|\s--(?:field|raw-field|input)\b|(?:-X|--method)[\s=]*(?:POST|PUT)))/, "A run MUST NOT request a review. The owner does that in Reactor."],
    [/\bgh\s+label\s+(?!list\b)/, 'A run MUST NOT change labels. Only `gh label list` is allowed.'],
    [/api\.github\.com\/repos\/\S+\/(pulls\/\d+\/merge|merges)\b/i, 'A run MUST NOT merge through the GitHub API.'],
    [/\bcatalyst\s+run\s+merge-pull-request\b/, 'A run MUST NOT run the merge playbook. Reactor merges only with `npx catalyst pr`.'],
    // A push that deletes a branch closes the PR of that branch.
    [new RegExp(gp + '[^;&|\\n]*(\\s--delete\\b|\\s-d\\b|\\s:\\S)'), 'A run MUST NOT delete a branch with a push.'],
    // A lease push to the branch of the PR is how a rebase lands, so `--force-with-lease` is not here.
    [new RegExp(gp + '[^;&|\\n]*(\\s--force(?![-\\w])|\\s-f(?![-\\w])|\\s\\+\\S)'), 'A run MUST NOT force-push without a lease. Use --force-with-lease on the branch of the PR.'],
  ];
  // A push of every ref, a mirror, or a glob refspec reaches the default branch without naming it.
  rules.push([new RegExp(gp + '[^;&|\\n]*(\\s--(?:mirror|all|prune)\\b|\\s\\S*\\*)'), 'A run MUST push only the branch of its PR, by name.']);
  rules.push(
    [/\bgh\s+(?:pr|issue)\s+(?:edit|create)\b[^;&|\n]*\s(?:-l\b|--label\b)/, 'A run MUST NOT change labels. Reactor does that.'],
    [/\bgh\s+(?:codespace|workflow\s+(?:run|enable|disable)|run\s+(?:rerun|cancel|delete))\b|\/(?:dispatches|codespaces)\b/, 'A run MUST NOT start a workflow, a codespace, or a cloud session.'],
    [/(?:^|[;&|(`]|\$\()\s*(?:(?:env|npx|exec|nohup|time|command|sudo)\s+|[A-Za-z_]\w*=\S*\s+)*(?:@anthropic-ai\/)?claude(?:-code)?(?=\s|$|[;&|)])/, 'A run MUST NOT start a Claude session. Only the owner does.'],
    [/\bclaude\b[^;&|\n]*\s--(?:cloud|remote|teleport)\b/, 'A run MUST NOT start a cloud session.'],
    [/\bgit\s+config\b[^;&|\n]*(?:alias\.|core\.|credential|\binclude|\burl\.|\s--(?:global|system|add|unset)\b)|\bgit\s+(?:-[Cc]\s*\S+\s+)*-c\s*(?:alias|core|credential)\./, 'A run MUST NOT change the git config, an alias, or a hook.'],
    [/\bgit\s+remote\s+(?:add|set-url|rename)\b/, 'A run MUST NOT change a git remote.'],
    // Any call to a GitHub API host is refused; a header for the app under test, on localhost or another host, is a live test and stays open. A secret in a header is refused by the secret rules below. @req FR:reactor/sweep-driver/switch.never.curl
    [/\b(?:curl|wget)\b[^\n]*(?:\bapi\.github\.com|\buploads\.github\.com|\bgithub\.com\/api\b)/i, 'A run MUST NOT call the GitHub API by hand. Use gh.'],
    [/\$\{?[A-Za-z_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|APIKEY|PAT)\b/, 'A run MUST NOT read a secret.'],
    [/(?:^|[;&|(]\s*)(?:printenv|env|set|export\s+-p|declare\s+-x|compgen\s+-e)\s*(?:$|[;&|)])|\bprintenv\s+\S|\/proc\/[^\s]*\/environ/, 'A run MUST NOT read a secret, such as an environment variable.'],
    // A credential store is refused by its name, in the project too: `.npmrc` and `.env` can hold a token. `.env.example`, a doc about env, and a grep for the word env stay open.
    [/\.config\/gh\b|\.ssh\/|\.aws\/|\.npmrc\b|\.git-credentials|\.netrc\b|\.claude\.json|(?:^|[\s\/])\.env(?:\s|$)|\bsecurity\s+find-|\bgit\s+credential\b|credential\.helper/, 'A run MUST NOT read a secret or a credential file.'],
  );
  const syntaxRules: [RegExp, string][] = [
    [/\beval\b/, 'A run MUST NOT use eval.'],
    [/(?:^|[;&|(\n]\s*)alias\s+\S+=|(?:^|[;&|(\n]\s*)function\s+\w+|(?:^|[;&|(\n]\s*)\w+\s*\(\)\s*\{/, 'A run MUST NOT define a shell alias or function.'],
  ];
  // The same text with quotes and backslashes taken out, so `gh "pr" merge` and `g\'\'h pr merge` read as they run.
  const flatten = (t: string) => t.replace(/\\(?=\S)/g, '').replace(/["']/g, '');
  const flat = flatten(command);
  for (const text of [shell, flatten(shell)]) for (const [re, why] of syntaxRules) if (re.test(text)) return why;
  for (const text of flat === command ? [command] : [command, flat]) for (const [re, why] of rules) if (re.test(text)) return why;
  if (syntax === undefined) {
    // The command words only: a quoted string with a space or an operator is text, so a message that names a step stays open.
    const code = shell.replace(/\\\n/g, ' ').replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, (_m, d: string | undefined, s: string | undefined) => { const t = d ?? s ?? ''; return d !== undefined && /\$\(|`/.test(t) ? ` ${t} ` : /[\s|;&()<>]/.test(t) ? '""' : t; }).replace(/\\[|;&]/g, '').replace(/\\/g, '');
    // A shell that takes its script from a pipe runs text no rule can read. @req FR:reactor/sweep-driver/switch.never.owner-only
    if (/(?<!\|)\|&?(?!\|)\s*(?:(?:sudo|env|nohup|time|command|exec|xargs)(?:\s+-\S+)*\s+|[A-Za-z_]\w*=\S*\s+)*(?:\S*\/)?(?:ba|z|da|k)?sh(?=[ \t]*(?:$|[;&|)<>\n`])|[ \t]+-(?!c\b)[a-z]*(?=[\s;&|)]|$))/.test(code)) return 'A run MUST NOT pipe text into a shell.';
    const g = '\\bgh(?:\\s+-\\S+(?:\\s+[^-\\s]\\S*)?)*\\s+';
    if (new RegExp(g + '(?:secret|gist|release(?!\\s+(?:view|list|download)\\b))\\b').test(code)) return 'A run MUST NOT change secrets, releases, or gists. The owner does that.';
    if (new RegExp(g + 'repo(?:\\s+-\\S+(?:\\s+[^-\\s]\\S*)?)*\\s+(?:delete\\b|edit\\b[^;&|\\n]*\\s--visibility\\b)').test(code)) return 'A run MUST NOT delete a repo or change its visibility.';
    if (/\b(?:npm|pnpm|yarn|bun)(?:\s+(?:-\S+(?:\s+[^-\s;&|]\S*)?|npm|recursive))*\s+publish(?![\w:-])/.test(code)) return 'A run MUST NOT publish a package.';
    // A package manager loads files of the folder, such as a pnpmfile or a yarnPath. @req FR:reactor/sweep-driver/switch.untrusted.pm
    if (untrusted && /(?:^|[;&|(\n`{]|\$\(|\b(?:ba|z)?sh\s+-[a-z]*c\s+["']?|\b(?:then|do|else)\s)\s*(?:(?:env|exec|nohup|time|command|xargs|sudo|nice)(?:\s+-\S+)*\s+|[A-Za-z_]\w*=\S*\s+)*(?:\S*\/)?(?:npm|npx|pnpm|pnpx|yarn|bun|bunx|corepack)(?=\s|$|[;&|)"'`])/.test(code)) return 'A run MUST NOT use a package manager on a PR the owner did not write, because it runs the code of that PR.';
    // @req FR:reactor/sweep-driver/switch.untrusted.catalyst
    if (untrusted && /(?:^|[\s\/;&|(])catalyst(?:\.js)?\s+(?:-\S+\s+)*(?:run|pr-loop|pr(?!\s+report\b))\b/.test(code)) return 'A run on a PR the owner did not write MUST NOT run catalyst, because it reads the playbooks of that PR.';
  }
  if (flat !== command) { const w = checkCommand(flat, script, depth, branches, flatten(shell), untrusted); if (w) return w; }
  const pm = protectedRe.exec(command) ?? protectedRe.exec(flat);
  if (pm) return `A run MUST NOT push to ${pm[1]}.`;
  // A shell string runs a command too, so the command inside it gets the same check.
  if (depth < 3) for (const m of command.matchAll(/\b(?:ba|z|da|k)?sh\s+-[a-z]*c[a-z]*\s+(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/g)) { const inner = checkCommand(m[1] ?? m[2] ?? '', script, depth + 1, branches, undefined, untrusted); if (inner) return inner; }
  // gh api is allowed. This is a text check, not a guarantee: a call whose arguments name a merge, a ready mark, or a label is refused.
  const labelWrite = (args: string) => {
    // A label read is open; a graphql write of a label is named by its mutation. @req FR:reactor/sweep-driver/switch.never.labels
    if (!/labels/i.test(args) || /\bgraphql\b/.test(args)) return false;
    const method = /(?:-X|--method)[\s=]*([A-Za-z]+)/.exec(args)?.[1]?.toUpperCase();
    return method ? method !== 'GET' : /(?:^|\s)(?:-[fF]|--field|--raw-field|--input)/.test(args);
  };
  for (const m of flat.matchAll(/\bgh\s+api\b([^;&|]*)/g)) {
    // A query read from a file, a variable, or a pipe cannot be checked, so it is refused.
    if (/\bgraphql\b/.test(m[1]!) && /(?:-[fF]|--(?:raw-)?field)[\s=]*query=(?:@|\$)|--input\b|query=\$/.test(m[1]!)) return 'A run MUST write a graphql query in the command, so Reactor can check it.';
    if (/\/merge|mergePullRequest|enablePullRequestAutoMerge|markPullRequestReadyForReview|ready_for_review|LabelsToLabelable|LabelsFromLabelable|labelIds|createLabel\b|updateLabel\b|deleteLabel\b/i.test(m[1]!) || labelWrite(m[1]!)) return 'A run MUST NOT merge, mark ready, or change labels with gh api. Reactor does that.';
    // Reads and the review work stay open: threads, comments, reactions, and resolveReviewThread. Refs, repo and branch deletion, secrets, settings, and permissions do not.
    if (/(?:-X|--method)[\s=]*(?:POST|PUT|PATCH|DELETE)[^\n]*\/git\/refs|\/git\/refs[^\n]*(?:-X|--method)[\s=]*(?:POST|PUT|PATCH|DELETE)|deleteRef|updateRef|createRef|deleteBranchProtectionRule|deleteRepository|archiveRepository|transferRepository/i.test(m[1]!)) return 'A run MUST NOT update or delete a ref, a branch, or a repo with gh api.';
    if (/\/(?:actions|dependabot|codespaces)\/secrets|\/collaborators|\/hooks\b|\/keys\b|\/rulesets|\/branches\/[^\s\/]+\/protection|\/(?:actions\/)?permissions\b|\/environments\b/i.test(m[1]!) || /(?:-X|--method)[\s=]*DELETE[^\n]*\brepos\/[^\s\/]+\/[^\s\/]+(?:\s|$)/i.test(m[1]!)) return 'A run MUST NOT change secrets, settings, permissions, or delete a repo with gh api.';
  }
  if (depth >= 3) return undefined;
  // A script runs what its package says, so check that too.
  // Every word after the package manager that names a script counts, so flags such as `--filter x` hide none.
  const names = new Set<string>();
  for (const m of command.matchAll(/\b(?:npm|pnpm|yarn)\s+([^;&|\n]*)/g)) {
    for (const t of m[1]!.split(/\s+/)) { const w = t.replace(/^['"]|['"]$/g, ''); if (w && !w.startsWith('-')) names.add(w === 't' ? 'test' : w); }
  }
  for (const n of names) {
    const body = script(n);
    if (!body) continue;
    const why = checkCommand(body, script, depth + 1);
    if (why) return `${why} (in the package script "${n}")`;
  }
  return undefined;
}

/** Files change through the edit tools, which are reviewable. @req FR:reactor/sweep-driver/run.prompt.edit */
export const EDIT_WITH_TOOLS = 'Edit files with the edit tools, not with scripts.';

/** How a run or a chat talks when it reports. Tori is suggested only where her chat can be opened, and never to Tori. @req FR:reactor/sweep-driver/run.prompt.tone */
export const toneNote = (tori: boolean): string => `Stay positive and blame no one, Reactor included. When you are stuck, say what is needed${tori ? ', and suggest that the owner ask Tori for an assist' : ''}.`;

/** A refusal gives the reason and what to do next. @req FR:reactor/sweep-driver/switch.never.hook.alternative */

/** A problem on the PR belongs to the agent, whatever Reactor does around it. @req FR:reactor/sweep-driver/run.prompt.own-fix */
export const OWN_THE_FIX = 'A failed check, a conflict, or a review finding on this PR is yours to fix: find the cause and fix it, and do not ask first. If you cannot fix it, say what stops you. Reactor handles only labels, CI reruns, and the merge: never mention that in a reply, and never give it as a reason to hold back.';

/** What a run is told before it starts, so it does not try the steps Reactor does itself. @req FR:reactor/sweep-driver/run.refused.soft */
export const GUARD_NOTE = 'Reactor sets the labels of a PR, the WIP label included, and starts workflows itself. Do not add or remove a label, do not request or re-request a review, and do not run or rerun a workflow. Do not run `catalyst pr`: Reactor merges after it removes the WIP label. Reactor added the WIP label on this PR for this run, so it counts as added by this run, even where your instructions filter a WIP label this run did not add: work the PR, and never skip it, report it, or wait on it. Reactor removes the label when you end. These are not blocked work: go on without them and do not ask for them. Reactor reruns a failed CI job itself, so never ask for a rerun. Start each comment, review, and reply you publish on GitHub with "🤖 [AI]". Never mention the owner in one. ' + OWN_THE_FIX + ' ' + EDIT_WITH_TOOLS;

/**
 * The hook file: Node reads the tool call on stdin and exits 2 with the reason for a denied step, which Claude Code turns into a refusal.
 * @req FR:reactor/sweep-driver/switch.never.hook
 */
/**
 * Why a file change is refused, or undefined: a path outside the folder of the run.
 * @req FR:reactor/sweep-driver/switch.worktree
 */
// @req FR:reactor/sweep-driver/switch.memory
export function checkPath(file: string, cwd: string, home: string = (typeof process !== 'undefined' && (process.env.HOME || process.env.USERPROFILE)) || ''): string | undefined {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const abs = (p: string) => { const q = norm(p); const parts: string[] = []; for (const s of (/^([a-zA-Z]:)?\//.test(q) ? q : norm(cwd) + '/' + q).split('/')) { if (s === '..') parts.pop(); else if (s && s !== '.') parts.push(s); } return (/^\//.test(q) || !/^[a-zA-Z]:/.test(q) ? '/' : '') + parts.join('/'); };
  const f = abs(file);
  const root = abs(cwd);
  // The memory folder Claude Code keeps for this folder is the session's own state, never a step to refuse.
  const own = home ? abs(norm(home) + '/.claude/projects/' + root.replace(/[^A-Za-z0-9]/g, '-')) : '';
  if (own && (f === own || f.startsWith(own + '/'))) return undefined;
  // The scratchpad of a session, which its own instructions name for temp files. @req FR:reactor/sweep-driver/switch.scratchpad
  if (/^(?:\/private)?\/tmp\/claude-\d+\/(?:[^/]+\/){1,3}scratchpad(?:\/|$)/.test(f)) return undefined;
  return f === root || f.startsWith(root + '/') ? undefined : 'A run MUST NOT change a file outside its working folder.';
}

/**
 * The path with its links resolved: the deepest folder that exists goes through `realpath`, and the rest follows it.
 * `fs` is passed in, because the hook file carries the source of this function.
 * @req FR:reactor/sweep-driver/switch.never.hook.hardening
 */
export function resolveReal(p: string, fs: { realpathSync(p: string): string; existsSync(p: string): boolean }): string {
  let head = p.replace(/\\/g, '/');
  const tail: string[] = [];
  for (let i = 0; i < 64 && head && !fs.existsSync(head); i++) { const k = head.lastIndexOf('/'); if (k <= 0) break; tail.unshift(head.slice(k + 1)); head = head.slice(0, k); }
  let real = head;
  try { real = fs.realpathSync(head).replace(/\\/g, '/'); } catch { /* keep the path */ }
  return tail.length ? real.replace(/\/+$/, '') + '/' + tail.join('/') : real;
}

export function hookSource(): string {
  return `// Written by Reactor at each start (guard ${guardStamp()}). Do not edit: the next start writes it again.
'use strict';
const fs = require('fs');
const path = require('path');
const checkCommand = ${checkCommand.toString()};
const checkPublish = ${checkPublish.toString()};
const checkPath = ${checkPath.toString()};
const resolveReal = ${resolveReal.toString()};
// Each refusal is one line of the app log, so a refusal that looks wrong can be traced. A write failure never changes the answer.
function logRefusal(tool, command, rule, cwd) {
  try {
    const file = process.env.REACTOR_LOG_FILE || path.join(process.env.REACTOR_DIR || path.join(require('os').homedir(), '.xe', 'reactor'), 'logs', 'reactor.log');
    const clip = String(command || '').replace(/(gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|sk-[A-Za-z0-9_-]{16,}|Bearer\\s+\\S+)/g, '[hidden]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+/g, '[email]').replace(/((?:\\/Users\\/|\\/home\\/))[^\\/\\s"']+/g, '$1~').slice(0, 300);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), event: 'guard.refused', where: 'run', tool, command: clip, rule, cwd }) + '\\n');
  } catch { /* no log, no change */ }
}
let raw = '';
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', () => {
  let input;
  // Input that cannot be read blocks the step. @req FR:reactor/sweep-driver/switch.never.hook.closed
  try { input = JSON.parse(raw); } catch { input = null; }
  if (!input || typeof input !== 'object') { process.stderr.write('Reactor blocked this step: Reactor could not read it.\\n'); process.exit(2); }
  const cwd = input && typeof input.cwd === 'string' ? input.cwd : process.cwd();
  if (input && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name) && input.tool_input && typeof (input.tool_input.file_path || input.tool_input.notebook_path) === 'string') {
    const raw = input.tool_input.file_path || input.tool_input.notebook_path;
    const abs = path.isAbsolute(raw) ? raw : path.join(cwd, raw);
    const bad = checkPath(resolveReal(abs, fs), resolveReal(cwd, fs));
    if (bad) { logRefusal(input.tool_name, raw, bad, cwd); process.stderr.write('Reactor blocked this step: ' + bad + ' Go another way, or leave this step out and say so. Do not retry it.\\n'); process.exit(2); }
    process.exit(0);
  }
  if (!input || input.tool_name !== 'Bash' || !input.tool_input || typeof input.tool_input.command !== 'string') process.exit(0);
  let scripts = {};
  try { scripts = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')).scripts || {}; } catch { /* no package */ }
  const branch = process.env.REACTOR_DEFAULT_BRANCH;
  const why = checkCommand(input.tool_input.command, (n) => (typeof scripts[n] === 'string' ? scripts[n] : undefined), 0, /^[\\w./-]+$/.test(branch || '') ? [branch] : undefined, undefined, process.env.REACTOR_UNTRUSTED_PR === '1')
    || checkPublish(input.tool_input.command, { owner: process.env.REACTOR_OWNER, ownPr: process.env.REACTOR_OWN_PR === '1', script: (n) => (typeof scripts[n] === 'string' ? scripts[n] : undefined), read: (f) => { try { return fs.readFileSync(path.resolve(cwd, f), 'utf8'); } catch { return undefined; } } });
  if (why) { logRefusal('Bash', input.tool_input.command, why, cwd); process.stderr.write('Reactor blocked this step: ' + why + ' Go another way, or leave this step out and say so. Do not retry it.\\n'); process.exit(2); }
  process.exit(0);
});
`;
}

/** Writes the hook file and answers the `--settings` value that runs it before each Bash call. @req FR:reactor/sweep-driver/switch.never.hook */
export function installHook(file: string, write: (f: string, text: string) => void = (f, t) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t, { mode: 0o644 }); }, onUpdate?: (was: string | undefined, now: string) => void): string {
  const text = hookSource();
  // A session runs the file by path before each Bash call, so a rewrite reaches every live session; the stamp tells which rules it holds. @req FR:reactor/sweep-driver/resolve.guard
  let was: string | undefined;
  try { was = /guard ([0-9a-f]{8})/.exec(readFileSync(file, 'utf8'))?.[1]; } catch { /* no file yet */ }
  write(file, text);
  const now = guardStamp();
  if (was !== now) onUpdate?.(was, now);
  return hookSettings(file);
}

/** A short stamp of the rules in the hook file. */
export const guardStamp = (): string => createHash('sha1').update(checkCommand.toString() + checkPublish.toString() + checkPath.toString() + resolveReal.toString()).digest('hex').slice(0, 8);

/**
 * The `--settings` JSON that runs the hook file with Node before each Bash call. Claude Code blocks only on exit 2, so any other failure turns into it.
 * @req FR:reactor/sweep-driver/switch.never.hook.closed
 * @req FR:reactor/sweep-driver/switch.never.hook.enabled
 */
export const hookSettings = (file: string): string => JSON.stringify({ outputStyle: 'default', disableAllHooks: false, hooks: { PreToolUse: [{ matcher: 'Bash|Edit|Write|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: `node ${JSON.stringify(file)} || exit 2` }] }] } });
