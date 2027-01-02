/**
 * The install of a repo's own dependencies before Reactor runs `catalyst` in it, so npx never fetches an unrelated package of the same name.
 */
import { closeSync, existsSync, mkdtempSync, openSync, readSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { causeOf, detailLine, packageOf } from './errors';
import { trim } from './memory';

/**
 * The command at a lower priority, so an install never takes the CPU of the board read. Windows keeps its command.
 * @req FR:reactor/sweep-driver/read.priority
 */
export function lowPriority(cmd: string, args: string[], platform: NodeJS.Platform = process.platform): [string, string[]] {
  return platform === 'win32' ? [cmd, args] : ['nice', ['-n', '10', cmd, ...args]];
}

/** The most folders whose install is kept. */
const MAX_DIRS = 100;

export type DepsExec = (cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal }) => Promise<{ code: number; out: string }>;
/** A folder ready for `catalyst`: the command that runs the copy of the repo. */
export type DepsResult = { ok: true; cmd: (args: string[]) => [string, string[]]; /** The package is right, but its command printed another version: a plain notice, never a stop. @req FR:reactor/sweep-driver/status.deps.identity */ note?: string } | { ok: false; error: string; details?: string; output: string; /** Set when the folder has no Catalyst of ours: the run must not start, and the owner is told. @req FR:reactor/sweep-driver/status.deps.version */ catalyst?: 'missing' | 'wrong' | 'old' | 'build' | 'build' };

/** The install command of each package manager, by the lock file that names it. @req FR:reactor/sweep-driver/status.deps */
export type Pm = 'npm' | 'pnpm' | 'yarn' | 'bun';
const LOCKS: [string, Pm, string[]][] = [
  ['pnpm-lock.yaml', 'pnpm', ['install', '--ignore-scripts']],
  ['yarn.lock', 'yarn', ['install', '--ignore-scripts']],
  ['bun.lockb', 'bun', ['install', '--ignore-scripts']],
  ['bun.lock', 'bun', ['install', '--ignore-scripts']],
  ['package-lock.json', 'npm', ['install', '--ignore-scripts']],
];

/** The install command of the repo in `dir`: the one its lock file names, else npm. */
export function installOf(dir: string, exists: (p: string) => boolean = existsSync): [Pm, string[]] {
  const hit = LOCKS.find(([f]) => exists(join(dir, f)));
  return hit ? [hit[1], hit[2]] : ['npm', ['install', '--ignore-scripts']];
}

/**
 * The `catalyst` command a customer runs with each package manager; `npx --no` never downloads, so npx cannot fall back to the registry or its own cache.
 * @req FR:reactor/sweep-driver/status.deps
 */
export const catalystCmd = (pm: Pm, args: string[]): [string, string[]] =>
  pm === 'pnpm' ? ['pnpm', ['exec', 'catalyst', ...args]] : pm === 'yarn' ? ['yarn', ['catalyst', ...args]] : pm === 'bun' ? ['bunx', ['catalyst', ...args]] : ['npx', ['--no', 'catalyst', ...args]];
/** The `catalyst` bin that the install of the repo puts in `dir`; with none, the repo has no copy of its own. */
export const localBin = (dir: string, platform: NodeJS.Platform = process.platform): string => join(dir, 'node_modules', '.bin', platform === 'win32' ? 'catalyst.cmd' : 'catalyst');
/** The plain cause when the repo has no Catalyst of its own. @req FR:reactor/sweep-driver/cause */
export const notInstalled = (repo: string): string => `Catalyst is not installed in ${repo}.`;

