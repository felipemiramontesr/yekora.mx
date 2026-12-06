/**
 * Meta descriptions of the storefront (FC 091 T1.1 M): every indexable page carries one of
 * 70 to 160 characters, so a search result always shows a whole summary of the page.
 *
 * Page descriptions are written by the team (`messages/*.json`, `seo.descriptions`). Product
 * descriptions are the client's own text, so they are fitted here instead: a long one is cut at
 * a word, a short one is completed with the fixed sentence GrayMan approved (chat, 2026-12-05).
 *
 * @module
 */
import { getMessages, type Locale } from '@/app/i18n';

/** Fewest characters a meta description may have (FC 091 T1.1 M). */
const META_DESCRIPTION_MIN = 70;

/** Most characters a meta description may have (FC 091 T1.1 M). */
const META_DESCRIPTION_MAX = 160;

const ELLIPSIS = '…';

/**
 * Length as a reader counts it: code points, so «Ē» or an emoji count once.
 *
 * @param text - Any text.
 */
function visibleLength(text: string): number {
  return [...text].length;
}

/**
 * Whether a description fits the range of FC 091 T1.1 M.
 *
 * @param text - A meta description.
 */
export function isDescriptionInRange(text: string): boolean {
  const length = visibleLength(text);
  return length >= META_DESCRIPTION_MIN && length <= META_DESCRIPTION_MAX;
}

/**
 * Cuts a text to at most 160 characters at the last whole word, ending in «…».
 * A text that already fits comes back unchanged.
 *
 * @param text - Text with its spaces already collapsed.
 */
export function clampDescription(text: string): string {
  if (visibleLength(text) <= META_DESCRIPTION_MAX) return text;
  const room = [...text].slice(0, META_DESCRIPTION_MAX - 1).join('');
  const lastSpace = room.lastIndexOf(' ');
  const cut = lastSpace > 0 ? room.slice(0, lastSpace) : room;
  let end = cut.length;
  while (end > 0 && ' ,.;:'.includes(cut[end - 1])) end -= 1;
  return `${cut.slice(0, end)}${ELLIPSIS}`;
}

/**
 * Meta description of a product page: its own description, cut to 160 characters when long and
 * completed with «{name} para {discipline} en YĒKORA, con envío a todo México.» (or its English
 * copy) when shorter than 70.
 *
 * @param product - Name, description and discipline name of the product in this language.
 * @param locale - Language of the page.
 * @returns A description of at most 160 characters.
 */
export function productMetaDescription(
  product: { name: string; description: string; disciplineName: string },
  locale: Locale
): string {
  const own = product.description.replace(/\s+/gu, ' ').trim();
  if (visibleLength(own) >= META_DESCRIPTION_MIN) return clampDescription(own);
  const suffix = getMessages(locale)
    .seo.productSuffix.replace('{name}', product.name)
    .replace('{discipline}', product.disciplineName);
  if (own === '') return clampDescription(suffix);
  // The suffix is a sentence of its own: close the client's text first if it is left open.
  const closed = /[.!?…]$/u.test(own) ? own : `${own}.`;
  return clampDescription(`${closed} ${suffix}`);
}
