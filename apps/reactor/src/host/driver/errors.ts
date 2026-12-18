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