/** The version of @xerilium/catalyst that the install put in `dir`, or undefined. */
export function installedCatalyst(dir: string): string | undefined {
  try { const v = (JSON.parse(readFileSync(join(dir, 'node_modules', '@xerilium', 'catalyst', 'package.json'), 'utf8')) as { version?: unknown }).version; return typeof v === 'string' ? v : undefined; } catch { return undefined; }
}
/** A stamp of the lock files of `dir`: it changes when an install changes the dependencies. */
export function lockStamp(dir: string): string {
  return LOCKS.map(([f]) => { try { const s = statSync(join(dir, f)); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return ''; } }).join('|');
}
/** The package of a folder that is Catalyst itself: its own name, version, and `catalyst` bin. @req FR:reactor/sweep-driver/status.deps.self */
export function ownCatalyst(dir: string): { version: string; bin: string } | undefined {
  try {
    const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown; version?: unknown; bin?: unknown };
    const bin = typeof p.bin === 'string' ? p.bin : (p.bin as { catalyst?: unknown } | undefined)?.catalyst;
    return p.name === '@xerilium/catalyst' && typeof p.version === 'string' && typeof bin === 'string' ? { version: p.version, bin } : undefined;
  } catch { return undefined; }
}
/** Whether `package.json` of the folder declares Catalyst; a leftover bin in `node_modules` declares nothing. @req FR:reactor/sweep-driver/merge.bundled */
export function declaresCatalyst(dir: string): boolean {
  try {
    const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, Record<string, unknown> | undefined>;
    return ['dependencies', 'devDependencies', 'optionalDependencies'].some((k) => !!p[k]?.['@xerilium/catalyst']);
  } catch { return false; }
}
const textOf = (f: string): string | undefined => { try { return readFileSync(f, 'utf8'); } catch { return undefined; } };
/**
 * The Catalyst that ships with Reactor: the dependency of the app, else the repo the app runs from. Undefined when none ships.
 * A build with old merge playbooks would merge with old gates, so it is refused.
 * @req FR:reactor/sweep-driver/merge.bundled
 * @req FR:reactor/sweep-driver/merge.bundled.stale
 * @req FR:reactor/sweep-driver/merge.bundled.none
 */
export function bundledCatalyst(appDir: string): { bin: string } | { error: string } | undefined {
  const above = [join(appDir, 'node_modules', '@xerilium', 'catalyst')];
  for (let d = appDir; ; d = dirname(d)) { above.push(d); if (dirname(d) === d) break; }
  // The installed app keeps its copy outside the archive, where `node` can read it. @req FR:reactor/release/alone.shipped
  const packed = /app\.asar(?=[\\/]|$)/;
  if (packed.test(appDir)) above.unshift(join(appDir.replace(packed, 'app.asar.unpacked'), '..', 'node_modules', '@xerilium', 'catalyst'));
  for (const dir of above) {
    const own = ownCatalyst(dir);
    if (!own) continue;
    const built = (f: string) => join(dir, 'dist', f);
    const installed = existsSync(join(dir, 'cli', 'index.js'));
    const stale = !installed && (!existsSync(built('cli/index.js')) || ['autopilot-pull-request.yaml', 'merge-pull-request.yaml'].some((f) => textOf(join(dir, 'src', 'resources', 'playbooks', f)) !== textOf(built(join('playbooks', f)))));
    return stale ? { error: 'The Catalyst of Reactor is not built. Run npm run build in its folder.' } : { bin: join(dir, own.bin) };
  }
  return undefined;
}

/**
 * Whether the `catalyst` bin of a folder is the @xerilium/catalyst package, by where it resolves, never by the version it prints.
 * A Windows shim cannot resolve, so its text is read.
 * @req FR:reactor/sweep-driver/status.deps.identity
 */
