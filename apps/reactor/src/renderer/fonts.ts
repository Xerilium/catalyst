import interUrl from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline';
import grotesk from '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2?inline';

/** The fonts the shell bundles as `data:` files, so the page loads nothing from the network. */
export const FONTS = [
  { family: 'Inter', src: interUrl },
  { family: 'Space Grotesk', src: grotesk },
] as const;

type FontSetLike = { add(face: unknown): unknown };
type FaceCtor = new (family: string, source: string, descriptors: { weight: string; display: string }) => { load(): Promise<unknown> };

/**
 * Adds the bundled fonts to the document. A font that fails to load leaves the Genesis fallback in place.
 * @req FR:reactor/app/host.fonts
 */
export async function loadFonts(set: FontSetLike = document.fonts, Face: FaceCtor = FontFace as unknown as FaceCtor): Promise<void> {
  await Promise.all(FONTS.map(async ({ family, src }) => {
    try {
      const face = new Face(family, `url(${src}) format('woff2')`, { weight: '100 900', display: 'swap' });
      await face.load();
      set.add(face);
    } catch { /* keep the fallback */ }
  }));
}
