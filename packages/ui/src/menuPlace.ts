type Side = 'before-top' | 'before-bottom' | 'after-bottom' | 'above-end' | 'above-start' | 'below-start';
interface Place { position: 'below' | 'after'; align: 'start' | 'end'; overflowBoundary?: HTMLElement; flipBoundary?: HTMLElement; fallbackPositions: Side[]; autoSize: false }

/**
 * The placement of a menu or submenu that must stay in the board column. The browser pane is a native view above the window, so a popover
 * that crosses the column edge hides behind it. The column is both the flip and the overflow boundary, so a submenu that would cross the
 * edge opens on the other side, and a menu shifts back inside.
 * @req FR:reactor/board-page/act.select.pane
 */
export function menuPlace(column: HTMLElement | null | undefined, position: 'below' | 'after', align: 'start' | 'end'): Place {
  const boundary = column ?? undefined;
  return {
    position,
    align,
    overflowBoundary: boundary,
    flipBoundary: boundary,
    fallbackPositions: position === 'after' ? ['before-top', 'after-bottom', 'before-bottom'] : ['above-end', 'below-start', 'above-start'],
    autoSize: false,
  };
}