export interface BinIdentity { /** True or false when the bin shows where it comes from; undefined when it does not. */ ours: boolean | undefined; /** The resolved path, or the shim, for the owner to judge. */ at?: string }
export function binIdentity(bin: string, platform: NodeJS.Platform = process.platform, real: (p: string) => string = realpathSync, text: (p: string) => string | undefined = headText): BinIdentity {
  const slash = (p: string) => p.replace(/\\/g, '/');
  let at: string | undefined;
  try { at = real(bin); } catch { at = undefined; }
  // A symlink of npm resolves into the package.
  if (at !== undefined && /\/node_modules\/@xerilium\/catalyst\//i.test(slash(at))) return { ours: true, at };
  // A symlink that resolves into another package is another package.
  if (at !== undefined && /\/node_modules\/(?!\.bin\/)[^/]+/i.test(slash(at))) return { ours: false, at };
  // A wrapper script of pnpm, yarn, bun, or a Windows .cmd names the package it runs, so its text is read.
  const shim = text(at ?? bin);
  if (shim === undefined) return at === undefined ? { ours: undefined } : { ours: undefined, at };
  if (/@xerilium[\\/+]catalyst/i.test(shim)) return { ours: true, at: at ?? bin };
  // A script that names a package of node_modules, which is not ours, is another package; a script that names none proves nothing.
  return { ours: /node_modules[\\/]+(?:\.pnpm[\\/]+)?(?:@[\w.-]+[\\/+])?[\w.-]+/i.test(shim) ? false : undefined, at: at ?? bin };
}
/** A path inside the folder as a short relative path, so a temp folder never shows. */
export const relTo = (dir: string, p: string): string => { const r = relative(dir, p).replace(/\\/g, '/'); return r.startsWith('..') || isAbsolute(r) ? p.split(/[\\/]/).slice(-3).join('/') : r; };
/** The first 8 KB of a file when it is text, else undefined. */
function headText(p: string): string | undefined {
  try {
    const fd = openSync(p, 'r');
    try { const buf = Buffer.alloc(8192); const n = readSync(fd, buf, 0, buf.length, 0); const t = buf.subarray(0, n); return t.includes(0) ? undefined : t.toString('utf8'); } finally { closeSync(fd); }
  } catch { return undefined; }
}
const SEMVER = /\d+\.\d+\.\d+(?:-[\w.]+)?/;

/** The only registry whose sign-in Reactor fills: the token of `gh` is a GitHub token and goes to no other host. */
const GITHUB_REGISTRY = 'npm.pkg.github.com';
/** The files of a temp config: written with mode 0600, removed after the install. */
export interface TempFiles { write(content: string): string; remove(path: string): void }
const realFiles: TempFiles = {
  write(content) { const d = mkdtempSync(join(tmpdir(), 'reactor-npm-')); const f = join(d, 'npmrc'); writeFileSync(f, content, { mode: 0o600 }); return f; },
  remove(f) { try { rmSync(dirname(f), { recursive: true, force: true }); } catch { /* the folder is in the temp folder */ } },
};

/**
 * What an install needs to reach the GitHub registry the repo's own `.npmrc` names: the token of the signed-in `gh`, for the install only, never logged, never in an AI run.
 * A project `.npmrc` line that reads `${VAR}` for the token takes precedence over any user config (measured), so only then the named variable is set for the install.
 * A repo that names the registry with no token line gets a temp user config of mode 0600 for that host only, removed after the install.
 * @req FR:reactor/sweep-driver/status.deps.registry
 */
export async function registryEnv(dir: string, env: NodeJS.ProcessEnv, exec: DepsExec, read: (f: string) => string | undefined = (f) => { try { return readFileSync(f, 'utf8'); } catch { return undefined; } }, files: TempFiles = realFiles, trusted: boolean | (() => Promise<boolean>) = false): Promise<{ env: NodeJS.ProcessEnv; done: () => void }> {
  const none = { env, done: () => undefined };
  // The sign-in of the owner goes only to the install of a PR the owner wrote in the repo itself. @req FR:reactor/sweep-driver/status.deps.token.owner
  if (trusted === false) return none;
  const rc = read(join(dir, '.npmrc'));
  if (!rc || !rc.includes(GITHUB_REGISTRY)) return none;
  const host = GITHUB_REGISTRY.replace(/\./g, '\\.');
  const line = new RegExp(`^\\s*//${host}/:_authToken\\s*=\\s*(.*)$`, 'm').exec(rc);
  const variable = line ? /^\$\{(\w+)\}\s*$/.exec(line[1]!.trim())?.[1] : undefined;
  // A line with its own token needs nothing.
  if (line && !variable) return none;
  // Only a variable that npm reads for a registry token gets the sign-in. @req FR:reactor/sweep-driver/status.deps.token.owner
  if (variable && !TOKEN_VARS.has(variable)) return none;
  if (variable && env[variable]) return none;
  if (typeof trusted === 'function' && !(await trusted().catch(() => false))) return none;
  const t = await exec('gh', ['auth', 'token'], { cwd: dir, env }).catch(() => undefined);
  const token = t && t.code === 0 ? t.out.trim() : '';
  if (!token || /\s/.test(token)) return none;
  if (variable) return { env: { ...env, [variable]: token }, done: () => undefined };
  const f = files.write(`//${GITHUB_REGISTRY}/:_authToken=${token}\n`);
  return { env: { ...env, NPM_CONFIG_USERCONFIG: f }, done: () => files.remove(f) };
}

/** A cause that the output alone cannot settle. */
const UNSURE = / is missing from npm\.pkg\.github\.com, or access to it is denied\.$/;

/**
 * Reads the versions of the package with the sign-in of the owner, when the rule of the token allows it: a version that is not there is a stale pin, and a refused read is a denial.
 * @req FR:reactor/sweep-driver/cause
 * @req FR:reactor/sweep-driver/status.deps.token.owner
 */
async function whichCause(dir: string, env: NodeJS.ProcessEnv, exec: DepsExec, read: ((f: string) => string | undefined) | undefined, trusted: boolean | (() => Promise<boolean>), out: string): Promise<string | undefined> {
  const [name, version] = (packageOf(out) ?? '').split(' ');
  if (!name || !version || !(typeof trusted === 'function' ? await trusted().catch(() => false) : trusted)) return undefined;
  const r = await withRegistry(dir, env, exec, read, true, (e) => exec('npm', ['view', name, 'versions', '--json', `--registry=https://${GITHUB_REGISTRY}`], { cwd: dir, env: e })).catch(() => undefined);
  if (!r) return undefined;
  if (r.code !== 0) return /\bE40[13]\b|\b40[13] (?:Unauthorized|Forbidden)\b|permission_denied/i.test(r.out) ? `The package registry ${GITHUB_REGISTRY} denied access to ${name} ${version}.` : undefined;
  let have: unknown;
  try { have = JSON.parse(r.out.slice(r.out.search(/[["]/))); } catch { return undefined; }
  const list = Array.isArray(have) ? have : typeof have === 'string' ? [have] : [];
  return list.length && !list.includes(version) ? `The PR pins ${name} ${version}, which the registry does not have.` : undefined;
}

const TOKEN_VARS = new Set(['NODE_AUTH_TOKEN', 'NPM_TOKEN']);

/** Runs an install with the registry sign-in of the repo, and removes the temp config after it. */
const withRegistry = async <T>(dir: string, env: NodeJS.ProcessEnv, exec: DepsExec, read: ((f: string) => string | undefined) | undefined, trusted: boolean | (() => Promise<boolean>), run: (e: NodeJS.ProcessEnv) => Promise<T>): Promise<T> => {
  const r = await registryEnv(dir, env, exec, read, undefined, trusted);
  try { return await run(r.env); } finally { r.done(); }
};

/**
 * Installs the dependencies of a folder once, unless Catalyst is in its `node_modules` already.
 * Then checks that `catalyst --version` prints the version of the installed @xerilium/catalyst, so another package with a `catalyst` bin never runs.
 * The check stays good for a folder until its lock file changes.
 * A failure names its cause only when the output shows it.
 * @req FR:reactor/sweep-driver/status.deps
 * @req FR:reactor/sweep-driver/status.deps.version
 * @req FR:reactor/sweep-driver/cause
 */
export function createDeps({ own = ownCatalyst, exists = existsSync, platform = process.platform, version = installedCatalyst, stamp = lockStamp, identify = binIdentity, read, gate, priority = false }: { /** Where the `catalyst` bin of a folder comes from. */ identify?: (bin: string, platform: NodeJS.Platform) => BinIdentity; /** Holds a new install while a board read is in flight. @req FR:reactor/sweep-driver/read.priority */ gate?: { idle(signal?: AbortSignal): Promise<void> }; /** Runs an install at a lower priority. */ priority?: boolean; read?: (f: string) => string | undefined; own?: (dir: string) => { version: string; bin: string } | undefined; exists?: (p: string) => boolean; platform?: NodeJS.Platform; /** The installed version of @xerilium/catalyst in a folder. */ version?: (dir: string) => string | undefined; /** Changes when the lock files of a folder change. */ stamp?: (dir: string) => string } = {}) {
  const done = new Map<string, Promise<DepsResult>>();
  // One install at a time for a repo: the first fills the shared store, and the others link from it. Parallel cold installs of one repo took minutes each. @req FR:reactor/sweep-driver/status.deps.serial
  const lanes = new Map<string, Promise<unknown>>();
  const serial = <T>(repo: string, signal: AbortSignal | undefined, run: () => Promise<T>, fallback: T): Promise<T> => {
    const key = repo.toLowerCase();
    const before = lanes.get(key) ?? Promise.resolve();
    const mine = (async (): Promise<T> => {
      await new Promise<void>((res) => { if (signal?.aborted) return res(); const stop = () => res(); signal?.addEventListener('abort', stop, { once: true }); void before.then(() => { signal?.removeEventListener('abort', stop); res(); }); });
      await gate?.idle(signal);
      return signal?.aborted ? fallback : run();
    })();
    const tail = mine.catch(() => undefined);
    lanes.set(key, tail);
    void tail.then(() => { if (lanes.get(key) === tail) lanes.delete(key); });
    return mine;
  };
  const valid = new Map<string, string>();
  return {
    ensure(dir: string, repo: string, exec: DepsExec, env: NodeJS.ProcessEnv, signal?: AbortSignal, need?: string, trusted: boolean | (() => Promise<boolean>) = false): Promise<DepsResult> {
      const bin = localBin(dir, platform);
      const pm = installOf(dir, exists)[0];
      // After the install, a missing copy is a plain cause, not a retry. @req FR:reactor/sweep-driver/cause
      const ok: DepsResult = { ok: true, cmd: (args) => catalystCmd(pm, args) };
      // The Catalyst repo cannot install itself: it builds, and runs its own built CLI. @req FR:reactor/sweep-driver/status.deps.self
      const self = own(dir);
      const ready = async (): Promise<DepsResult> => {
        if (self) return built(self);
        const have = version(dir);
        if (!exists(bin) || !have) return { ok: false, error: notInstalled(repo), output: '', catalyst: 'missing' };
        const at = `${stamp(dir)}|${need ?? ''}`;
        if (valid.get(dir) === at) return ok;
        const [vc, va] = catalystCmd(pm, ['--version']);
        const r = await exec(vc, va, { cwd: dir, env, ...(signal ? { signal } : {}) }).catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }));
        const ran = SEMVER.exec(r.out)?.[0];
        if (r.code === 0 && ran === have) {
          // A command the installed Catalyst does not have fails late, as `too many arguments`; the help lists the commands it has. @req FR:reactor/sweep-driver/status.deps.command
          if (need) {
            const [hc, ha] = catalystCmd(pm, ['--help']);
            const h = await exec(hc, ha, { cwd: dir, env, ...(signal ? { signal } : {}) }).catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }));
            if (!new RegExp(`^\\s+${need}(\\s|$)`, 'm').test(h.out)) return { ok: false, error: `Catalyst ${have} in ${repo} has no ${need} command. Upgrade Catalyst there, then try again.`, details: `\`${[hc, ...ha].join(' ')}\` lists no ${need} command.`, output: h.out, catalyst: 'old' };
          }
          valid.set(dir, at); trim(valid, MAX_DIRS); return ok;
        }
        const id = identify(bin, platform);
        const bit = `\`${[vc, ...va].join(' ')}\` ${r.code === 0 ? `printed ${ran ?? 'no version'}` : `failed: ${detailLine(r.out) ?? 'no output'}`}`;
        const evidence = `${id.at ? `The command ${relTo(dir, bin)} resolves to ${relTo(dir, id.at)}. ` : ''}${bit}. Package @xerilium/catalyst ${have}.`;
        // Only a bin that comes from another package is the wrong package. @req FR:reactor/sweep-driver/status.deps.identity
        if (id.ours === false) return { ok: false, error: `The catalyst command in ${repo} comes from another package. Remove that package, then try again.`, details: evidence, output: r.out, catalyst: 'wrong' };
        // The right package that prints another number is a notice, and the run goes on. @req FR:reactor/sweep-driver/status.deps.identity
        if (r.code === 0) { valid.set(dir, at); trim(valid, MAX_DIRS); return { ...ok, note: `Catalyst CLI reports ${ran ?? 'no version'}, package is ${have}.` }; }
        return { ok: false, error: `Catalyst in ${repo} did not start. Reinstall it, then try again.`, details: evidence, output: r.out };
      };
      const built = async (me: { version: string; bin: string }): Promise<DepsResult> => {
        const bin = join(dir, me.bin);
        const run = (a: string[]) => exec('node', [bin, ...a], { cwd: dir, env, ...(signal ? { signal } : {}) }).catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }));
        const fail = (error: string, output: string, details?: string): DepsResult => ({ ok: false, error, output, ...(details ? { details } : {}), catalyst: 'build' });
        const [bc, ba] = installOf(dir, exists)[0] === 'npm' ? ['npm', ['run', 'build']] as const : [installOf(dir, exists)[0], ['build']] as const;
        const b = await exec(bc, [...ba], { cwd: dir, env, ...(signal ? { signal } : {}) }).catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }));
        if (b.code !== 0) return fail(`Catalyst could not build itself in ${repo}. Open the log.`, b.out, detailLine(b.out) ?? 'The build printed no error line.');
        if (!exists(bin)) return fail(`Catalyst built itself in ${repo}, but its command ${me.bin} is missing. Check the build, then try again.`, b.out);
        const v = await run(['--version']);
        const ran = SEMVER.exec(v.out)?.[0];
        if (v.code !== 0 || ran !== me.version.replace(/-.*$/, '') && ran !== me.version) return fail(`Catalyst built itself in ${repo}, but its command printed ${ran ?? 'no version'} and not ${me.version}. Check the build, then try again.`, v.out, detailLine(v.out));
        if (need) {
          const h = await run(['--help']);
          if (!new RegExp(`^\\s+${need}(\\s|$)`, 'm').test(h.out)) return { ok: false, error: `Catalyst ${me.version} in ${repo} has no ${need} command. Upgrade Catalyst there, then try again.`, details: `\`catalyst --help\` lists no ${need} command.`, output: h.out, catalyst: 'old' };
        }
        return { ok: true, cmd: (args) => ['node', [bin, ...args]] };
      };
      // A folder made again at the same path has no build, so an earlier answer counts only with the build on disk. @req FR:reactor/sweep-driver/status.deps.self.fresh
      if (self) { const hit = exists(join(dir, 'dist')) ? done.get(dir) : undefined; if (hit) return hit; const [ic, ia] = installOf(dir, exists); const p = withRegistry(dir, env, exec, read, trusted, (ienv) => exec(ic, ia, { cwd: dir, env: ienv, ...(signal ? { signal } : {}) })).catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) })).then((r): Promise<DepsResult> | DepsResult => r.code === 0 ? built(self) : { ok: false, error: causeOf(r.out, repo) ?? `Could not install the dependencies of ${repo}.`, output: r.out }); done.set(dir, p); trim(done, MAX_DIRS); void p.then((r) => { if (!r.ok) done.delete(dir); }); return p; }
      if (exists(join(dir, 'node_modules', '@xerilium', 'catalyst', 'package.json'))) return ready();
      const hit = done.get(dir);
      if (hit) return hit;
      const [cmd, args] = installOf(dir, exists);
      const p = serial(repo, signal, () => withRegistry(dir, env, exec, read, trusted, (ienv) => exec(...(priority ? lowPriority(cmd, args, platform) : [cmd, args] as [string, string[]]), { cwd: dir, env: ienv, ...(signal ? { signal } : {}) })), { code: 1, out: 'The run was cancelled.' })
        .catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }))
        .then((r): Promise<DepsResult> | DepsResult => {
          if (r.code === 0) return ready();
          const details = detailLine(r.out);
          const cause = causeOf(r.out, repo);
          const fail = (error: string): DepsResult => ({ ok: false, error, output: r.out, ...(details ? { details } : {}) });
          if (!cause || !UNSURE.test(cause)) return fail(cause ?? `Could not install the dependencies of ${repo}.`);
          return whichCause(dir, env, exec, read, trusted, r.out).then((sure) => fail(sure ?? cause));
        });
      done.set(dir, p);
      // A worktree is new for each run, so only the last folders stay. @req FR:reactor/sweep-driver/memory.caps
      trim(done, MAX_DIRS);
      // A failed install may work on the next run, so only a good one is kept.
      void p.then((r) => { if (!r.ok) done.delete(dir); });
      return p;
    },
  };
}

/** The playbook in Reactor's own Catalyst, which no PR can change. @req FR:reactor/chat/guard.untrusted.tools.told */
export function bundledPlaybook(appDir: string, name: string): string | undefined {
  const own = bundledCatalyst(appDir);
  if (!own || !('bin' in own)) return undefined;
  for (let d = dirname(own.bin); d !== dirname(d); d = dirname(d)) {
    const found = [join(d, 'playbooks', name), join(d, 'src', 'resources', 'playbooks', name)].find((f) => existsSync(f));
    if (found) return found;
  }
  return undefined;
}
