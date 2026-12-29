/** What a run or a chat publishes on GitHub: each comment, review, and reply is marked as AI, and none asks the owner. */

export interface PublishContext {
  /** The text of a file of the working folder, or undefined. */
  read(file: string): string | undefined;
  /** The login of the signed-in owner. */
  owner?: string;
  /** The owner wrote the PR, so no status comment has a reader to ask. */
  ownPr?: boolean;
}

/**
 * Why a publish command is refused, with how to send it again, or undefined. It reads the command as the shell splits it.
 * Self-contained, because the hook file carries its source.
 * @req FR:reactor/sweep-driver/switch.publish
 * @req FR:reactor/sweep-driver/switch.publish.owner
 */
export function checkPublish(source: string, ctx: PublishContext, depth = 0): string | undefined {
  type Word = { v: string; dyn: boolean };
  type Cmd = { argv: Word[]; stdin?: string };
  const lex = (text: string): Cmd[] => {
    const out: Cmd[] = [];
    let cmd: Cmd = { argv: [] };
    let word: Word | undefined;
    let docs: { end: string; tabs: boolean; cmd: Cmd }[] = [];
    let i = 0;
    const add = (v: string, dyn = false) => { word = word ?? { v: '', dyn: false }; word.v += v; if (dyn) word.dyn = true; };
    const endWord = () => { if (word) cmd.argv.push(word); word = undefined; };
    const endCmd = () => { endWord(); if (cmd.argv.length) out.push(cmd); cmd = { argv: [] }; };
    // A substitution that only prints a heredoc is its text; any other one is unknown, and its own commands are checked too.
    const substitution = () => {
      const m = /^\$\(\s*cat\s+<<-?\s*(['"]?)(\w+)\1[^\n]*\n/.exec(text.slice(i));
      if (m) {
        const body = text.slice(i + m[0].length);
        const end = new RegExp('(^|\\n)\\t*' + m[2] + '[ \\t]*\\n?\\s*\\)').exec(body);
        if (end) { add(body.slice(0, end.index)); i += m[0].length + end.index + end[0].length; return; }
      }
      let level = 1;
      let j = i + 2;
      for (; j < text.length && level; j++) level += text[j] === '(' ? 1 : text[j] === ')' ? -1 : 0;
      for (const c of lex(text.slice(i + 2, j - 1))) out.push(c);
      add('$', true);
      i = j;
    };
    while (i < text.length) {
      const c = text[i]!;
      if (c === '\n') {
        endWord();
        let at = i + 1;
        for (const d of docs) {
          const body: string[] = [];
          while (at < text.length) {
            const stop = text.indexOf('\n', at);
            const line = text.slice(at, stop < 0 ? text.length : stop);
            at = stop < 0 ? text.length : stop + 1;
            if ((d.tabs ? line.replace(/^\t+/, '') : line) === d.end) break;
            body.push(line);
          }
          d.cmd.stdin = body.join('\n');
        }
        docs = [];
        endCmd();
        i = at;
      } else if (c === ' ' || c === '\t') { endWord(); i++; }
      else if (c === ';' || c === '&' || c === '|' || c === '(' || c === ')') { endCmd(); i++; }
      else if (c === '#' && !word) { while (i < text.length && text[i] !== '\n') i++; }
      else if (c === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
        const m = /^<<(-?)\s*\\?(['"]?)(\w+)\2/.exec(text.slice(i));
        endWord();
        if (m) { docs.push({ end: m[3]!, tabs: m[1] === '-', cmd }); i += m[0].length; } else i += 2;
      } else if (c === "'") {
        const end = text.indexOf("'", i + 1);
        add(text.slice(i + 1, end < 0 ? text.length : end));
        i = end < 0 ? text.length : end + 1;
      } else if (c === '"') {
        i++;
        add('');
        while (i < text.length && text[i] !== '"') {
          if (text[i] === '\\' && /["\\$`\n]/.test(text[i + 1] ?? '')) { add(text[i + 1] === '\n' ? '' : text[i + 1]!); i += 2; }
          else if (text[i] === '$' && text[i + 1] === '(') substitution();
          else { add(text[i]!, text[i] === '`' || (text[i] === '$' && /[\w{]/.test(text[i + 1] ?? ''))); i++; }
        }
        i++;
      } else if (c === '\\') { if (text[i + 1] !== '\n') add(text[i + 1] ?? ''); i += 2; }
      else if (c === '$' && text[i + 1] === '(') substitution();
      else { add(c, c === '`' || (c === '$' && /[\w{]/.test(text[i + 1] ?? ''))); i++; }
    }
    endCmd();
    return out;
  };

  const unread = 'A run MUST write a comment in the command or in a file of its working folder, because Reactor cannot read this one.';
  /** Why one body is refused. */
  const judge = (body: string): string | undefined => {
    const text = body.replace(/<!--[\s\S]*?-->/g, '').trim();
    if (!text) return undefined;
    if (!/^(?:\u{1F916} \[AI\]|\u269B\uFE0F? \[Catalyst\])/u.test(text)) return 'A run MUST start with "\u{1F916} [AI]" each comment, review, and reply it publishes. Send it again with that prefix.';
    if (ctx.owner && new RegExp('@' + ctx.owner.replace(/[^\w-]/g, '') + '(?![\\w-])', 'i').test(text)) return 'A run MUST NOT mention the owner in what it publishes. Take the mention out, or put the point in your report.';
    if (ctx.ownPr && /\bready for (?:a |your )?(?:re-?)?review\b|\bre-?request(?:ing|ed)? (?:a |your )?review\b|\bplease (?:take another look|re-?review)\b/i.test(text)) return 'A run MUST NOT post a re-review status on a PR of the owner, because there is nobody to ask. Put it in your report.';
    return undefined;
  };

  for (const cmd of lex(source)) {
    let words = cmd.argv;
    while (words.length && /^(?:\w+=.*|env|command|nohup|time|exec|then|do|else|!)$/s.test(words[0]!.v)) words = words.slice(1);
    const name = (words[0]?.v ?? '').replace(/^.*\//, '');
    let args = words.slice(1);
    if (/^(?:ba|z|da|k)?sh$/.test(name) && depth < 3) {
      const at = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a.v));
      const why = at >= 0 && args[at + 1] ? checkPublish(args[at + 1]!.v, ctx, depth + 1) : undefined;
      if (why) return why;
    }
    if (name !== 'gh') continue;
    while (args[0] && /^(?:-R|--repo|--hostname)$/.test(args[0].v)) args = args.slice(2);
    /** The values of a flag, in each form the flag may take. */
    const values = (short: string, long: string): Word[] => args.flatMap((a, k) => {
      if (a.v === '-' + short || a.v === '--' + long) return args[k + 1] ? [args[k + 1]!] : [];
      if (a.v.startsWith('--' + long + '=')) return [{ v: a.v.slice(long.length + 3), dyn: a.dyn }];
      return a.v.startsWith('-' + short) && a.v.length > 2 ? [{ v: a.v.slice(2).replace(/^=/, ''), dyn: a.dyn }] : [];
    });
    const file = (f: string): string | undefined => (f === '-' ? cmd.stdin : ctx.read(f));
    const bodies: (string | undefined)[] = [];
    const [sub, verb] = [args[0]?.v, args[1]?.v];
    if ((sub === 'pr' || sub === 'issue') && (verb === 'comment' || verb === 'review')) {
      bodies.push(...values('b', 'body').map((w) => w.v), ...values('F', 'body-file').map((w) => file(w.v)));
    } else if ((sub === 'pr' || sub === 'issue') && verb === 'close') {
      bodies.push(...values('c', 'comment').map((w) => w.v));
    } else if (sub === 'api') {
      const literal = values('f', 'raw-field');
      const typed = values('F', 'field');
      const fields = new Map<string, () => string | undefined>();
      for (const [list, reads] of [[literal, false], [typed, true]] as const) for (const w of list) {
        const eq = w.v.indexOf('=');
        const value = w.v.slice(eq + 1);
        fields.set(w.v.slice(0, eq), () => (reads && value.startsWith('@') ? file(value.slice(1)) : value));
      }
      const input = values('\u0000', 'input')[0]?.v;
      const method = (values('X', 'method')[0]?.v ?? (fields.size || input ? 'POST' : 'GET')).toUpperCase();
      if (args.some((a) => a.v === 'graphql')) {
        const query = fields.get('query')?.() ?? '';
        if (!/\bmutation\b/.test(query) || !/addComment\b|addPullRequestReview\w*|submitPullRequestReview|updatePullRequestReview\w*|updateIssueComment/.test(query)) continue;
        for (const m of query.matchAll(/\bbody\s*:\s*(?:\$(\w+)|"((?:[^"\\]|\\.)*)")/g)) bodies.push(m[1] ? fields.get(m[1])?.() : m[2]);
      } else {
        if (method === 'GET' || method === 'DELETE' || !args.some((a) => /\/(?:comments|replies|reviews)(?:\/|$|\?)/.test(a.v))) continue;
        for (const [key, value] of fields) if (key === 'body' || key.endsWith('[body]')) bodies.push(value());
        if (input !== undefined) {
          const walk = (x: unknown): void => { if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (k === 'body' && typeof v === 'string') bodies.push(v); else walk(v); } };
          try { walk(JSON.parse(file(input) ?? '')); } catch { bodies.push(undefined); }
        }
      }
    }
    for (const body of bodies) {
      const why = body === undefined ? unread : judge(body);
      if (why) return why;
    }
  }
  return undefined;
}
