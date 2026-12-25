/**
 * Comment-marker command: print the marker line for a Catalyst-posted comment.
 * @req FR:pull-request-workflow/marker.@cli
 * @req FR:pull-request-workflow/marker.single-source.playbooks
 */

import type { CommentMarkerOptions } from '../types';
import { buildCommentMarker } from '../../playbooks/actions/git/comment-marker';

/** Print the marker line for the given kind, severity and platform */
export function commentMarkerCommand(options: CommentMarkerOptions): void {
  console.log(buildCommentMarker({ kind: options.kind, severity: options.severity, by: options.by }));
}
