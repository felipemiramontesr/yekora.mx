/**
 * The language a person asked for, remembered (FC 092, K-99): one technical cookie of its own,
 * `yekora_locale`, declared in /cookies, that lasts a year and holds only `es-MX` or `en`. It is
 * written only by an explicit act (the language switch, saving the language of the account, signing
 * in with an account that has one) and never guessed from the browser's language.
 *
 * Every URL stays in one language: the cookie never redirects and never changes what a page says
 * (FC 091, search engines see one language per URL). It only lets the home page offer the language
 * the person last chose.
 *
 * @module
 */
import { locales, type Locale } from '@/lib/i18n/localeSet';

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

/** What {@link resolveLocaleSuggestion} needs. */
interface LocaleSuggestionInput {
  /** Language kept by the signed-in account, or null without one. */
  accountLocale: Locale | null;
  /** Language remembered in the cookie, or null without one. */
  cookieLocale: Locale | null;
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
 * LocaleResolutionGate (FC 092 T1.1): the language that wins is the account's, then the cookie's,
 * then the page's own; another language is offered only when the winner is not the page's.
 *
 * @param input - The three languages in play.
 * @returns Whether to offer a switch and to which language.
 */
export function resolveLocaleSuggestion(
  input: Readonly<LocaleSuggestionInput>
): LocaleSuggestion {
  const effective =
    input.accountLocale ?? input.cookieLocale ?? input.pageLocale;
  const suggestSwitch = effective !== input.pageLocale;
  return {
    suggestSwitch,
    targetLocale: effective,
    code: suggestSwitch ? LOCALE_SUGGEST_SWITCH : LOCALE_KEEP_CURRENT,
  };
}
