/**
 * Price and date presentation of the catalog (FC 008 F3), computed while prerendering so the
 * browser shows exactly what the build wrote (no hydration drift between ICU versions).
 *
 * Money arrives in integer cents from the API; the USD reference is already computed there
 * (`Math.round(price_mxn_cents / fix)`, apps/api/src/lib/money.ts), so this module only formats.
 *
 * @module
 */
import type { Locale } from '@/app/i18n';
import type { ExchangeRate } from '@/lib/api/catalogClient';
import type { Availability } from '@/lib/catalog/liveCatalog';
import { dateTimeFormat, numberFormat } from '@/lib/i18n/intlCache';

/**
 * Money with its currency code, e.g. `$4,850.00 MXN` or `$262.16 USD`. The code is spelled out
 * because `$` alone is ambiguous between pesos and dollars.
 *
 * @param cents - Amount in cents.
 * @param currency - ISO 4217 code.
 * @param locale - Language of the page.
 */
export function formatMoney(
  cents: number,
  currency: 'MXN' | 'USD',
  locale: Locale
): string {
  const amount = numberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
  }).format(cents / 100);
  return `${amount} ${currency}`;
}

/**
 * Banxico determination date in words, e.g. `16 de octubre de 2026` / `October 16, 2026`.
 *
 * @param isoDate - `YYYY-MM-DD`.
 * @param locale - Language of the page.
 */
function formatFixDate(isoDate: string, locale: Locale): string {
  return dateTimeFormat(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

/**
 * Replaces `{name}` placeholders of a dictionary text.
 *
 * @param template - Text with placeholders.
 * @param values - Value of each placeholder.
 */
export function fill(
  template: string,
  values: Record<string, string | number>
): string {
  return template.replaceAll(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  );
}

/**
 * The note under the prices: the FIX used for the USD reference (English with a FIX), or that
 * prices are in pesos.
 *
 * @param messages - `catalog.price` texts of the page's language.
 * @param rate - FIX of the snapshot, or null.
 * @param locale - Language of the page.
 */
export function priceNote(
  messages: { currencyNote: string; fxNote: string },
  rate: ExchangeRate | null,
  locale: Locale
): string {
  if (locale !== 'en' || rate === null) return messages.currencyNote;
  return fill(messages.fxNote, {
    date: formatFixDate(rate.date, locale),
    rate: rate.rate,
  });
}

/**
 * An average of stars as the page's language writes it, with one decimal at most: Mexico, like
 * English, writes `4.5` with a point (FC 094 on the product page, FC 125 T1.1 on the cards).
 *
 * @param value - The average, 1 to 5.
 * @param locale - Language of the page.
 */
export function ratingIn(value: number, locale: Locale): string {
  return numberFormat(locale, { maximumFractionDigits: 1 }).format(value);
}

/**
 * The availability of a product in the words of the page: never how many are left (FC 128 T2.1).
 *
 * @param texts - `catalog.product` texts of the page's language.
 * @param availability - Its availability.
 */
export function availabilityText(
  texts: { inStock: string; lowStock: string; outOfStock: string },
  availability: Availability
): string {
  if (availability === 'none') return texts.outOfStock;
  return availability === 'low' ? texts.lowStock : texts.inStock;
}
