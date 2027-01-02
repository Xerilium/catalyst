// Puts the Claude Agent SDK beside the bundle, as files the installed app can load. @req FR:reactor/release/proof.sdk
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = '@anthropic-ai/claude-agent-sdk';

/** Stages the SDK under `modules` and answers its folder. The platform package is left out: it holds a `claude` program that the app never starts. */
export function stageSdk(modules, from = dirname(createRequire(import.meta.url).resolve(NAME))) {
  const out = join(modules, ...NAME.split('/'));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // `sdk.mjs` holds its own dependencies; the rest of the package is for other entry points.
  for (const f of ['sdk.mjs', 'manifest.json', 'manifest.zst.json', 'LICENSE.md']) if (existsSync(join(from, f))) copyFileSync(join(from, f), join(out, f));
  copyFileSync(fileURLToPath(new URL('./sdk-entry.mjs', import.meta.url)), join(out, 'reactor.mjs'));
  const pkg = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));
  writeFileSync(join(out, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version, type: 'module', license: pkg.license, exports: { '.': './reactor.mjs' } }, null, 2));
  return out;
}
