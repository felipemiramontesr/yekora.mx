/**
 * The language a person asked for, remembered (FC 092, K-99): one technical cookie of its own,
 * `yekora_locale`, declared in /cookies, that lasts a year and holds only `es-MX` or `en`. It is
 * written only by an explicit act (the language link of the footer, accepting or closing the offer of
 * another language, saving the language of the account, signing in with an account that has one) and
 * never guessed from the browser's language.
 *
 * Every URL stays in one language: the cookie never redirects and never changes what a page says
 * (FC 091, search engines see one language per URL). It only lets the public pages offer the language
 * the person last chose. Without an account's language nor the cookie, the languages of the browser
 * are read in place, only to make that offer: they are neither kept nor sent (FC 143).
 *
 * @module
 */
import { locales, type Locale } from '@/lib/i18n/localeSet';
import { routeFor, type Page } from '@/lib/routes';

/** Name of the cookie that remembers the language. */
const LOCALE_COOKIE = 'yekora_locale';
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/** Code of {@link resolveLocaleSuggestion} when the remembered language differs from the page. */
const LOCALE_SUGGEST_SWITCH = 'LOCALE_SUGGEST_SWITCH';
/** Code of {@link resolveLocaleSuggestion} when there is nothing to offer. */
const LOCALE_KEEP_CURRENT = 'LOCALE_KEEP_CURRENT';

/** Whether a value is one of the published languages (the white list; anything else is ignored). */
function isLocale(value: string | undefined): value is Locale {
  return (locales as readonly (string | undefined)[]).includes(value);
}

/**
 * The language remembered in the cookie.
 *
 * @param cookies - The cookie string of the document, injectable for tests.
 * @returns `es-MX` or `en`, or null when the cookie is absent or holds anything else.
 */
export function readLocaleCookie(
  cookies: string = document.cookie
): Locale | null {
  const prefix = `${LOCALE_COOKIE}=`;
  const found = cookies
    .split('; ')
    .find((cookie) => cookie.startsWith(prefix))
    ?.slice(prefix.length);
  return isLocale(found) ? found : null;
}

/**
 * Remembers a language for a year. A value outside the white list is ignored.
 *
 * @param locale - The language the person chose.
 */
export function writeLocaleCookie(locale: Locale): void {
  if (!isLocale(locale)) return;
  const secure = globalThis.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${LOCALE_COOKIE}=${locale}; Max-Age=${ONE_YEAR_SECONDS}; Path=/; SameSite=Lax${secure}`;
}

/**
 * BrowserLocaleConsulted (FC 143 T1.1): the browser is asked only when nothing better is known, and
 * never while the API has yet to say whose session this is, or the offer would flash before a person
 * whose account already has a language.
 *
 * @param known - The languages of the account and of the cookie, and whether a session is pending.
 * @returns Whether `navigator.languages` may be read.
 */
export function consultsBrowserLocale(
  known: Readonly<{
    accountLocale: Locale | null;
    cookieLocale: Locale | null;
    sessionPending: boolean;
  }>
): boolean {
  return (
    known.accountLocale === null &&
    known.cookieLocale === null &&
    !known.sessionPending
  );
}

/** Whether a language tag is Spanish of any country (`es`, `es-MX`, `es-419`). */
const isSpanish = (tag: string): boolean => /^es(?:-|$)/i.test(tag);

/**
 * The language the browser asks for, when it is not the one of the page (FC 143 T1.2, T1.3). It is
 * asymmetric on purpose: a Spanish page offers English only to a person whose browser has no Spanish
 * at all, since many computers in Mexico are in English and list Spanish second; an English page
 * offers Spanish only when it comes first.
 *
 * @param pageLocale - Language of the page being shown.
 * @param languages - `navigator.languages`, in order of preference; absent in an old browser.
 * @returns The language to offer, or null to offer nothing.
 */
export function detectBrowserLocale(
  pageLocale: Locale,
  languages: readonly string[] | undefined
): Locale | null {
  const tags = (languages ?? []).filter((tag) => tag !== '');
  if (tags.length === 0) return null;
  if (pageLocale === 'es-MX') return tags.some(isSpanish) ? null : 'en';
  return isSpanish(tags[0]) ? 'es-MX' : null;
}

/** Pages where no offer may interrupt: paying, the account, the unsubscribe link and offline. */
const QUIET_PAGES: readonly Page[] = [
  'checkout',
  'account',
  'unsubscribe',
  'offline',
];

/**
 * Whether a page may show the offer of another language (FC 143 T1.4 R).
 *
 * @param pathname - Current URL path, with or without the final slash.
 * @returns False inside {@link QUIET_PAGES}, in either language; true anywhere else.
 */
export function isPublicBannerRoute(pathname: string): boolean {
  const path = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return !QUIET_PAGES.some((page) =>
    locales.some((locale) => path.startsWith(routeFor(page, locale)))
  );
}

/** What {@link resolveLocaleSuggestion} needs. */
interface LocaleSuggestionInput {
  /** Language kept by the signed-in account, or null without one. */
  accountLocale: Locale | null;
  /** Language remembered in the cookie, or null without one. */
  cookieLocale: Locale | null;
  /** Language the browser asks for, or null when it offers nothing or was not asked. */
  browserLocale: Locale | null;
  /** Language of the page being shown. */
  pageLocale: Locale;
}

/** The answer of {@link resolveLocaleSuggestion}. */
interface LocaleSuggestion {
  /** Whether to offer another language. */
  suggestSwitch: boolean;
  /** The language to offer (the page's own when nothing is offered). */
  targetLocale: Locale;
  /** `LOCALE_SUGGEST_SWITCH` or `LOCALE_KEEP_CURRENT`. */
  code: typeof LOCALE_SUGGEST_SWITCH | typeof LOCALE_KEEP_CURRENT;
}

/**
 * LocaleResolutionGate (FC 092 T1.1, FC 143 T0.1): the language that wins is the account's, then the
 * cookie's, then the browser's, then the page's own; another language is offered only when the
 * winner is not the page's.
 *
 * @param input - The four languages in play.
 * @returns Whether to offer a switch and to which language.
 */
export function resolveLocaleSuggestion(
  input: Readonly<LocaleSuggestionInput>
): LocaleSuggestion {
  const effective =
    input.accountLocale ??
    input.cookieLocale ??
    input.browserLocale ??
    input.pageLocale;
  const suggestSwitch = effective !== input.pageLocale;
  return {
    suggestSwitch,
    targetLocale: effective,
    code: suggestSwitch ? LOCALE_SUGGEST_SWITCH : LOCALE_KEEP_CURRENT,
  };
}
