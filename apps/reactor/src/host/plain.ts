/**
 * Turns a failed read into one plain sentence that names the cause and the fix.
 */

const NETWORK = new Set(['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * The same error with a plain message; a rate limit keeps its reset time.
 * @req FR:reactor/queue-feed/fresh.error.plain
 */
export function plainError(e: unknown, configFile?: string): Error {
  const err = e instanceof Error ? e : new Error(String(e));
  const code = (err as { code?: string }).code ?? (err.cause as { code?: string } | undefined)?.code;
  const status = /^GitHub request failed \((\d{3})\)\.$/.exec(err.message)?.[1];
  const message = code && NETWORK.has(code) ? 'Could not reach GitHub. Check your network connection and try again.'
    : err.message.startsWith('gh failed') ? 'No GitHub sign-in found. Run `gh auth login`, or set GITHUB_TOKEN.'
    : status === '401' ? 'GitHub rejected your sign-in. Run `gh auth login` and try again.'
    : status?.startsWith('5') ? `GitHub returned an error (${status}). Try again in a minute.`
    : status ? `GitHub denied the request (${status}). Check that your sign-in can see these repos.`
    : configFile && code === 'ENOENT' ? `Could not find the config file ${configFile}. Check REACTOR_QUEUE_CONFIG.`
    : configFile && err instanceof SyntaxError ? `The config file ${configFile} is not valid JSON. Fix it and try again.`
    : err.message;
  const out = new Error(message);
  const reset = (err as { resetAt?: unknown }).resetAt;
  if (reset instanceof Date) Object.assign(out, { resetAt: reset });
  return out;
}

const SYSTEM: [RegExp, string][] = [
  [/\bENOENT\b/, 'A file that Reactor needs was not found.'],
  [/\b(?:EACCES|EPERM)\b/, 'Reactor has no permission to use a file that it needs.'],
  [/\bENOSPC\b/, 'The disk is full.'],
  [/\bEMFILE\b|\bENFILE\b/, 'Too many files are open.'],
  [/\bEADDRINUSE\b/, 'That port is in use already.'],
  [/\bEEXIST\b/, 'A file that Reactor needs exists already.'],
  [/\bENOTDIR\b|\bEISDIR\b/, 'A path that Reactor needs is not what it expected.'],
];
const FALLBACK = 'Something went wrong. The log has the details.';

/**
 * One plain sentence for any text that reaches the page as an error: no stack, no raw JSON, no class name, no system code, and no user name in a path.
 * A sentence that is plain already stays as it is.
 * @req NFR:reactor/queue-feed/error.plain
 */
export function plainMessage(raw: unknown): string {
  let text = typeof raw === 'string' ? raw : raw instanceof Error ? raw.message : '';
  // A JSON text says its own message, or nothing useful.
  const t = text.trim();
  if (/^[[{]/.test(t)) {
    try {
      const x: unknown = JSON.parse(t);
      const o = (Array.isArray(x) ? x[0] : x) as Record<string, unknown> | string | undefined;
      const m = typeof o === 'string' ? o : typeof o?.message === 'string' ? o.message : typeof o?.error === 'string' ? o.error : '';
      text = m;
    } catch { text = ''; }
  }
  // The first line that is not a stack frame.
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^at\s/.test(l) && !/^\(?node:/.test(l)) ?? '';
  let out = line.replace(/^(?:[A-Z][A-Za-z]*)?Error:\s*/, '').replace(/^(?:Uncaught|Unhandled)\s+/i, '');
  const sys = SYSTEM.find(([re]) => re.test(line));
  if (sys) out = sys[1];
  else if (/^Unexpected (?:token|end of JSON)|in JSON at position|is not valid JSON/i.test(out)) out = 'A reply could not be read.';
  else if (/\b(?:undefined|null) is not|Cannot read propert|is not a function|is not iterable|Maximum call stack/i.test(out)) out = FALLBACK;
  out = out.replace(/((?:\/Users\/|\/home\/|[A-Za-z]:[\\/]+Users[\\/]+))[^\\/\s'"]+/gi, '$1~').replace(/\s+/g, ' ').trim();
  if (!out) return FALLBACK;
  if (out.length > 300) out = `${out.slice(0, 297).replace(/\s+\S*$/, '')}...`;
  return /[.!?`)"']$/.test(out) ? out : `${out}.`;
}

/** True when the text is raw: a stack, a JSON body, a class name, a system code, or a script error. */
export const looksRaw = (text: string): boolean => {
  const t = text.trim();
  return /^[[{]/.test(t) || /\n\s*at\s/.test(text) || /^(?:[A-Z][A-Za-z]*)?Error:\s/.test(t) || SYSTEM.some(([re]) => re.test(text))
    || /^Unexpected (?:token|end of JSON)|in JSON at position|is not valid JSON/i.test(t) || /\b(?:undefined|null) is not|Cannot read propert|is not a function|is not iterable|Maximum call stack/i.test(text);
};

/**
 * The text as one plain sentence when it is raw; a plain sentence stays as it is, with its own words and line breaks.
 * @req NFR:reactor/queue-feed/error.plain
 */
export const plainIfRaw = (text: string): string => (looksRaw(text) ? plainMessage(text) : text);

/**
 * A copy of the value with each `error` and `message` text plain, to a depth of 5.
 * @req NFR:reactor/queue-feed/error.plain
 */
export function plainDeep<T>(value: T, depth = 0): T {
  if (depth > 5 || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((x) => plainDeep(x, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = (k === 'error' || k === 'message') && typeof v === 'string' ? plainIfRaw(v) : plainDeep(v, depth + 1);
  return out as T;
}
