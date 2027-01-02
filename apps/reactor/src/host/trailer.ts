/** The one Catalyst trailer line of a commit Reactor makes or asks an agent to make. @req FR:reactor/app/host.trailer */
export const REACTOR_TRAILER = 'Co-authored-by: Catalyst Reactor <catalyst-noreply@xerilium.com>';

/** A Catalyst trailer line: `Catalyst AI`, `Catalyst Reactor`, or any other name with the Catalyst address. */
const CATALYST_LINE = /^\s*co-authored-by:[^<]*<catalyst-noreply@xerilium\.com>\s*$/i;
const TRAILER_LINE = /^[A-Za-z][\w-]*:\s+\S/;

/**
 * A commit message that ends with the Reactor trailer exactly once: a Catalyst trailer already there gives way to it.
 * @req FR:reactor/app/host.trailer
 */
export function withTrailer(message: string): string {
  const body = message.split('\n').filter((l) => !CATALYST_LINE.test(l)).join('\n').replace(/\s+$/, '');
  // Git reads trailers only in the last paragraph, so the line joins a trailer block that is there, or starts one after a blank line.
  const paras = body.split(/\n\s*\n/);
  const last = paras.length > 1 ? paras[paras.length - 1]!.split('\n') : [];
  const block = last.length > 0 && last.every((l) => TRAILER_LINE.test(l));
  return `${body}${block ? '\n' : '\n\n'}${REACTOR_TRAILER}`;
}
