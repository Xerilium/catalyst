/**
 * Plain text for the owner: no emoji, shortcodes, bot tags, or markdown marks.
 * @req FR:reactor/decisions/text.clean
 */
export function cleanText(s: string | undefined): string {
  return (s ?? '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/:[a-z0-9_+-]+:/gi, '')
    .replace(/\[(?:Claude|AI|Catalyst|Bot)[^\]]*\]/gi, '')
    .replace(/[`*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
