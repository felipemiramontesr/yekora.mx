'use client';

import { usePathname } from 'next/navigation';
import type { Messages } from '@/app/i18n';
import { locales, type Locale } from '@/lib/i18n/localeSet';
import { getHeaderUser } from '@/lib/account/headerSession';
import { updateProfile } from '@/lib/api/accountDataClient';
import { writeLocaleCookie } from '@/lib/i18n/localePreference';
import { prefetchPage } from '@/lib/navigation/prefetchPage';
import { routeFor, translatePath } from '@/lib/routes';

/** Props of {@link LanguageSwitcher}. */
interface LanguageSwitcherProps {
  /** Language of the current page; its link is marked with `aria-current`. */
  locale: Locale;
  /** Localized navigation label, language codes and names. */
  messages: Messages['languageSwitcher'];
}

/**
 * Remembers the language the person chose (FC 092 T2.2): the cookie at once and, with a signed-in
 * account, the language of the account too, so the two never disagree. The request is kept alive
 * past the page change and its failure never stops the navigation. The profile route changes the
 * language on its own (FC 092 F1b), so it is saved for every account, with a phone or without.
 */
function rememberLocale(target: Locale): void {
  writeLocaleCookie(target);
  if (getHeaderUser() === null) return;
  void updateProfile({ preferredLocale: target }, (input, init) =>
    fetch(input, { ...init, keepalive: true })
  );
}

/**
 * The language switch (FC 046 T2.1, FC 052 T2.3, FC 133): only the two-letter codes, `ES EN`, drawn
 * quietly on petroleo, with the active one underlined over a light veil. Each code is a target of at
 * least 44 × 44 px on its own, visible, with no layer reaching out of it (Ω chose a full touch
 * target over a smaller one). Each code is still a real link to
 * the same page in that language, so it works without JavaScript between the two root documents. Its accessible name is the visible
 * code followed by the full name of the language («ES, Español»): the code first, so a person who
 * says what they see («click ES») is understood (WCAG 2.5.3 Label in Name, which axe checks).
 *
 * FC 053 T1.2: when the person points at, touches or focuses the code of the other language, that
 * page is fetched (and prerendered where the browser can) so the switch lands without a wait.
 */
export function LanguageSwitcher({
  locale,
  messages,
}: Readonly<LanguageSwitcherProps>) {
  // Same page in the other language: Spanish and English slugs differ, so map through the route
  // table (a product page keeps its slug and swaps the catalog prefix).
  const pathname = usePathname() ?? routeFor('home', locale);
  const warm = (href: string) => () => prefetchPage(href);
  return (
    <nav
      aria-label={messages.label}
      className="inline-flex items-center gap-1 text-xs font-semibold tracking-wider"
    >
      {locales.map((target) => {
        const href = translatePath(pathname, target);
        return (
          <a
            key={target}
            href={href}
            onPointerEnter={target === locale ? undefined : warm(href)}
            onFocus={target === locale ? undefined : warm(href)}
            onTouchStart={target === locale ? undefined : warm(href)}
            onClick={
              target === locale ? undefined : () => rememberLocale(target)
            }
            hrefLang={target}
            lang={target}
            aria-label={`${messages.codes[target]}, ${messages.names[target]}`}
            aria-current={target === locale ? 'true' : undefined}
            className={`flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ocre ${
              target === locale
                ? 'bg-marfil/15 text-marfil underline decoration-ocre decoration-2 underline-offset-4'
                : 'text-marfil/80 hover:bg-marfil/10 hover:text-marfil'
            }`}
          >
            {messages.codes[target]}
          </a>
        );
      })}
    </nav>
  );
}
