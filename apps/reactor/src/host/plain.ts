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
