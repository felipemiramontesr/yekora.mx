'use client';

import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  readLocaleCookie,
  resolveLocaleSuggestion,
} from '@/lib/i18n/localePreference';
import { routeFor } from '@/lib/routes';
import { useHeaderAccount } from './useHeaderAccount';
import { Button } from './ui/Button';

/** Props of {@link LocaleSuggestionBanner}. */
interface LocaleSuggestionBannerProps {
  /** Language of the page the notice sits on. */
  locale: Locale;
  /** Localized texts of the notice. */
  messages: Messages['localeSuggestion'];
}

/**
 * Whether the person closed the notice since this tab opened. Held in memory only: nothing is
 * written to the browser for it, so the cookie policy needs no extra line, and it lasts until
 * the page is reloaded.
 */
let dismissed = false;

/**
 * The offer to read the home page in the language the person last chose (FC 092 T2.3). It appears
 * only after the page hydrates, and only when the language the person remembers (the account's,
 * else the cookie's) is not the one of this page. It is a plain link to the home page of that
 * language: nothing redirects and the static HTML of the URL never changes (FC 091), so a search
 * engine, which has no cookie, never sees it. It floats fixed at the top, away from the cookie
 * notice at the bottom, so it moves nothing in the layout (CLS 0). It never reads the language
 * of the browser nor writes the cookie by itself.
 */
export function LocaleSuggestionBanner({
  locale,
  messages,
}: Readonly<LocaleSuggestionBannerProps>) {
  const { user } = useHeaderAccount();
  const [cookieLocale, setCookieLocale] = useState<Locale | null>(null);
  const [closed, setClosed] = useState(dismissed);
  // The cookie is read after mounting (the static HTML knows nothing of it) and again once the
  // account answers, because the answer refreshes the cookie.
  useEffect(() => {
    setCookieLocale(readLocaleCookie());
  }, [user]);

  const suggestion = resolveLocaleSuggestion({
    accountLocale: user?.preferredLocale ?? null,
    cookieLocale,
    pageLocale: locale,
  });
  if (!suggestion.suggestSwitch || closed) return null;
  return (
    <aside
      aria-label={messages.label}
      className="fixed top-20 right-4 z-40 flex max-w-xs flex-col gap-1 rounded-lg border border-petroleo/20 bg-marfil p-3 text-sm text-petroleo shadow-lg"
    >
      <p>{messages.text}</p>
      <a
        href={routeFor('home', suggestion.targetLocale)}
        hrefLang={suggestion.targetLocale}
        lang={suggestion.targetLocale}
        className="flex min-h-11 items-center font-semibold underline"
      >
        {messages.link}
      </a>
      <Button
        icon={X}
        type="button"
        onClick={() => {
          dismissed = true;
          setClosed(true);
        }}
        variant="link"
        className="text-left"
      >
        {messages.dismiss}
      </Button>
    </aside>
  );
}
