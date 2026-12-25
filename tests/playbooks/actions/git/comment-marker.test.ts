// @req FR:pull-request-workflow/marker.format
// @req FR:pull-request-workflow/marker.version
// @req FR:pull-request-workflow/marker.kind
// @req FR:pull-request-workflow/marker.severity
// @req FR:pull-request-workflow/marker.by
// @req FR:pull-request-workflow/marker.single-source
// @req FR:pull-request-workflow/marker.parse
// @req FR:pull-request-workflow/marker.legacy

import {
  MARKER_KINDS,
  buildCommentMarker,
  parseCommentMarker,
  stripCommentMarker,
  withCommentMarker,
} from '@playbooks/actions/git/comment-marker';
import { localCiComment } from '@playbooks/actions/git/merge-policy';
import { hashCommands } from '@playbooks/actions/git/pr-get-action';
import { commentMarkerCommand } from '../../../../src/cli/commands/comment-marker';

describe('comment marker', () => {
  it('builds the marker with fields in order', () => {
    expect(buildCommentMarker({ kind: 'review', severity: 'blocker', by: 'claude' })).toBe(
      '<!-- catalyst:comment v=1 kind=review severity=blocker by=claude -->',
    );
    expect(buildCommentMarker({ kind: 'status', by: 'Claude' })).toBe('<!-- catalyst:comment v=1 kind=status by=claude -->');
  });

  it('falls back to by=ai when the platform is unknown', () => {
    expect(buildCommentMarker({ kind: 'reply' })).toBe('<!-- catalyst:comment v=1 kind=reply by=ai -->');
    expect(buildCommentMarker({ kind: 'reply', by: ' !! ' })).toBe('<!-- catalyst:comment v=1 kind=reply by=ai -->');
  });

  it.each(MARKER_KINDS)('accepts kind %s', (kind) => {
    expect(buildCommentMarker({ kind })).toContain(`kind=${kind}`);
  });

  it.each([
    [{ kind: 'nope' }],
    [{ kind: 'review', severity: 'major' }],
    [{ kind: 'status', severity: 'blocker' }],
  ])('rejects %j', (input) => {
    expect(() => buildCommentMarker(input)).toThrow();
  });

  it('parses a marker on the first line and round-trips', () => {
    const body = `${buildCommentMarker({ kind: 'review', severity: 'should-fix', by: 'claude' })}\n⚛️ [Catalyst][Claude] hi`;
    expect(parseCommentMarker(body)).toEqual({ v: 1, kind: 'review', severity: 'should-fix', by: 'claude' });
  });

  it('ignores unknown fields and later versions still read', () => {
    expect(parseCommentMarker('<!-- catalyst:comment v=2 kind=status by=codex extra=1 -->\nx')).toEqual({
      v: 2, kind: 'status', by: 'codex',
    });
  });

  it('ignores a marker that is not on the first line, and comments without one', () => {
    expect(parseCommentMarker('hi\n<!-- catalyst:comment v=1 kind=status by=ai -->')).toBeUndefined();
    expect(parseCommentMarker('⚛️ [Catalyst][Claude] old comment')).toBeUndefined();
  });

  it('adds a marker once', () => {
    const body = withCommentMarker('⚛️ [Catalyst][Claude] hi', { kind: 'status', by: 'claude' });
    expect(body).toBe('<!-- catalyst:comment v=1 kind=status by=claude -->\n⚛️ [Catalyst][Claude] hi');
    expect(withCommentMarker(body, { kind: 'status', by: 'claude' })).toBe(body);
    expect(stripCommentMarker(body)).toBe('⚛️ [Catalyst][Claude] hi');
  });

  // @req FR:pull-request-workflow/marker.@cli
  it('prints the marker from the CLI command', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    commentMarkerCommand({ kind: 'review', severity: 'suggestion', by: 'claude' });
    expect(log).toHaveBeenCalledWith('<!-- catalyst:comment v=1 kind=review severity=suggestion by=claude -->');
    log.mockRestore();
  });

  // @req FR:pull-request-workflow/marker.legacy.hash-commands
  it('does not count hash commands in a marked comment, and still skips prefixed ones', () => {
    expect(hashCommands('<!-- catalyst:comment v=1 kind=status by=ai -->\nDone.\n#autopilot')).toEqual([]);
    expect(hashCommands('<!-- catalyst:comment v=1 kind=status by=ai -->\n⚛️ [Catalyst] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('⚛️ [Catalyst] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('🤖 [AI] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('LGTM\n#autopilot')).toEqual(['autopilot']);
  });

  // @req FR:pull-request-workflow/marker.legacy.pass-comments
  it('finds a pass comment after the marker line', () => {
    const sha = 'abcdef0123456789abcdef0123456789abcdef01';
    const pr = { author: 'me', viewer: 'me', headSha: sha, headAt: '' };
    const comment = (body: string) => [{ login: 'me', body, at: '2026-01-01T00:00:00Z', url: 'u1' }];
    expect(localCiComment(comment(`<!-- catalyst:comment v=1 kind=ci by=ai -->\n🤖 [AI] local CI passed for ${sha}`), pr)).toBe('u1');
    expect(localCiComment(comment(`🤖 [AI] local CI passed for ${sha}`), pr)).toBe('u1');
  });
});

// @req FR:pull-request-workflow/marker.single-source.playbooks
describe('Catalyst comment posters in playbooks', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const dir = path.join(__dirname, '../../../../src/resources/playbooks');
  const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

  it.each(['merge-pull-request.yaml', 'retarget-pull-requests.yaml', 'update-pull-request.yaml'])(
    '%s sets a kind on every comment it posts',
    (file) => {
      const text = read(file);
      const posts = text.match(/github-pr-(?:comment|reply):/g) ?? [];
      expect(posts.length).toBeGreaterThan(0);
      expect((text.match(/^\s+kind: (?:status|reply)$/gm) ?? []).length).toBe(posts.length);
    },
  );

  it.each(['review-pull-request.md', 'update-pull-request.md', 'loop-pull-request.md'])(
    '%s builds markers with the comment-marker command, never by hand',
    (file) => {
      const text = read(file);
      expect(text).toContain('npx catalyst comment-marker');
      expect(text).not.toContain('<!-- catalyst:comment');
    },
  );
});
