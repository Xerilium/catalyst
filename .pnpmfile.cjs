// Links unpublished Genesis packages from a local checkout.
// Delete this file once Genesis publishes: manifests already name the versions.
const path = require('path');

const PREFIX = '@xerilium/genesis-';

/**
 * Link target of one Genesis dependency: its `packages/*` folder under the Genesis checkout.
 * @req FR:reactor/app/arch.link.rewrite
 */
const linkOf = (dir, name) => `link:${path.join(dir, 'packages', name.replace(PREFIX, ''))}`;

/**
 * Rewrites each Genesis dependency to a link into the checkout named by `GENESIS_DIR`.
 * @req FR:reactor/app/arch.link
 * @req FR:reactor/app/arch.link.dir
 * @req FR:reactor/app/arch.link.missing
 */
function readPackage(pkg) {
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => n.startsWith(PREFIX));
  if (!names.length) return pkg;
  const dir = process.env.GENESIS_DIR || path.join(require('os').homedir(), 'dev', 'genesis.worktrees', 'release');
  if (!require('fs').existsSync(path.join(dir, 'packages', 'core'))) throw new Error('Genesis checkout not found at ' + dir + '. Set GENESIS_DIR to the folder that holds packages/core.');
  for (const field of ['dependencies', 'devDependencies']) {
    for (const n of names) {
      if (pkg[field]?.[n]) pkg[field][n] = linkOf(dir, n);
    }
  }
  return pkg;
}

module.exports = { hooks: { readPackage } };
