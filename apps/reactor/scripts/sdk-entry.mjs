// The entry of the staged SDK. The package has no program of its own, so each query starts the `claude` of the owner.
// @req FR:reactor/release/proof.sdk
// @req FR:reactor/chat/parity.auth
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { query as run } from './sdk.mjs';

export * from './sdk.mjs';

// On Windows the SDK cannot start a `.cmd` shim, so the program or script behind the npm shim is used.
const NAMES = process.platform === 'win32'
  ? [['claude.exe'], ['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'], ['node_modules', '@anthropic-ai', 'claude-code', 'cli.js']]
  : [['claude']];

const runs = (file) => {
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
};

const findClaude = (env) => (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  .flatMap((dir) => NAMES.map((n) => join(dir, ...n))).find(runs);

export function query(args) {
  const options = args.options ?? {};
  const claude = options.pathToClaudeCodeExecutable ?? findClaude(options.env ?? process.env);
  if (!claude) throw new Error('Claude Code is not installed.');
  return run({ ...args, options: { ...options, pathToClaudeCodeExecutable: claude } });
}
