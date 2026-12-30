// Puts the built Catalyst and its dependencies beside the bundle, for repos with no Catalyst of their own and PRs whose copy never runs.
// @req FR:reactor/release/alone.shipped
import { cpSync, existsSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const manifest = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));

/** The folder of a dependency, found as Node finds it from `from`. */
function find(name, from) {
  for (let d = from; ; d = dirname(d)) {
    const at = join(d, 'node_modules', ...name.split('/'));
    if (existsSync(join(at, 'package.json'))) return realpathSync(at);
    if (dirname(d) === d) return undefined;
  }
}

/** Copies a package without its own `node_modules`; `place` adds what it needs. */
const copy = (from, to) => cpSync(from, to, { recursive: true, dereference: true, filter: (f) => f === from || !f.slice(from.length).split(/[\\/]/).includes('node_modules') });

/**
 * Stages the package built in `from` under `modules` and answers its folder. A dependency goes flat where its name is free, else under the package that needs it.
 */
export function stageCatalyst(modules, from) {
  const out = join(modules, '@xerilium', 'catalyst');
  rmSync(out, { recursive: true, force: true });
  const pkg = manifest(from);
  for (const f of new Set(['package.json', ...pkg.files])) if (existsSync(join(from, f))) copy(join(from, f), join(out, f));
  const flat = new Map();
  const nested = new Set();
  const queue = [{ source: realpathSync(from), staged: out, pkg }];
  for (const { source, staged, pkg: p } of queue) {
    for (const [name, optional] of [...Object.keys(p.dependencies ?? {}).map((n) => [n, false]), ...Object.keys(p.optionalDependencies ?? {}).map((n) => [n, true])]) {
      const found = find(name, source);
      if (!found) {
        if (optional) continue;
        throw new Error(`Catalyst needs ${name}, which is not installed. Run pnpm install.`);
      }
      const dep = manifest(found);
      const used = flat.get(name);
      if (used === dep.version) continue;
      const to = join(used === undefined ? join(out, 'node_modules') : join(staged, 'node_modules'), ...name.split('/'));
      if (used === undefined) flat.set(name, dep.version);
      else if (nested.has(to)) continue;
      nested.add(to);
      copy(found, to);
      queue.push({ source: found, staged: to, pkg: dep });
    }
  }
  return out;
}
