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
export function checkCommand(input: string, script: (name: string) => string | undefined, depth = 0, branches: string[] = ['main', 'master'], syntax?: string, untrusted: boolean | 'chat' = false): string | undefined {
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
  const [read, shell] = syntax === undefined ? split(input) : [input, syntax];
  // `gh api -iXDELETE` is `-i -X DELETE`, so each rule reads the flag behind the `-i`. @req FR:reactor/sweep-driver/switch.never
  const command = read.replace(/\bgh\s+api\b[^;&|\n]*/g, (call) => call.replace(/(\s["']?)-i+(?=[XfFqHtp])/g, '$1-'));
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
    [new RegExp(gp + '[^;&|\\n]*(\\s--delete\\b|\\s-[a-zA-Z]*d[a-zA-Z]*(?![-\\w])|\\s:\\S)'), 'A run MUST NOT delete a branch with a push.'],
    // A lease push to the branch of the PR is how a rebase lands, so `--force-with-lease` is not here.
    [new RegExp(gp + '[^;&|\\n]*(\\s--force(?![-\\w])|\\s-[a-zA-Z]*f[a-zA-Z]*(?![-\\w])|\\s\\+\\S)'), 'A run MUST NOT force-push without a lease. Use --force-with-lease on the branch of the PR.'],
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
    // A tool pattern cannot name a flag, so the write forms of the read tools are refused here. @req FR:reactor/sweep-driver/switch.untrusted.tools
    if (untrusted) {
      const at = '(?:^|[;&|(\\n`{]|\\$\\()\\s*(?:[A-Za-z_]\\w*=\\S*\\s+)*';
      const only = 'A run on a PR the owner did not write MUST only read with git and find.';
      if (new RegExp(at + 'git(?:\\s+(?:-C\\s*\\S+|--no-pager|-P))*\\s+(?!-C|--no-pager|-P\\b|(?:status|log|diff|show|blame|grep|ls-files|ls-tree|cat-file|rev-parse|rev-list|merge-base|shortlog|describe)(?![\\w-]))[^\\s;&|]').test(code)) return only;
      if (/\bgit\b[^;&|\n]*\s--(?:outp|ext|textc|filt|open)/.test(code) || /\bgit\b[^;&|\n]*\sgrep\b[^;&|\n]*\s-[a-zA-Z]*O/.test(code) || /\bfind\b[^;&|\n]*\s-(?:delete|exec|execdir|ok|okdir|fls|fprint\w*)(?![\w-])/.test(code)) return only;
    }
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
  // Every command of the text is on the list, whatever the rules above let through. @req FR:reactor/sweep-driver/switch.untrusted.tools
  if (untrusted && syntax === undefined && depth === 0) { const why = checkReadOnly(input, untrusted === 'chat'); if (why) return why; }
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

/** One command of a shell text: its words, its redirect targets, its heredoc body, and the words the shell may expand into something else. */
export interface ShellCommand { words: string[]; to: string[]; stdin?: string; loose: number[] }

/**
 * Reads a shell text into its commands, its comments, and its heredoc bodies. A `$` in single quotes reads as `\u0001`, and `\u0002` stands for the output of a substitution.
 * A `-1` in `loose` marks a command that no list can vouch for: it expands a variable, loses a redirect target, or has a paren inside it, which zsh may run.
 * `unsure` marks a text this reader cannot follow as a shell does, so a caller must not set any of it aside.
 * Self-contained, because the hook file carries its source.
 * @req FR:reactor/sweep-driver/switch.never.hook.writes
 * @req FR:reactor/chat/guard.untrusted.tools
 */
export function lexShell(text: string): { commands: ShellCommand[]; comments: [number, number][]; docs: { from: number; to: number }[]; unsure: boolean } {
  const commands: ShellCommand[] = [];
  const comments: [number, number][] = [];
  const bodies: { from: number; to: number }[] = [];
  let unsure = false;
  /** Reads from `from`; inside `$( )` it stops after the closing paren. Returns where it stopped. */
  const read = (from: number, closer: boolean, arithmetic: boolean): number => {
    let cmd: ShellCommand = { words: [], to: [], loose: [] };
    let word: string | undefined;
    let bare = '';
    let loose = false;
    let next: 'word' | 'to' | 'skip' = 'word';
    let docs: { end: string; tabs: boolean; quoted: boolean; cmd: ShellCommand }[] = [];
    let depth = 0;
    let math = arithmetic ? 1 : 0;
    let i = from;
    const add = (v: string) => { word = (word ?? '') + v; };
    const expands = /\$[A-Za-z_{0-9@*=~^+]/;
    const endWord = () => {
      if (word !== undefined) {
        if (next === 'skip' && expands.test(word)) cmd.loose.push(-1);
        if (next === 'to') cmd.to.push(word);
        else if (next === 'word') { if (loose || /\{[^}]*(?:,|\.\.)[^}]*\}/.test(bare) || /^-.*[*?[]/.test(bare)) cmd.loose.push(cmd.words.length); cmd.words.push(word); }
        next = 'word';
      }
      word = undefined; bare = ''; loose = false;
    };
    const endCmd = () => { endWord(); if (cmd.words.length || cmd.to.length) commands.push(cmd); cmd = { words: [], to: [], loose: [] }; next = 'word'; };
    const substitution = () => {
      const end = read(i + 2, true, text[i + 2] === '(');
      add(/^\s*mktemp\b/.test(text.slice(i + 2, end - 1)) ? '\u0003' : '\u0002');
      i = end;
    };
    const tick = () => {
      const end = text.indexOf('`', i + 1);
      const inner = text.slice(i + 1, end < 0 ? text.length : end);
      const l = lexShell(inner);
      commands.push(...l.commands);
      if (l.unsure || end < 0 || inner.includes('\\')) unsure = true;
      add('\u0002');
      i = end < 0 ? text.length : end + 1;
    };
    // Only a plain `${name}` form is followed; a quote, a space, or a `#` inside one is not.
    const braced = () => {
      const m = /^\$\{(?:#|[#!]?\w+(?::?[-=+?%/#]{0,2}[\w./~-]*)?)\}/.exec(text.slice(i));
      if (!m) { unsure = true; add('$'); i++; return; }
      add(m[0]); i += m[0].length;
    };
    while (i < text.length) {
      const c = text[i]!;
      if (c === '\n') {
        endWord();
        let at = i + 1;
        for (const d of docs) {
          const body: string[] = [];
          let ended = false;
          let stop = at;
          while (at < text.length && !ended) {
            const nl = text.indexOf('\n', at);
            stop = nl < 0 ? text.length : nl;
            const line = text.slice(at, stop);
            at = nl < 0 ? text.length : nl + 1;
            if ((d.tabs ? line.replace(/^\t+/, '') : line) === d.end) ended = true; else body.push(line);
          }
          d.cmd.stdin = body.join('\n');
          if (!d.quoted && expands.test(d.cmd.stdin)) d.cmd.loose.push(-1);
          // The shell runs a substitution of an unquoted body.
          if (!ended || (!d.quoted && /\$[([{]|`/.test(d.cmd.stdin))) unsure = true;
          if (ended) bodies.push({ from: i, to: stop });
        }
        const had = docs.length > 0;
        docs = [];
        if (next !== 'word') cmd.loose.push(-1);
        endCmd();
        i = had ? at : i + 1;
      } else if (c === ' ' || c === '\t') { endWord(); i++; }
      else if (c === '&' && text[i + 1] === '>') { endWord(); i += text[i + 2] === '>' ? 3 : 2; next = 'to'; }
      else if (c === '(') { if (text[i + 1] === '(') { unsure = true; math = math || depth + 1; } if (word !== undefined || cmd.words.length || next !== 'word') cmd.loose.push(-1); endCmd(); depth++; i++; }
      else if (c === ')') { endCmd(); if (closer && !depth) { if (docs.length) unsure = true; return i + 1; } depth--; if (depth < math) math = 0; i++; }
      else if (c === ';' || c === '&' || c === '|') { endWord(); if (next !== 'word') cmd.loose.push(-1); endCmd(); i++; }
      else if (c === '#' && word === undefined) { const at = i; while (i < text.length && text[i] !== '\n') i++; comments.push([at, i]); }
      else if (c === '>') {
        if (word !== undefined && /^\d$/.test(word)) word = undefined;
        endWord();
        i += text[i + 1] === '>' || text[i + 1] === '|' ? 2 : 1;
        // `>&1.rc` writes a file: only a whole word of digits, or `-`, is a descriptor.
        const dup = /^&(?:\d+|-)(?=$|[ \t\n;&|<>()])/.exec(text.slice(i));
        if (dup) i += dup[0].length; else { if (text[i] === '&') i++; next = 'to'; }
      } else if (c === '<') {
        endWord();
        const here = text[i + 1] === '<' && text[i + 2] !== '<';
        const m = here ? /^<<(-?)[ \t]*(\\?)(['"]?)(\w+)\3(?=$|[ \t\n;&|<>()])/.exec(text.slice(i)) : null;
        if (here && !math && m) { docs.push({ end: m[4]!, tabs: m[1] === '-', quoted: !!(m[2] || m[3]), cmd }); i += m[0].length; }
        else if (text[i + 1] === '(') { const end = read(i + 2, true, false); i = end; }
        else { if (here) unsure = true; i += text.startsWith('<<<', i) ? 3 : here ? 2 : 1; next = 'skip'; }
      } else if (c === '$' && text[i + 1] === "'") {
        let j = i + 2;
        while (j < text.length && text[j] !== "'") j += text[j] === '\\' ? 2 : 1;
        const inner = text.slice(i + 2, j);
        if (j >= text.length || inner.includes('\\')) unsure = true;
        add(inner.replace(/\$/g, '\u0001'));
        i = j + 1;
      } else if (c === "'") {
        const end = text.indexOf("'", i + 1);
        if (end < 0) unsure = true;
        add(text.slice(i + 1, end < 0 ? text.length : end).replace(/\$/g, '\u0001'));
        i = end < 0 ? text.length : end + 1;
      } else if (c === '"') {
        i++;
        add('');
        while (i < text.length && text[i] !== '"') {
          if (text[i] === '\\' && /["\\$`\n]/.test(text[i + 1] ?? '')) { add(text[i + 1] === '$' ? '\u0001' : text[i + 1] === '\n' ? '' : text[i + 1]!); i += 2; }
          else if (text[i] === '$' && text[i + 1] === '(') substitution();
          else if (text[i] === '$' && text[i + 1] === '{') braced();
          else if (text[i] === '`') tick();
          else { add(text[i]!); i++; }
        }
        if (i >= text.length) unsure = true;
        i++;
      } else if (c === '\\') { if (text[i + 1] !== '\n') add(text[i + 1] === '$' ? '\u0001' : text[i + 1] ?? ''); i += 2; }
      else if (c === '$' && text[i + 1] === '(') { loose = true; substitution(); }
      else if (c === '$' && text[i + 1] === '{') { loose = true; braced(); }
      else if (c === '`') { loose = true; tick(); }
      else {
        if (c === '$') { loose = true; if (text[i + 1] === '[') { unsure = true; math = math || depth + 1; } }
        if (word === undefined && /[*?[]/.test(c)) loose = true;
        bare += c; add(c); i++;
      }
    }
    if (closer || docs.length) unsure = true;
    endCmd();
    return text.length;
  };
  read(0, false, false);
  return { commands, comments, docs: bodies, unsure };
}

/**
 * Why a command on a PR of another is refused, or undefined: every command of the text must be on the list, with only the flags the list knows.
 * Self-contained apart from `lexShell`, which the hook file carries too.
 * @req FR:reactor/chat/guard.untrusted.tools
 * @req FR:reactor/sweep-driver/switch.untrusted.tools
 */
export function checkReadOnly(input: string, chat = false): string | undefined {
  const NO = 'This PR is by another person, so AI must not run scripts or the code of the PR. Reading, commenting, reviewing, approving, and publishing your pending review are allowed.';
  const GIT = 'A run on a PR the owner did not write MUST only read with git and find.';
  const API = 'A run on a PR the owner did not write MUST only comment, review, reply, or react with gh api.';
  const unknown = /^[$\u0002\u0003]/;
  const readsEnv = (v: string) => /(?:\u0001|\$)ENV|(?:^|[^.\w"])env(?![\w":])/.test(v);
  const { commands, unsure } = lexShell(input);
  if (unsure) return NO;

  // A URL or a `HOST/owner/repo` sends the call, and what it carries, to another host.
  const away = (ref: string) => ref.includes('://') && !/^https:\/\/github\.com\//.test(ref);
  const awayRepo = (repo: string) => !/^(?:(?:https:\/\/)?github\.com\/)?[\w.-]+\/[\w.-]+$/.test(repo);

  const api = (words: string[], loose: number[]): string | undefined => {
    const methods: string[] = [];
    const fields: string[] = [];
    const paths: string[] = [];
    let file = false;
    for (let i = 2; i < words.length; i++) {
      const w = words[i]!;
      if (loose.includes(i)) return API;
      if (w.length < 2 || !w.startsWith('-')) { paths.push(w); continue; }
      // Each flag is exact: a bundle, such as `-iXDELETE`, is none of these.
      if (/^(?:-i|--(?:paginate|slurp|include|silent|verbose))$/.test(w)) continue;
      const attached = /^(?:-X=?(?=[A-Za-z])|(?=--[a-z-]+=))([\s\S]*)$/.exec(w);
      let flag = w;
      let value: string;
      if (attached && w.startsWith('-X')) { flag = '-X'; value = attached[1]!; }
      else if (attached) { flag = w.slice(0, w.indexOf('=')); value = w.slice(w.indexOf('=') + 1); }
      else { if (loose.includes(i + 1) || words[i + 1] === undefined) return API; value = words[++i]!; }
      if (flag === '-X' || flag === '--method') { if (!/^(?:GET|POST|PUT|PATCH|DELETE)$/i.test(value)) return API; methods.push(value.toUpperCase()); }
      // `-F` reads `@file` and sends it; `-f` sends the text as it is.
      else if (/^(?:-[fF]|--field|--raw-field)$/.test(flag)) { if ((flag === '-F' || flag === '--field') && /^[^=]*=@(?!-$)/.test(value)) return API; fields.push(value); }
      else if (flag === '--input') { if (value !== '-') return API; file = true; }
      else if (flag === '-H' || flag === '--header') { if (/method-override|^\s*host\s*:|[$\u0002]/i.test(value)) return API; }
      else if (flag === '-q' || flag === '--jq') { if (readsEnv(value)) return NO; }
      else if (!/^(?:-[tp]|--(?:template|preview|cache))$/.test(flag)) return API;
    }
    const path = paths[0] ?? '';
    if (paths.length !== 1 || unknown.test(path) || path.includes('://')) return API;
    if (path === 'graphql') {
      // Each field is named in the command, and the query is written out in full.
      if (file || fields.some((f) => !/^[\w[\]]+=/.test(f))) return API;
      const queries = fields.filter((f) => f.startsWith('query='));
      if (!queries.length) return API;
      for (const q of queries) {
        const query = q.slice(6);
        if (/^@|[$\u0002\u0003]/.test(query)) return API;
        if (!/\bmutation\b/.test(query)) continue;
        // A comment or a comma may stand between a name and its input.
        const bare = query.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"/g, '""').replace(/#[^\n\r]*/g, ' ').replace(/,/g, ' ');
        const names = [...bare.matchAll(/(\w+)\s*\(\s*input\s*:/g)].map((x) => x[1]!);
        if (!names.length || names.some((n) => !/^(?:addPullRequestReview\w*|submitPullRequestReview|updatePullRequestReview\w*|addComment|updateIssueComment|addReaction|resolveReviewThread|unresolveReviewThread|minimizeComment)$/.test(n) && !(chat && /^deletePullRequestReview(?:Comment)?$/.test(n)))) return API;
      }
      return undefined;
    }
    const writes = methods.length ? methods.some((m) => m !== 'GET') : fields.length > 0 || file;
    if (writes && (methods.includes('DELETE') || /\.\.|%/.test(path.split('?')[0]!) || !/^\/?repos\/[^/]+\/[^/]+\/(?:(?:pulls|issues)(?:\/[^/]+)?|commits\/[^/]+)\/(?:comments|replies|reviews|reactions)(?:\/[\w-]+)*\/?(?:\?.*)?$/.test(path))) return API;
    return undefined;
  };

  /** A `gh pr comment` or `gh pr review`: only the flags that post, with a body from the command or its stdin. */
  const post = (words: string[], loose: number[]): string | undefined => {
    const review = words[2] === 'review';
    for (let i = 3; i < words.length; i++) {
      const w = words[i]!;
      if (loose.includes(i)) return NO;
      if (!w.startsWith('-')) { if (unknown.test(w) || away(w)) return NO; continue; }
      if (review ? /^(?:-[car]|--(?:comment|approve|request-changes))$/.test(w) : /^--(?:edit-last|create-if-none)$/.test(w)) continue;
      const m = /^(--(?:body|body-file|repo))=([\s\S]*)$/.exec(w);
      const flag = m ? m[1]! : w;
      if (!/^(?:-[bFR]|--(?:body|body-file|repo))$/.test(flag) || (!m && loose.includes(i + 1))) return NO;
      const value = m ? m[2]! : words[++i] ?? '';
      if ((flag === '-F' || flag === '--body-file') && value !== '-') return NO;
      if ((flag === '-R' || flag === '--repo') && awayRepo(value)) return NO;
    }
    return undefined;
  };

  /** A `gh` read: each flag is exact and known, so a value attached to a short flag, such as `-qenv`, is none of them. */
  const view = (words: string[], loose: number[]): string | undefined => {
    if (loose.length) return NO;
    for (let i = 3; i < words.length; i++) {
      const w = words[i]!;
      if (!w.startsWith('-')) { if (away(w)) return NO; continue; }
      if (/^(?:-[cd]|--(?:comments|name-only|patch|required|watch|fail-fast|draft))$/.test(w)) continue;
      const m = /^(--[a-z-]+)=([\s\S]*)$/.exec(w);
      const flag = m ? m[1]! : w;
      if (!/^(?:-[RqtLSslABHaie]|--(?:repo|jq|template|json|limit|search|state|label|author|assignee|base|head|app|color|interval|exclude))$/.test(flag)) return NO;
      const value = m ? m[2]! : words[++i] ?? '';
      if ((flag === '-q' || flag === '--jq') && readsEnv(value)) return NO;
      if ((flag === '-R' || flag === '--repo') && awayRepo(value)) return NO;
    }
    return undefined;
  };

  /** `jq` with no program from a file or a module, which a PR can write. */
  const jq = (words: string[], loose: number[]): string | undefined => {
    if (loose.length) return NO;
    for (const w of words.slice(1)) {
      if (readsEnv(w) || /(?:^|[;\s])(?:include|import)(?:\s|#[^\n]*\n)*"/.test(w)) return NO;
      if (w.startsWith('-') && !/^(?:-|--|-[rRnscCMSaej0]+|--(?:raw-output0?|raw-input|compact-output|slurp|null-input|exit-status|sort-keys|join-output|ascii-output|color-output|monochrome-output|tab|indent|stream|arg|argjson|slurpfile|rawfile|args|jsonargs))$/.test(w)) return NO;
    }
    return undefined;
  };

  for (const { words, to, loose } of commands) {
    if (to.some((t) => t !== '/dev/null')) return NO;
    const [name, a, b] = words;
    if (name === undefined) continue;
    // A variable prints the environment.
    if (loose.includes(-1) || words.some((w) => /\$[A-Za-z_{0-9@*=~^+]/.test(w))) return NO;
    let why: string | undefined = NO;
    if (/^(?:cd|ls|cat|head|tail|wc|grep|cut|tr|nl|which|echo|true)$/.test(name)) why = undefined;
    else if (name === 'find') why = loose.length || words.some((w) => unknown.test(w) || /^-(?:delete|exec|execdir|ok|okdir|fls|fprint\w*)$/.test(w)) ? GIT : undefined;
    else if (name === 'jq') why = jq(words, loose);
    else if (name === 'catalyst') why = a === 'pr' && b === 'report' ? undefined : NO;
    else if (name === 'git') {
      let k = 1;
      while (words[k] === '-C' || words[k] === '--no-pager' || words[k] === '-P') k += words[k] === '-C' ? 2 : 1;
      why = /^(?:status|log|diff|show|blame|grep|ls-files|ls-tree|cat-file|rev-parse|rev-list|merge-base|shortlog|describe)$/.test(words[k] ?? '') && !loose.length && !words.some((w) => unknown.test(w) || /^--(?:outp|ext|textc|filt|open)/.test(w) || (words[k] === 'grep' && /^-[a-zA-Z]*O/.test(w))) ? undefined : GIT;
    } else if (name === 'gh') {
      if (a === 'api') why = api(words, loose);
      else if (a === 'pr' && (b === 'comment' || b === 'review')) why = post(words, loose);
      else if ((a === 'pr' && /^(?:view|diff|checks|list)$/.test(b ?? '')) || (a === 'issue' && b === 'view')) why = view(words, loose);
    }
    if (why) return why;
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

/**
 * Why a command that writes a file is refused, or undefined: a target outside the run folder and the temp folders, a target that cannot be read, or the Reactor data folder.
 * A text check, not a sandbox: a program that writes by itself is not seen.
 * Self-contained, because the hook file carries its source.
 * @req FR:reactor/sweep-driver/switch.never.hook.writes
 */
export function checkWrites(source: string, cwd: string, o: { home: string; data: string; temp: string[]; /** Resolves links. */ real(p: string): string; /** Undefined for a path of the run folder, its memory, or its scratchpad. */ inside(file: string, root: string): string | undefined }, depth = 0): string | undefined {
  const OUT = 'A run MUST NOT change a file outside its working folder and the temp folders.';
  const DATA = 'A run MUST NOT change the data folder or the hooks of Reactor.';
  const UNREAD = 'A run MUST name the file it writes in the command, so Reactor can check it.';
  const norm = (p: string) => {
    const q = p.replace(/\\/g, '/');
    const parts: string[] = [];
    for (const s of q.split('/')) { if (s === '..') parts.pop(); else if (s && s !== '.') parts.push(s); }
    return (/^[a-zA-Z]:/.test(q) ? '' : '/') + parts.join('/');
  };
  const under = (f: string, root: string) => f === root || f.startsWith(root + '/');
  const data = o.real(norm(o.data));
  const root = o.real(norm(cwd));
  const temp = [...o.temp.filter(Boolean).map((t) => o.real(norm(t))), ...o.temp.filter(Boolean).map(norm)];
  const tmp = o.temp.filter(Boolean)[0] ?? '/tmp';
  const vars = new Map<string, string>([['HOME', o.home], ['TMPDIR', tmp]]);
  let dir: string | undefined = cwd;

  const expand = (w: string): string => w
    .replace(/^~(?=\/|$)/, o.home)
    .replace(/\u0003/g, () => tmp + '/mktemp')
    .replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a: string | undefined, b: string | undefined) => { const n = (a ?? b)!; return n === 'PWD' && dir ? dir : vars.get(n) ?? all; });

  /** Why one target is refused. A removal or a move acts on a link itself, so only its folder is resolved. */
  const judge = (raw: string, itself = false): string | undefined => {
    let t = expand(raw);
    const unknown = t.search(/[$\u0002]/);
    // A variable after a folder, such as `out/$name`, stays in that folder.
    if (unknown >= 0) { const at = t.lastIndexOf('/', unknown); if (at < 0 || t.slice(unknown).includes('..')) return UNREAD; t = t.slice(0, at) || '/'; itself = false; }
    t = t.replace(/\u0001/g, '$');
    if (/^\/dev\//.test(t)) return undefined;
    if (!/^(?:\/|[a-zA-Z]:)/.test(t)) { if (dir === undefined) return UNREAD; t = dir + '/' + t; }
    const full = norm(t);
    const cut = full.lastIndexOf('/');
    const f = itself && cut > 0 ? o.real(full.slice(0, cut)) + full.slice(cut) : o.real(full);
    if (under(f, data + '/hooks')) return DATA;
    const mine = o.inside(f, root) === undefined;
    if ((under(f, data) || under(data, f)) && !(mine && under(root, data) && under(f, root))) return DATA;
    return mine || temp.some((x) => under(f, x)) ? undefined : OUT;
  };

  for (const cmd of lexShell(source).commands) {
    let words = cmd.words;
    while (words.length) {
      const set = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(words[0]!);
      if (set) { const v = expand(set[2]!); if (/[$\u0002]/.test(v)) vars.delete(set[1]!); else vars.set(set[1]!, v); }
      else if (!/^(?:env|command|nohup|time|exec|sudo|nice|xargs|then|do|else|export|local|!|\{|\})$/.test(words[0]!)) break;
      words = words.slice(1);
    }
    for (const t of cmd.to) { const why = judge(t); if (why) return why; }
    const name = (words[0] ?? '').replace(/^.*\//, '');
    const args = words.slice(1);
    const stop = args.indexOf('--');
    const plain = args.filter((a, k) => (stop >= 0 && k > stop) || (k !== stop && !a.startsWith('-')));
    if (name === 'cd' || name === 'pushd') { const to = expand(plain[0] ?? o.home); dir = /[$\u0002]/.test(to) || args[0] === '-' ? undefined : /^(?:\/|[a-zA-Z]:)/.test(to) ? norm(to) : dir === undefined ? undefined : norm(dir + '/' + to); continue; }
    if (/^(?:ba|z|da|k)?sh$/.test(name) && depth < 3) {
      const at = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a));
      const text = at >= 0 ? args[at + 1] : cmd.stdin;
      const why = text ? checkWrites(text.replace(/\u0001/g, '$'), dir ?? cwd, o, depth + 1) : undefined;
      if (why) return why;
    }
    let targets: string[] = [];
    let itself = false;
    if (name === 'tee') targets = plain;
    else if (name === 'rm' || name === 'rmdir' || name === 'unlink' || name === 'mv') { targets = plain; itself = true; }
    else if (name === 'cp' || name === 'ln' || name === 'install') {
      const t = args.findIndex((a) => a === '-t' || a.startsWith('--target-directory'));
      if (t >= 0) targets = [args[t]!.includes('=') ? args[t]!.slice(args[t]!.indexOf('=') + 1) : args[t + 1] ?? '.'];
      else targets = plain.length > 1 ? plain.slice(-1) : name === 'ln' ? ['.'] : [];
    } else if (name === 'git') targets = args.filter((a) => a.startsWith('--output=')).map((a) => a.slice(9));
    for (const t of targets) { const why = judge(t, itself); if (why) return why; }
  }
  return undefined;
}

export function hookSource(): string {
  return `// Written by Reactor at each start (guard ${guardStamp()}). Do not edit: the next start writes it again.
'use strict';
const fs = require('fs');
const path = require('path');
const checkCommand = ${checkCommand.toString()};
const lexShell = ${lexShell.toString()};
const checkReadOnly = ${checkReadOnly.toString()};
const checkPublish = ${checkPublish.toString()};
const checkPath = ${checkPath.toString()};
const resolveReal = ${resolveReal.toString()};
const checkWrites = ${checkWrites.toString()};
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
  // A user allow rule widens nothing: a run on a PR of another has only these tools and the commands of the list. @req FR:reactor/sweep-driver/switch.untrusted.tools.hook
  if (process.env.REACTOR_UNTRUSTED_PR === '1' && !/^(?:Bash|Read|Glob|Grep|LS|Skill|Task|Agent|TodoWrite|BashOutput|KillShell|KillBash|ExitPlanMode|ToolSearch)$/.test(String(input.tool_name))) { const why = 'A run on a PR the owner did not write MUST only read and report.'; logRefusal(String(input.tool_name), '', why, cwd); process.stderr.write('Reactor blocked this step: ' + why + ' Go another way, or leave this step out and say so. Do not retry it.\\n'); process.exit(2); }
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
  const home = require('os').homedir();
  const writes = () => checkWrites(input.tool_input.command, cwd, { home, data: process.env.REACTOR_DIR || path.join(home, '.xe', 'reactor'), temp: [process.env.TMPDIR || require('os').tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'], real: (p) => resolveReal(p, fs), inside: (f, root) => checkPath(f, root) });
  const why = checkCommand(input.tool_input.command, (n) => (typeof scripts[n] === 'string' ? scripts[n] : undefined), 0, /^[\\w./-]+$/.test(branch || '') ? [branch] : undefined, undefined, process.env.REACTOR_UNTRUSTED_PR === '1')
    || checkPublish(input.tool_input.command, { owner: process.env.REACTOR_OWNER, ownPr: process.env.REACTOR_OWN_PR === '1', script: (n) => (typeof scripts[n] === 'string' ? scripts[n] : undefined), read: (f) => { try { return fs.readFileSync(path.resolve(cwd, f), 'utf8'); } catch { return undefined; } } })
    || writes();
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
export const guardStamp = (): string => createHash('sha1').update(checkCommand.toString() + lexShell.toString() + checkReadOnly.toString() + checkPublish.toString() + checkPath.toString() + resolveReal.toString() + checkWrites.toString()).digest('hex').slice(0, 8);

/**
 * The `--settings` JSON that runs the hook file with Node before each Bash call. Claude Code blocks only on exit 2, so any other failure turns into it.
 * @req FR:reactor/sweep-driver/switch.never.hook.closed
 * @req FR:reactor/sweep-driver/switch.never.hook.enabled
 */
export const hookSettings = (file: string): string => {
  const hooks = [{ type: 'command', command: `node ${JSON.stringify(file)} || exit 2` }];
  const named = 'Bash|Edit|Write|MultiEdit|NotebookEdit';
  return JSON.stringify({ outputStyle: 'default', disableAllHooks: false, hooks: { PreToolUse: [{ matcher: named, hooks }, { matcher: `(?!(?:${named})$).*`, hooks }] } });
};
