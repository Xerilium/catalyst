/**
 * The hard rules of a chat: the only steps the owner cannot allow. Every other tool goes to the permission prompt.
 * The merge, ready, label, push, and force rules are the ones of a sweep run, so one check serves both.
 */
import { checkCommand } from '../driver/guard';

/** A file that holds a secret. A sample or template file is not one. */
const SECRET_FILE = /(^|[\\/])(\.env(\.[\w.-]+)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|ed25519|ecdsa|dsa)|[\w.-]+\.(pem|p12|pfx|keystore)|[\w.-]*credentials(\.json)?|secrets?\.(json|ya?ml|toml)|\.git-credentials)$/i;
const SAMPLE = /\.(example|sample|template|dist)$/i;
const SECRET_DIR = /(^|[\\/])\.(ssh|aws|gnupg)[\\/]/i;

/** True for a path that holds a secret. @req FR:reactor/chat/guard.deny.secret */
export const secretPath = (p: string): boolean => !SAMPLE.test(p) && (SECRET_FILE.test(p) || SECRET_DIR.test(p));

/** Why a command reads or prints a secret, or undefined. @req FR:reactor/chat/guard.deny.secret */
export function secretCommand(command: string): string | undefined {
  const why = 'A chat MUST NOT read, print, or write a secret.';
  for (const word of command.split(/\s+/)) { const w = word.replace(/^['"<>]+|['"]+$/g, ''); if (w && secretPath(w)) return why; }
  if (/\b(printenv|env|set|export)\b[^;&|\n]*(token|secret|password|passwd|api_?key|credential)/i.test(command)) return why;
  if (/\$\{?\w*(token|secret|password|api_?key)\w*\}?/i.test(command) && /\b(echo|printf|cat|print)\b/i.test(command)) return why;
  if (/\bgh\s+auth\s+(token|status\s+(-t|--show-token))\b/.test(command)) return why;
  if (/\bsecurity\s+find-(generic|internet)-password\b/.test(command)) return why;
  return undefined;
}

const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * Why a tool call is refused whatever the owner answers, or undefined.
 * @req FR:reactor/chat/guard.deny
 * @req FR:reactor/chat/guard.deny.never
 * @req FR:reactor/chat/guard.deny.force
 * @req FR:reactor/chat/guard.deny.secret
 * @req FR:reactor/chat/guard.hook
 */
export function hardRule(tool: string, input: Record<string, unknown>, scripts: (name: string) => string | undefined = () => undefined): string | undefined {
  if (tool === 'Bash' && typeof input.command === 'string') return checkCommand(input.command, scripts)?.replace(/^A run MUST/, 'A chat MUST') ?? secretCommand(input.command);
  if (FILE_TOOLS.has(tool)) {
    const f = input.file_path ?? input.notebook_path;
    if (typeof f === 'string' && secretPath(f)) return 'A chat MUST NOT read, print, or write a secret.';
  }
  return undefined;
}

/** True for a step that changes the PR or its branch, so the turn takes the WIP label. @req FR:reactor/chat/work.wip.read */
export function changesPr(tool: string, input: Record<string, unknown>): boolean {
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) return true;
  if (tool !== 'Bash' || typeof input.command !== 'string') return false;
  return /\bgit\s+(commit|push|rebase|merge|cherry-pick|reset|am|apply|revert|checkout\s+-b)\b|\bgh\s+(pr|issue)\s+(comment|edit|close|review)\b|\bgh\s+api\b[^;&|]*(-X|--method)\s*(POST|PUT|PATCH|DELETE)/i.test(input.command);
}

/** The words of a refusal as one plain sentence for the page. */
export const refusedText = (why: string): string => `Refused: ${why.replace(/^A (chat|run) MUST NOT /, "A chat never ").replace(/ MUST /, " must ")}`;
