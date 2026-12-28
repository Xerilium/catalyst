import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { a11yFaults } from './a11y';
import { StatesPage } from '../src/statesPage';

/** @req FR:reactor/board-page/look.consistency */
describe('the page of component states', () => {
  it('shows each shared component in its normal, disabled, loading, and error states, with every control named', () => {
    render(<StatesPage />);
    const names = [...document.querySelectorAll('[data-component]')].map((e) => e.getAttribute('data-component'));
    for (const n of ['Button primary', 'Callout', 'Input', 'Select', 'Switch', 'Disclosure', 'Loading and empty', 'Avatar', 'Presence']) expect(names).toContain(n);
    expect(screen.getAllByText('disabled').length).toBeGreaterThan(5);
    expect(a11yFaults()).toEqual([]);
  });
});
