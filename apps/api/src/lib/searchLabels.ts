/**
 * The translated words of a list, for its search (FC 105 F2, T2.3): a table shows «Enviado», not
 * `SHIPPED`, so a search for «enviado» must find the orders whose code reads that way. The labels
 * come from the same dictionaries the store shows (`messages/*.json`), so the API and the screen
 * never disagree on a word.
 *
 * With `lang` the search reads the words of that language; without it, of both.
 *
 * @module
 */
import en from '../../../../messages/en.json';
import esMX from '../../../../messages/es-MX.json';
import { fold } from './likePattern';

/** The dictionary of a language, as the store ships it. */
type Dictionary = typeof esMX;

/** A language a search may name. */
type SearchLang = 'es-MX' | 'en';

const DICTIONARIES: Record<SearchLang, Dictionary> = { 'es-MX': esMX, en };

/**
 * The codes whose word holds the search, in the language asked or in both. The answer is never
 * empty: a code no row has (`''`) stands in for none, so `IN (?)` stays valid SQL and finds nothing.
 *
 * @param text - What the person searched, trimmed.
 * @param lang - The language of the screen, or undefined for both.
 * @param labelsOf - The words of the list in one dictionary, by code.
 * @returns The codes that read as the search, or `['']`.
 */
export function codesShowing(
  text: string,
  lang: SearchLang | undefined,
  labelsOf: (dictionary: Dictionary) => Readonly<Record<string, string>>
): string[] {
  const wanted = fold(text);
  const langs = lang === undefined ? (['es-MX', 'en'] as const) : [lang];
  const codes = new Set(
    langs.flatMap((one) =>
      Object.entries(labelsOf(DICTIONARIES[one]))
        .filter(([, label]) => fold(label).includes(wanted))
        .map(([code]) => code)
    )
  );
  return codes.size === 0 ? [''] : [...codes];
}

/**
 * The words of the payment methods, by code.
 *
 * @param dictionary - One dictionary.
 * @returns Each method's label.
 */
export function methodLabels(
  dictionary: Dictionary
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(dictionary.checkout.method.options).map(([code, option]) => [
      code,
      option.label,
    ])
  );
}
