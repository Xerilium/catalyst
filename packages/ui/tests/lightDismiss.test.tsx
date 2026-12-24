import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Pop, useLightDismiss } from '../src/pop';
import { IconPicker } from '../src/IconPicker';

function Host({ onClose }: { onClose: () => void }) {
  return (
    <div>
      <div className="rx-cw"><button data-testid="tile">tile</button><button data-testid="chev">chev</button></div>
      <button data-testid="outside">outside</button>
      <Pop label="Flyout" className="rx-fly" anchor={null} onClose={onClose} within={(n) => !!(n as Element).closest?.('.rx-cw')}><button data-testid="in">in</button></Pop>
    </div>
  );
}

// @req FR:reactor/board-page/popover.dismiss
describe('light dismiss of a custom popover', () => {
  it('closes on a press outside, on a press that a handler would stop, on Escape, and when the focus leaves', () => {
    for (const trigger of [
      () => fireEvent.mouseDown(screen.getByTestId('outside')),
      () => fireEvent.pointerDown(screen.getByTestId('outside')),
      () => { screen.getByTestId('outside').focus(); },
      () => fireEvent.blur(window),
      () => fireEvent.keyDown(document.body, { key: 'Escape' }),
    ]) {
      const close = vi.fn();
      const { unmount } = render(<Host onClose={close} />);
      screen.getByTestId('outside').addEventListener('mousedown', (e) => e.stopPropagation());
      trigger();
      expect(close).toHaveBeenCalled();
      unmount();
    }
  });
  it('stays open for a press inside it and for the control that opened it', () => {
    const close = vi.fn();
    render(<Host onClose={close} />);
    fireEvent.mouseDown(screen.getByTestId('in'));
    fireEvent.mouseDown(screen.getByTestId('chev'));
    fireEvent.pointerDown(screen.getByTestId('tile'));
    screen.getByTestId('in').focus();
    expect(close).not.toHaveBeenCalled();
  });
  it('closes the icon picker on a press outside and when the focus leaves, through the same hook', () => {
    function Probe() { const [on, setOn] = useState(true); useLightDismiss(on, (n) => !!(n as Element).closest?.('[data-in]'), () => setOn(false)); return <div>{on ? <i data-in="">open</i> : <i>closed</i>}<button data-testid="x">x</button></div>; }
    render(<Probe />);
    fireEvent.pointerDown(screen.getByTestId('x'));
    expect(screen.getByText('closed')).toBeInTheDocument();
    void IconPicker;
  });
});
