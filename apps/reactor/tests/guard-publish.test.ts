import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPublish } from '../src/host/driver/publish';
import { GUARD_NOTE, hookSource } from '../src/host/driver/guard';
import { decide } from '../src/host/chat/guard';

const files: Record<string, string> = { 'ok.md': '⚛️ [Catalyst][AI] Fixed.', 'bad.md': 'Fixed.', 'review.json': JSON.stringify({ event: 'COMMENT', body: '⚛️ [Catalyst][AI] x', comments: [{ path: 'a', body: 'no prefix' }] }) };
const check = (c: string, ownPr = true) => checkPublish(c, { read: (f) => files[f], owner: 'octo', ownPr });

describe('what a run publishes on GitHub', () => {
  // @req FR:reactor/sweep-driver/switch.publish
  it.each([
    'gh pr comment 4 --body "Fixed it."',
    "gh issue comment 4 -b 'Fixed it.'",
    'gh pr comment 4 -R o/r --body="Fixed it."',
    'gh pr review 4 --comment --body "Looks fine."',
    'gh pr close 4 --comment "Old."',
    'gh pr comment 4 --body "$BODY"',
    'gh pr comment 4 --body-file bad.md',
    'gh pr comment 4 --body-file missing.md',
    "cd x && gh pr comment 4 --body \"$(cat <<'EOF'\nFixed it.\nEOF\n)\"",
    "gh pr comment 4 --body-file - <<'EOF'\nFixed it.\nEOF",
    'gh api repos/o/r/pulls/4/comments/9/replies -f body="Done."',
    'gh api -X POST repos/o/r/issues/4/comments -F body=@bad.md',
    'gh api repos/o/r/pulls/4/reviews --input review.json',
    'gh api graphql -f query=\'mutation($t:ID!,$b:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$t,body:$b}){comment{id}}}\' -f t=x -f b="Done."',
    'bash -c "gh pr comment 4 --body Done"',
  ])('is refused with no AI prefix: %s', (c) => {
    expect(check(c)).toMatch(/MUST start with "🤖 \[AI\]"|cannot read/);
  });

  // @req FR:reactor/sweep-driver/switch.publish
  it.each([
    'gh pr comment 4 --body "🤖 [AI] Fixed it."',
    "gh pr comment 4 --body '⚛️ [Catalyst][AI] Fixed it.'",
    'gh pr comment 4 --body-file ok.md',
    "gh pr comment 4 --body \"$(cat <<'EOF'\n<!-- catalyst:context -->\n🤖 [AI] It's fixed.\nEOF\n)\"",
    'gh api graphql -f query=\'mutation($b:String!){addComment(input:{subjectId:"x",body:$b}){clientMutationId}}\' -f b="🤖 [AI] Done."',
    'gh api repos/o/r/pulls/4/comments --jq ".[].body"',
    'gh api -X GET repos/o/r/issues/4/comments -f per_page=100',
    'gh pr view 4 --json comments',
    'grep -n "gh pr comment 4 --body x" notes.md',
    "cat > a.md <<'EOF'\ngh pr comment 4 --body x\nEOF",
  ])('is allowed: %s', (c) => {
    expect(check(c)).toBeUndefined();
  });

  // @req FR:reactor/sweep-driver/switch.publish.owner
  it('never mentions the owner, and posts no re-review status on a PR of the owner', () => {
    expect(check('gh pr comment 4 --body "🤖 [AI] @Octo done."')).toMatch(/MUST NOT mention the owner/);
    expect(check('gh pr comment 4 --body "🤖 [AI] @octocat done."')).toBeUndefined();
    const ask = 'gh pr comment 4 --body "🤖 [AI] Spec threads are addressed. Ready for re-review."';
    expect(check(ask)).toMatch(/nobody to ask/);
    expect(check(ask, false)).toBeUndefined();
  });

  // @req FR:reactor/sweep-driver/switch.publish
  it('is checked by the hook of a run and by a chat, and the run is told first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-'));
    try {
      writeFileSync(join(dir, 'guard.cjs'), hookSource());
      const run = (command: string) => { try { execFileSync(process.execPath, [join(dir, 'guard.cjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }), env: { REACTOR_DIR: dir, REACTOR_OWNER: 'octo', REACTOR_OWN_PR: '1' }, stdio: ['pipe', 'pipe', 'pipe'] }); return 0; } catch (e) { return (e as { status: number }).status; } };
      writeFileSync(join(dir, 'c.md'), '🤖 [AI] Fine.');
      expect(run('gh pr comment 4 --body-file c.md')).toBe(0);
      expect(run('gh pr comment 4 --body "🤖 [AI] @octo done."')).toBe(2);
      expect(run('gh pr comment 4 --body "done"')).toBe(2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    expect(decide('Bash', { command: 'gh pr comment 4 --body "done"' }, { plan: false, scripts: () => undefined, started: new Set() })).toMatch(/🤖 \[AI\]/);
    expect(GUARD_NOTE).toContain('🤖 [AI]');
  });
});
