/**
 * Pr-marker command: print the marker line for a Catalyst-posted comment.
 */

import type { CommentMarkerOptions } from '../types';
import { buildCommentMarker } from '../../playbooks/actions/git/comment-marker';

/**
 * Print the marker line for the given type, severity and platform
 * @req FR:cli-pr/marker.print
 */
export function commentMarkerCommand(options: CommentMarkerOptions): void {
  console.log(buildCommentMarker({ type: options.type, severity: options.severity, platform: options.platform }));
}
