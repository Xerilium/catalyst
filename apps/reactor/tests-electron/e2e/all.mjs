/**
 * Runs the end-to-end smoke of the built app twice: every check with the host in the main process, then the start, stall, and quit checks with the host in its own process.
 * Needs a display and a build (`pnpm build`). It is not part of `pnpm test`. See docs/dev.md.
 * @req NFR:reactor/app/test.e2e
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const electron = createRequire(import.meta.url)('electron');
const run = (env, args) => spawnSync(electron, [fileURLToPath(new URL('./run.cjs', import.meta.url)), ...args], { cwd: root, stdio: 'inherit', env: { ...process.env, ...env }, timeout: 300_000 }).status ?? 1;

const first = run({}, []);
const second = run({ REACTOR_HOST: 'isolated' }, ['--only=start,stall,quit']);
const third = run({}, ['--only=startup,start']);
const fourth = run({}, ['--only=chatslow,start']);
const fifth = run({ E2E_PRS: '600' }, ['--only=start,heavy']);
process.exit(first || second || third || fourth || fifth ? 1 : 0);
