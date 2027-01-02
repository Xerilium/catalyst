import { afterEach, describe, expect, it, vi } from 'vitest';

/** A canvas that draws the same box for each glyph in `boxes`, and a distinct picture for any other text. */
function fakeCanvas(boxes: string[]) {
  let last = '';
  const ctx = {
    canvas: { width: 0, height: 0 }, font: '', textBaseline: '',
    clearRect: () => undefined,
    fillText: (s: string) => { last = boxes.includes(s) ? 'box' : s; },
    getImageData: () => ({ data: Uint8ClampedArray.from([...last].map((c) => c.charCodeAt(0) % 256)) }),
  };
  return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
}

afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); });

describe('emoji the system font can draw', () => {
  /** @req FR:reactor/board-page/settings.repos.icon.emoji.drawable */
  it('hides an emoji that draws the same empty box as an unassigned code point', async () => {
    fakeCanvas(['\u{10FFFD}', '🫫']);
    const { canDraw } = await import('../src/emojis');
    expect(canDraw('😀')).toBe(true);
    expect(canDraw('🫫')).toBe(false);
  });
  /** @req FR:reactor/board-page/settings.repos.icon.emoji.drawable */
  it('keeps every emoji when there is no canvas', async () => {
    const { canDraw } = await import('../src/emojis');
    expect(canDraw('🫫')).toBe(true);
  });
});
