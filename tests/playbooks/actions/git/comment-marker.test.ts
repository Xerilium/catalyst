import {
  MARKER_TYPES,
  buildCommentMarker,
  parseCommentMarker,
  stripCommentMarker,
  withCommentMarker,
} from '@playbooks/actions/git/comment-marker';
import { localCiComment } from '@playbooks/actions/git/merge-policy';
import { hashCommands } from '@playbooks/actions/git/pr-get-action';
import { emptyState, renderBody } from '../../../../src/pr-state/format';
import { commentMarkerCommand } from '../../../../src/cli/commands/comment-marker';

describe('comment marker', () => {
  // @req FR:pull-request-workflow/comment.format
  // @req FR:pull-request-workflow/comment.version
  // @req FR:pull-request-workflow/$comment-marker
  // @req FR:pull-request-workflow/comment.single-source
  it('builds the marker with fields in order', () => {
    expect(buildCommentMarker({ type: 'review', severity: 'blocker', platform: 'claude' })).toBe(
      '<!-- catalyst:comment v=1 type=Review severity=Blocker platform=Claude -->',
    );
    expect(buildCommentMarker({ type: 'status', platform: 'Claude' })).toBe('<!-- catalyst:comment v=1 type=Status platform=Claude -->');
  });

  // @req FR:pull-request-workflow/comment.platform
  it('falls back to platform=AI when the platform is unknown', () => {
    expect(buildCommentMarker({ type: 'reply' })).toBe('<!-- catalyst:comment v=1 type=Reply platform=AI -->');
    expect(buildCommentMarker({ type: 'reply', platform: ' !! ' })).toBe('<!-- catalyst:comment v=1 type=Reply platform=AI -->');
  });

  // @req FR:pull-request-workflow/comment.type
  it.each(MARKER_TYPES)('accepts type %s', (type) => {
    expect(buildCommentMarker({ type })).toContain(`type=${type}`);
  });

  // @req FR:pull-request-workflow/comment.type
  // @req FR:pull-request-workflow/comment.severity
  it.each([
    [{ type: 'nope' }],
    [{ type: 'review', severity: 'major' }],
    [{ type: 'status', severity: 'blocker' }],
  ])('rejects %j', (input) => {
    expect(() => buildCommentMarker(input)).toThrow();
  });

  // @req FR:pull-request-workflow/comment.parse
  it('parses a marker on the first line and round-trips', () => {
    const body = `${buildCommentMarker({ type: 'review', severity: 'should-fix', platform: 'claude' })}\n⚛️ [Catalyst][Claude] hi`;
    expect(body).toContain('type=Review severity=ShouldFix platform=Claude');
    expect(parseCommentMarker(body)).toEqual({ v: 1, type: 'Review', severity: 'ShouldFix', platform: 'Claude' });
  });

  // @req FR:pull-request-workflow/comment.parse.case
  it('reads earlier lowercase drafts', () => {
    expect(parseCommentMarker('<!-- catalyst:comment v=1 type=review severity=should-fix platform=claude -->\nx')).toEqual({
      v: 1, type: 'Review', severity: 'ShouldFix', platform: 'Claude',
    });
    expect(parseCommentMarker('<!-- catalyst:comment v=1 type=ci platform=ai -->\nx')).toEqual({ v: 1, type: 'CI', platform: 'AI' });
  });

  // @req FR:pull-request-workflow/comment.naming
  it('emits only single-word lowercase-start keys and PascalCase values', () => {
    const line = buildCommentMarker({ type: 'review', severity: 'suggestion', platform: 'GitHub Copilot' });
    const pairs = line.replace(/^<!-- catalyst:comment | -->$/g, '').split(' ').map((p) => p.split('='));
    expect(pairs.map(([k]) => k)).toEqual(['v', 'type', 'severity', 'platform']);
    for (const [k, v] of pairs) {
      expect(k).toMatch(/^[a-z][a-zA-Z0-9]*$/);
      if (k !== 'v') {
        expect(v).toMatch(/^[A-Z][A-Za-z0-9]*$/);
      }
    }
    expect(line).toContain('platform=GitHubCopilot');
  });

  // @req FR:pull-request-workflow/comment.parse.unknown
  it('ignores unknown fields and later versions still read', () => {
    expect(parseCommentMarker('<!-- catalyst:comment v=2 type=Status platform=codex extra=1 -->\nx')).toEqual({
      v: 2, type: 'Status', platform: 'Codex',
    });
  });

  // @req FR:pull-request-workflow/comment.parse
  // @req FR:pull-request-workflow/comment.legacy.unmarked
  it('ignores a marker that is not on the first line, and comments without one', () => {
    expect(parseCommentMarker('hi\n<!-- catalyst:comment v=1 type=Status platform=AI -->')).toBeUndefined();
    expect(parseCommentMarker('⚛️ [Catalyst][Claude] old comment')).toBeUndefined();
  });

  // @req FR:pull-request-workflow/comment.single-source
  it('adds a marker once', () => {
    const body = withCommentMarker('⚛️ [Catalyst][Claude] hi', { type: 'status', platform: 'claude' });
    expect(body).toBe('<!-- catalyst:comment v=1 type=Status platform=Claude -->\n⚛️ [Catalyst][Claude] hi');
    expect(withCommentMarker(body, { type: 'status', platform: 'claude' })).toBe(body);
    expect(stripCommentMarker(body)).toBe('⚛️ [Catalyst][Claude] hi');
  });

  // @req FR:cli-pr/marker.print
  it('prints the marker from the CLI command', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    commentMarkerCommand({ type: 'review', severity: 'suggestion', platform: 'claude' });
    expect(log).toHaveBeenCalledWith('<!-- catalyst:comment v=1 type=Review severity=Suggestion platform=Claude -->');
    log.mockRestore();
  });

  // @req FR:pull-request-workflow/comment.legacy.hash-commands
  it('does not count hash commands in a marked comment, and still skips prefixed ones', () => {
    expect(hashCommands('<!-- catalyst:comment v=1 type=Status platform=AI -->\nDone.\n#autopilot')).toEqual([]);
    expect(hashCommands('<!-- catalyst:comment v=1 type=Status platform=AI -->\n⚛️ [Catalyst] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('⚛️ [Catalyst] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('🤖 [AI] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('LGTM\n#autopilot')).toEqual(['autopilot']);
  });

  // @req FR:pull-request-workflow/state.agent
  it('does not count hash commands in a state comment', () => {
    const body = renderBody({ ...emptyState(), report: { summary: 'Done', detail: 'Next:\n#autopilot', at: '2026-01-01T00:00:00Z' } });
    expect(hashCommands(body)).toEqual([]);
  });

  // @req FR:pull-request-workflow/comment.legacy.pass-comments
  it('finds a pass comment after the marker line', () => {
    const sha = 'abcdef0123456789abcdef0123456789abcdef01';
    const pr = { author: 'me', viewer: 'me', headSha: sha, headAt: '' };
    const comment = (body: string) => [{ login: 'me', body, at: '2026-01-01T00:00:00Z', url: 'u1' }];
    expect(localCiComment(comment(`<!-- catalyst:comment v=1 type=CI platform=AI -->\n🤖 [AI] local CI passed for ${sha}`), pr)).toBe('u1');
    expect(localCiComment(comment(`🤖 [AI] local CI passed for ${sha}`), pr)).toBe('u1');
  });

  // @req FR:pull-request-workflow/comment.pass-prefix
  // @req FR:pull-request-workflow/comment.prefix
  it('finds a pass comment under the Catalyst or Reactor prefix, and the earlier AI prefix', () => {
    const sha = 'abcdef0123456789abcdef0123456789abcdef01';
    const pr = { author: 'me', viewer: 'me', headSha: sha, headAt: '' };
    const found = (body: string) => localCiComment([{ login: 'me', body, at: '2026-01-01T00:00:00Z', url: 'u1' }], pr);
    expect(found(`⚛️ [Catalyst] local CI passed for ${sha}`)).toBe('u1');
    expect(found(`⚛️ [Catalyst][Reactor] local CI passed for ${sha}`)).toBe('u1');
    expect(found(`⚛️ [Reactor] local CI passed for ${sha}`)).toBe('u1');
    expect(found(`local CI passed for ${sha}`)).toBe('');
    expect(hashCommands('⚛️ [Reactor] Done.\n#autopilot')).toEqual([]);
    expect(hashCommands('⚛️ [Catalyst][Reactor] Done.\n#autopilot')).toEqual([]);
  });

  // @req FR:pull-request-workflow/comment.parse.fields
  it('reads the earlier field names kind and by', () => {
    expect(parseCommentMarker('<!-- catalyst:comment v=1 kind=Review severity=Blocker by=Claude -->\nx')).toEqual({
      v: 1, type: 'Review', severity: 'Blocker', platform: 'Claude',
    });
  });
});

describe('Catalyst comment posters in playbooks', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const dir = path.join(__dirname, '../../../../src/resources/playbooks');
  const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

  // @req FR:pull-request-workflow/comment.single-source
  it.each(['merge-pull-request.yaml', 'retarget-pull-requests.yaml', 'update-pull-request.yaml'])(
    '%s sets a type on every comment it posts',
    (file) => {
      const text = read(file);
      const posts = text.match(/github-pr-(?:comment|reply):/g) ?? [];
      expect(posts.length).toBeGreaterThan(0);
      expect((text.match(/^\s+type: (?:status|reply)$/gm) ?? []).length).toBe(posts.length);
    },
  );

  // @req FR:pull-request-workflow/review.post.marker
  it('review-pull-request builds markers with the pr marker command, never by hand', () => {
    const text = read('review-pull-request.md');
    expect(text).toContain('npx catalyst pr marker');
    expect(text).not.toContain('<!-- catalyst:comment');
  });

  // @req FR:pull-request-workflow/update.execute.reply.marker
  it('update-pull-request builds markers with pr marker or pr comment, never by hand', () => {
    const text = read('update-pull-request.md');
    expect(text).toContain('npx catalyst pr marker');
    expect(text).toContain('npx catalyst pr comment');
    expect(text).not.toContain('<!-- catalyst:comment');
  });

  // @req FR:pull-request-workflow/loop.pass.post
  it('loop-pull-request posts the pass comment with pr comment under the Catalyst prefix', () => {
    const text = read('loop-pull-request.md');
    expect(text).toContain('npx catalyst pr comment {pr-number} --type loop');
    expect(text).toContain('⚛️ [Catalyst] pr-loop passed');
    expect(text).not.toContain('<!-- catalyst:comment');
  });
});

describe('PR dependency playbooks', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const dir = path.join(__dirname, '../../../../src/resources');
  const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

  // @req FR:cli-pr/block.set
  // @req FR:cli-pr/block.comment
  it('block-pull-request sets blockedBy and says so in a comment', () => {
    const text = read('playbooks/block-pull-request.yaml');
    expect(text).toContain('github-pr-edit:');
    expect(text).toContain('blockedBy:');
    expect(text).toContain('github-pr-comment:');
  });

  // @req FR:cli-pr/block.@playbook
  it('pr block wraps block-pull-request with the PR number once', () => {
    const text = read('cli-commands/pr/block.yaml');
    expect(text).toContain('playbook: block-pull-request');
    expect((text.match(/- number: pr-number/g) ?? []).length).toBe(1);
  });

  // @req FR:cli-pr/comment.@playbook
  // @req FR:cli-pr/comment.post
  it('pr comment posts through github-pr-comment with a marker type', () => {
    const text = read('cli-commands/pr/comment.yaml');
    expect(text).toContain('github-pr-comment:');
    expect(text).toMatch(/type: .*Status/);
  });

  // @req FR:pull-request-workflow/review.post.dependency
  it('review-pull-request sets a dependency only when a blocker is found', () => {
    const text = read('playbooks/review-pull-request.md');
    expect(text).toContain('npx catalyst pr block');
    expect(text).toMatch(/Never set it speculatively/);
  });

  // @req FR:pull-request-workflow/update.execute.reply.dependency
  it('update-pull-request sets a dependency only when a blocker is found', () => {
    const text = read('playbooks/update-pull-request.md');
    expect(text).toContain('npx catalyst pr block');
    expect(text).toMatch(/Never set it speculatively/);
  });
});
