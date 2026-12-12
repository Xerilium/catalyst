// @req FR:devops-build/build.local-install
// @req FR:devops-build/ci.test
// Puts the freshly built tarball in node_modules/@xerilium/catalyst without
// touching package.json or pnpm-lock.yaml.
//
// Parts of src/ reach this package's own assets the way an installed consumer
// would (require.resolve('@xerilium/catalyst/...'), the `catalyst://` protocol),
// so the build and the test suite need the packed files there. pnpm has no
// `--no-save` install, and saving the tarball would make the package depend on
// itself, so the tarball is unpacked directly. Its dependencies resolve from
// the root node_modules, where pnpm links this project's own dependencies.
//
// Plain Node (no dependencies), like build-preflight.cjs.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = process.cwd();
const tarball = path.resolve(root, process.argv[2] || 'dist/catalyst-latest.tgz');
const target = path.join(root, 'node_modules', '@xerilium', 'catalyst');
const binDir = path.join(root, 'node_modules', '.bin');

if (!fs.existsSync(tarball)) {
  console.error(`Tarball not found: ${tarball}. Run \`pnpm run build\` first.`);
  process.exit(1);
}
if (!fs.existsSync(binDir)) {
  console.error('Dependencies are not installed. Run `pnpm install --frozen-lockfile` first.');
  process.exit(1);
}

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
execFileSync('tar', ['-xzf', tarball, '-C', target, '--strip-components=1'], { stdio: 'inherit' });

// Link the package's bins the way a package manager would, so `npx catalyst`
// and `pnpm exec catalyst` run the fresh build.
const pkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
const bins = typeof pkg.bin === 'string' ? { [pkg.name.split('/').pop()]: pkg.bin } : pkg.bin || {};
for (const [name, rel] of Object.entries(bins)) {
  const file = path.join(target, rel);
  const link = path.join(binDir, name);
  fs.chmodSync(file, 0o755);
  fs.rmSync(link, { force: true });
  fs.symlinkSync(path.relative(binDir, file), link);
}

console.log(`Installed ${pkg.name}@${pkg.version} from ${path.relative(root, tarball)} into node_modules`);
