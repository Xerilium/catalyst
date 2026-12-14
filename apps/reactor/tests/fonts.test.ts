import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FONTS, loadFonts } from '../src/renderer/fonts';

describe('fonts', () => {
  // @req FR:reactor/app/host.fonts
  it('bundles Inter and Space Grotesk as data: files', () => {
    expect(FONTS.map((f) => f.family)).toEqual(['Inter', 'Space Grotesk']);
    for (const f of FONTS) expect(f.src.startsWith('data:font/woff2;base64,')).toBe(true);
  });
  // @req FR:reactor/app/host.fonts
  it('adds each font to the document and survives a font that fails', async () => {
    const added: string[] = [];
    class Face { constructor(public family: string) {} async load() { if (this.family === 'Inter') throw new Error('x'); return this; } }
    await loadFonts({ add: (f) => added.push((f as Face).family) }, Face as never);
    expect(added).toEqual(['Space Grotesk']);
  });
  // @req FR:reactor/app/host.fonts
  it('sets the families through Genesis values', () => {
    const css = readFileSync(new URL('../src/renderer/shell.css', import.meta.url), 'utf8');
    expect(css).toMatch(/--gen-type-family: 'Inter'/);
    expect(css).toMatch(/--gen-type-title2-family: 'Space Grotesk'/);
  });
});
