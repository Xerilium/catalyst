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
      '<!-- catalyst:comment v=1 kind=Review severity=Blocker by=Claude -->',
    );
    expect(buildCommentMarker({ kind: 'status', by: 'Claude' })).toBe('<!-- catalyst:comment v=1 kind=Status by=Claude -->');
  });

  it('falls back to by=AI when the platform is unknown', () => {
    expect(buildCommentMarker({ kind: 'reply' })).toBe('<!-- catalyst:comment v=1 kind=Reply by=AI -->');
    expect(buildCommentMarker({ kind: 'reply', by: ' !! ' })).toBe('<!-- catalyst:comment v=1 kind=Reply by=AI -->');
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
    expect(body).toContain('kind=Review severity=ShouldFix by=Claude');
    expect(parseCommentMarker(body)).toEqual({ v: 1, kind: 'Review', severity: 'ShouldFix', by: 'Claude' });
  });

  // @req FR:pull-request-workflow/marker.version
  it('reads earlier lowercase drafts', () => {
    expect(parseCommentMarker('<!-- catalyst:comment v=1 kind=review severity=should-fix by=claude -->\nx')).toEqual({
      v: 1, kind: 'Review', severity: 'ShouldFix', by: 'Claude',
    });
    expect(parseCommentMarker('<!-- catalyst:comment v=1 kind=ci by=ai -->\nx')).toEqual({ v: 1, kind: 'CI', by: 'AI' });
  });

  // @req FR:pull-request-workflow/marker.naming
  it('emits only single-word lowercase-start keys and PascalCase values', () => {
    const line = buildCommentMarker({ kind: 'review', severity: 'suggestion', by: 'GitHub Copilot' });
    const pairs = line.replace(/^<!-- catalyst:comment | -->$/g, '').split(' ').map((p) => p.split('='));
    expect(pairs.map(([k]) => k)).toEqual(['v', 'kind', 'severity', 'by']);
    for (const [k, v] of pairs) {
      expect(k).toMatch(/^[a-z][a-zA-Z0-9]*$/);
      if (k !== 'v') {
        expect(v).toMatch(/^[A-Z][A-Za-z0-9]*$/);
      }
    }
    expect(line).toContain('by=GitHubCopilot');
  });

  it('ignores unknown fields and later versions still read', () => {
    expect(parseCommentMarker('<!-- catalyst:comment v=2 kind=Status by=codex extra=1 -->\nx')).toEqual({
      v: 2, kind: 'Status', by: 'Codex',
    });
  });

  it('ignores a marker that is not on the first line, and comments without one', () => {
    expect(parseCommentMarker('hi\n<!-- catalyst:comment v=1 kind=Status by=AI -->')).toBeUndefined();
    expect(parseCommentMarker('⚛️ [Catalyst][Claude] old comment')).toBeUndefined();
  });

  it('adds a marker once', () => {
    const body = withCommentMarker('⚛️ [Catalyst][Claude] hi', { kind: 'status', by: 'claude' });
    expect(body).toBe('<!-- catalyst:comment v=1 kind=Status by=Claude -->\n⚛️ [Catalyst][Claude] hi');
    expect(withCommentMarker(body, { kind: 'status', by: 'claude' })).toBe(body);
    expect(stripCommentMarker(body)).toBe('⚛️ [Catalyst][Claude] hi');
  });

  // @req FR:pull-request-workflow/marker.@cli
  it('prints the marker from the CLI command', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    commentMarkerCommand({ kind: 'review', severity: 'suggestion', by: 'claude' });
    expect(log).toHaveBeenCalledWith('<!-- catalyst:comment v=1 kind=Review severity=Suggestion by=Claude -->');
    log.mockRestore();
  });

  // @req FR:pull-request-workflow/marker.legacy.hash-commands
  it('does not count hash commands in a marked comment, and still skips prefixed ones', () => {
    expect(hashCommands('<!-- catalyst:comment v=1 kind=Status by=AI -->\nDone.\n#autopilot')).toEqual([]);
    expect(hashCommands('<!-- catalyst:comment v=1 kind=Status by=AI -->\n⚛️ [Catalyst] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('⚛️ [Catalyst] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('🤖 [AI] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('LGTM\n#autopilot')).toEqual(['autopilot']);
  });

  // @req FR:pull-request-workflow/marker.legacy.pass-comments
  it('finds a pass comment after the marker line', () => {
    const sha = 'abcdef0123456789abcdef0123456789abcdef01';
    const pr = { author: 'me', viewer: 'me', headSha: sha, headAt: '' };
    const comment = (body: string) => [{ login: 'me', body, at: '2026-01-01T00:00:00Z', url: 'u1' }];
    expect(localCiComment(comment(`<!-- catalyst:comment v=1 kind=CI by=AI -->\n🤖 [AI] local CI passed for ${sha}`), pr)).toBe('u1');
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

// @req FR:pull-request-workflow/dependency.set
// @req FR:pull-request-workflow/dependency.@playbook
describe('PR dependency playbooks', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const dir = path.join(__dirname, '../../../../src/resources/playbooks');
  const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

  it('block-pull-request reuses github-pr-edit with blockedBy', () => {
    const text = read('block-pull-request.yaml');
    expect(text).toContain('github-pr-edit:');
    expect(text).toContain('blockedBy:');
  });

  it.each(['review-pull-request.md', 'update-pull-request.md'])('%s sets a dependency only when a blocker is found', (file) => {
    const text = read(file);
    expect(text).toContain('npx catalyst run block-pull-request');
    expect(text).toMatch(/Never set it speculatively/);
  });
});
