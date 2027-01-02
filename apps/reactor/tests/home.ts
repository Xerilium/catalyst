/** Runs `fn` with no `REACTOR_DIR`, to read the default folder; the setup file sets it for every test. */
export function atDefaultHome<T>(fn: () => T): T {
  const was = process.env.REACTOR_DIR;
  delete process.env.REACTOR_DIR;
  try { return fn(); } finally { if (was !== undefined) process.env.REACTOR_DIR = was; }
}
