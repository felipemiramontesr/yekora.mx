/**
 * The language set of the storefront and its seven disciplines: the small values a browser needs,
 * apart from the dictionaries (FC 103 F2, T1.3).
 *
 * `app/i18n.ts` imports both dictionaries (about 400 KB of JSON), so any module that reaches it
 * from the browser ships and parses every text of the site, in both languages, on every page: the
 * long task that broke the TBT budget. Client code takes these values from here, and its texts as
 * props from the server; `app/i18n.ts` re-exports them for the server side.
 *
 * @module
 */

/** Languages the site is published in, Spanish first. */
export const locales = ['es-MX', 'en'] as const;

/** One of the published languages. */
export type Locale = (typeof locales)[number];

/** Language of the root URLs (`/`) and of `x-default` in hreflang. */
export const defaultLocale: Locale = 'es-MX';

/**
 * The other published language: the one the footer and the offer lead to (FC 143).
 *
 * @param locale - Language of the page.
 * @returns `en` for `es-MX`, and the other way round.
 */
export function otherLocale(locale: Locale): Locale {
  return locale === 'en' ? 'es-MX' : 'en';
}

/**
 * The seven disciplines, in menu order. Each slug is a stable id: dictionary key, pictogram
 * key (components/icons/DisciplineIcon) and anchor on the home page (`/#escalada`).
 */
export const disciplines = [
  'senderismo',
  'montana',
  'escalada',
  'canonismo',
  'trail-running',
  'campismo',
  'preparacionismo',
] as const;

/** Slug of one discipline. */
export type Discipline = (typeof disciplines)[number];

/**
 * Whether a slug is one of the seven disciplines. Catalog references come from the database
 * (ADR 0007), so a discipline added there later is valid data without a pictogram of its own.
 *
 * @param slug - Discipline slug from the catalog.
 */
export function isDiscipline(slug: string): slug is Discipline {
  return (disciplines as readonly string[]).includes(slug);
}
