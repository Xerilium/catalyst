/**
 * Tests that the UI consistency action is wired into builders and reviewers.
 */

import * as fs from 'fs';
import * as path from 'path';

const RES = path.resolve(__dirname, '../../../src/resources');
const read = (p: string): string => fs.readFileSync(path.join(RES, p), 'utf-8');
const ACTION = 'playbooks/actions/ui-consistency.md';

describe('ui-consistency action', () => {
  // @req FR:feature-workflow/workflow.ui
  it('exists, with a build mode, a review mode, and the ui check rules', () => {
    const action = read(ACTION);
    expect(action).toContain('`mode`');
    expect(action).toContain('mode: build');
    expect(action).toContain('mode: review');
    expect(action).toContain('catalyst check --rules "ui.*"');
  });

  // @req FR:feature-workflow/workflow.ui.timing
  it('runs in feature code before writing UI and in feature complete before the pull request', () => {
    expect(read('playbooks/actions/feature-code.md')).toContain('ui-consistency.md');
    expect(read('playbooks/actions/feature-complete.md')).toContain('ui-consistency.md');
  });

  // @req FR:pull-request-workflow/review.analyze.ui
  // @req FR:pull-request-workflow/review.analyze.ui.blocker
  it('is a review dimension of the pull request review, with blockers', () => {
    const review = read('playbooks/review-pull-request.md');
    expect(review).toContain('#### UI consistency');
    expect(review).toContain('ui-consistency.md');
    expect(review).toMatch(/Blockers?/);
  });
});

describe('agent instructions', () => {
  // @req FR:agents/engineer/agent.reuse
  // @req FR:agents/engineer/agent.reuse.inventory
  // @req FR:agents/engineer/agent.reuse.check
  // @req FR:agents/engineer/agent.reuse.new
  it('tell the engineer to reuse shared components, read the table, and run the ui checks', () => {
    const engineer = read('ai-plugin/agents/engineer.md');
    expect(engineer).toContain('canonical components table');
    expect(engineer).toContain('npx catalyst check');
    expect(engineer).toContain('`creative-director`');
  });

  // @req FR:agents/creative-director/agent.consistency
  // @req FR:agents/creative-director/agent.consistency.inventory
  // @req FR:agents/creative-director/agent.consistency.review
  // @req FR:agents/creative-director/agent.consistency.guard
  it('tell the creative director to keep the table, review drift, and update the guard', () => {
    const cd = read('ai-plugin/agents/creative-director.md');
    expect(cd).toContain('canonical components table');
    expect(cd).toContain('ui-consistency.md');
    expect(cd).toContain('check.canonical');
  });

  // @req FR:agents/architect/agent.reuse
  it('tell the architect to reject a second build of a shared component', () => {
    expect(read('ai-plugin/agents/architect.md')).toContain('reject a second build');
  });
});
