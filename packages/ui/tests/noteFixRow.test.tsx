import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ActivityBody } from '../src/chatActivity';

// @req FR:reactor/chat/read.activity.fix
describe('the button of a note', () => {
  it('runs its fix on one click', () => {
    const onFix = vi.fn();
    const at = '2026-03-01T10:00:00Z';
    const fix = { label: 'Fix checks', prompt: 'Fix them.' };
    render(<ActivityBody ev={{ id: 'a', ts: at, updated: at, kind: 'merge', text: 'Merge waits: x', summary: 'Merge waits: x', state: 'info', actor: 'reactor', key: 'o/r#1' }} fix={fix} onFix={onFix} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fix checks' }));
    expect(onFix).toHaveBeenCalledWith(fix);
  });
});
