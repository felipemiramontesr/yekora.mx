/**
 * One `Intl` formatter per language and options, built once and reused (FC 103 F2, T1.3).
 *
 * Building an `Intl.NumberFormat`, `DateTimeFormat`, `PluralRules` or `Collator` loads locale data
 * and is far dearer than using one: a price formatted on every card, or a `localeCompare(…,
 * locale)` inside a sort (a new collator per comparison), added up to a long task on the main
 * thread of the catalog pages. These keep each one after its first use; the output is identical.
 *
 * @module
 */

const cache = new Map<string, unknown>();

/** The formatter of a kind, language and options, built on first use. */
function cached<T>(
  kind: string,
  locale: string,
  options: object,
  build: () => T
): T {
  const key = `${kind}|${locale}|${JSON.stringify(options)}`;
  const known = cache.get(key) as T | undefined;
  if (known !== undefined) return known;
  const made = build();
  cache.set(key, made);
  return made;
}

/**
 * `new Intl.NumberFormat(locale, options)`, kept.
 *
 * @param locale - BCP 47 language.
 * @param options - Its options.
 */
export function numberFormat(
  locale: string,
  options: Intl.NumberFormatOptions = {}
): Intl.NumberFormat {
  return cached(
    'number',
    locale,
    options,
    () => new Intl.NumberFormat(locale, options)
  );
}

/**
 * `new Intl.DateTimeFormat(locale, options)`, kept.
 *
 * @param locale - BCP 47 language.
 * @param options - Its options.
 */
export function dateTimeFormat(
  locale: string,
  options: Intl.DateTimeFormatOptions = {}
): Intl.DateTimeFormat {
  return cached(
    'date',
    locale,
    options,
    () => new Intl.DateTimeFormat(locale, options)
  );
}

/**
 * `new Intl.PluralRules(locale)`, kept.
 *
 * @param locale - BCP 47 language.
 */
export function pluralRules(locale: string): Intl.PluralRules {
  return cached('plural', locale, {}, () => new Intl.PluralRules(locale));
}

/**
 * `new Intl.Collator(locale)`, kept: its `compare` sorts as `localeCompare(…, locale)` does.
 *
 * @param locale - BCP 47 language.
 */
export function collator(locale: string): Intl.Collator {
  return cached('collator', locale, {}, () => new Intl.Collator(locale));
}
