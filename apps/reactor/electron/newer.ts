/**
 * The newer-data guard of the shell: an older Reactor never starts on the data of a newer one.
 * @req FR:reactor/release/keep.newer
 */
export interface NewerDeps {
  /** False when the data is from a newer Reactor. */
  claim: () => boolean;
  ask: (o: { type: 'warning'; message: string; buttons: string[]; defaultId: number; cancelId: number }) => Promise<{ response: number }>;
  /** Opens the page of the latest release. */
  open: () => Promise<unknown>;
}

/** True when the app may start. */
export async function guardNewerData({ claim, ask, open }: NewerDeps): Promise<boolean> {
  if (claim()) return true;
  const { response } = await ask({ type: 'warning', message: 'This data is from a newer Reactor. Get the latest Reactor to open it.', buttons: ['Get the latest Reactor', 'Quit'], defaultId: 0, cancelId: 1 });
  if (response === 0) await open();
  return false;
}
