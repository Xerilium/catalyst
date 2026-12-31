/** Suggestions from GitHub facts, under Suggested tasks of Needs decision. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Suggestion } from '@xerilium/catalyst-queue/suggestions';
import { board, host, show } from './queueRig';
import './setup';

const review: Suggestion = { id: 'review:acme/app#1', type: 'review', repo: 'acme/app', number: 1, url: 'https://github.com/acme/app/pull/1#pullrequestreview-9', facts: 'x' };
const overdue: Suggestion = { id: 'milestone-overdue:acme/app:2', type: 'overdue', repo: 'acme/app', url: 'https://github.com/acme/app/milestone/2', milestone: 'v1', dueOn: '2026-12-01', facts: 'x' };
const order: Suggestion = { id: 'milestone-order:acme/app:3', type: 'order', repo: 'acme/app', url: 'https://github.com/acme/app/milestone/3', milestone: 'v3', dueOn: '2027-01-02', other: 'v2', otherDueOn: '2027-02-03', facts: 'x' };
const undated: Suggestion = { id: 'milestone-undated:acme/app:4', type: 'undated', repo: 'acme/app', url: 'https://github.com/acme/app/milestone/4', milestone: 'v4', facts: 'x' };

const setup = async (items: Suggestion[]) => {
  let now = items;
  const dismissSuggestion = vi.fn(async (id: string) => { now = now.filter((s) => s.id !== id); });
  const post = vi.fn(async () => ({}));
  const publish = vi.fn();
  const hh = await show(host(board, { suggestions: async () => now, dismissSuggestion, post, focus: { publish, onCommand: () => () => undefined }, state: async () => ({ open: { decision: true } }) as never }));
  await screen.findAllByTestId('suggestion', {}, { timeout: 3000 });
  return { ...hh, dismissSuggestion, post, publish, user: userEvent.setup() };
};
const rows = () => screen.getAllByTestId('suggestion');

describe('suggestions from GitHub facts', () => {
  // @req FR:reactor/followups/facts.show
  it('names the repo, the milestone, and the dates, under Suggested tasks', async () => {
    await setup([overdue, order, undated]);
    const text = rows().map((r) => r.textContent).join('\n');
    expect(text).toContain('Milestone v1 is past due (Dec 1, 2026) and has open PRs');
    expect(text).toContain('Milestone v3 is due Jan 2, 2027, before v2 (Feb 3, 2027)');
    expect(text).toContain('Milestone v4 has open PRs and no due date');
    expect(text).toContain('acme/app');
    expect(screen.getByRole('button', { name: /Suggested tasks/ })).toBeInTheDocument();
  });

  // @req FR:reactor/followups/facts.show
  it('links to the milestone on GitHub and changes nothing', async () => {
    const { h, post, user } = await setup([overdue]);
    await user.click(within(rows()[0]!).getByRole('link', { name: 'Open milestone' }));
    expect(h.open).toHaveBeenLastCalledWith(overdue.url);
    expect(post).not.toHaveBeenCalled();
    expect(h.act).not.toHaveBeenCalled();
  });

  // @req FR:reactor/followups/facts.review
  // @req FR:reactor/followups/facts.review.open
  it('opens a PR at its pending review, with Dismiss and no Start', async () => {
    const { h, user } = await setup([review]);
    expect(rows()[0]).toHaveTextContent('Submit or discard your review');
    expect(rows()[0]).toHaveTextContent('app 1');
    expect(within(rows()[0]!).queryByRole('button', { name: /start|submit|discard$/i })).toBeNull();
    await user.click(within(rows()[0]!).getByRole('link', { name: 'Open review' }));
    expect(h.open).toHaveBeenLastCalledWith(review.url);
  });

  // @req FR:reactor/followups/facts.dismiss
  it('leaves on Dismiss', async () => {
    const { dismissSuggestion, user } = await setup([review, overdue]);
    await user.click(within(rows()[0]!).getByRole('button', { name: 'Dismiss' }));
    expect(dismissSuggestion).toHaveBeenCalledWith(review.id);
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  // @req FR:reactor/followups/facts.review.private
  // @req FR:reactor/followups/facts.show.focus
  it('keeps them out of Focus, so no agent sees them', async () => {
    const { publish, user } = await setup([review]);
    await user.click(screen.getAllByRole('button', { name: /^Focus/ })[0]!);
    await waitFor(() => expect(screen.queryByTestId('suggestion')).toBeNull());
    expect(JSON.stringify(publish.mock.calls)).not.toContain('Submit or discard');
    expect(JSON.stringify(publish.mock.calls)).not.toContain('pullrequestreview');
  });
});
