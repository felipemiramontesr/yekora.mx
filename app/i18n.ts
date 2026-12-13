/**
 * Dictionaries and language set of the storefront (es-MX canonical, en translated in house).
 *
 * Texts live in `messages/*.json`, never in components. FC 005 invariant I-AntiPending: no
 * dictionary may carry a pending marker or a draft notice (components/legal/antiPending.test.ts).
 *
 * @module
 */
import en from '../messages/en.json';
import esMX from '../messages/es-MX.json';
import type { Locale } from '@/lib/i18n/localeSet';

/**
 * Shape of every dictionary. es-MX is the canonical one; typing `en` against it turns a
 * missing or renamed key into a type error.
 */
export type Messages = typeof esMX;

// Only the types come through here: the values live in lib/i18n/localeSet.ts alone, or the bundler
// would merge them into this module and every page would load the dictionaries with them.
export type { Discipline, Locale } from '@/lib/i18n/localeSet';

const dictionaries: Record<Locale, Messages> = { 'es-MX': esMX, en };

/**
 * Dictionary of a language. Resolved at build time: the export is static HTML.
 *
 * @param locale - Language to read.
 * @returns All texts of the site in that language.
 */
export function getMessages(locale: Locale): Messages {
  return dictionaries[locale];
}
