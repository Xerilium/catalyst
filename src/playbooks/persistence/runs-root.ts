/**
 * Folder that holds run state, locks, and run logs. A caller that must not
 * write into the current repository names another folder in
 * `CATALYST_RUNS_DIR`.
 *
 * @req FR:playbook-engine/state.runs-dir
 */
export function runsRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.CATALYST_RUNS_DIR || '.xe/runs';
}
