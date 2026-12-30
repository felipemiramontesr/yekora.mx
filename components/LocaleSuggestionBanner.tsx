'use client';

import { X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Messages } from '@/app/i18n';
import type { MeResponse } from '@/lib/account/authTypes';
import { readSessionFirstName } from '@/lib/account/sessionHint';
import {
  consultsBrowserLocale,
  detectBrowserLocale,
  isPublicBannerRoute,
  readLocaleCookie,
  resolveLocaleSuggestion,
  writeLocaleCookie,
} from '@/lib/i18n/localePreference';
import type { Locale } from '@/lib/i18n/localeSet';
import { useHeaderAccount } from './useHeaderAccount';
import { useLocaleLink } from './useLocaleLink';
import { Button } from './ui/Button';

/** Props of {@link LocaleSuggestionBanner}. */
interface LocaleSuggestionBannerProps {
  /** Language of the page the notice sits on. */
  locale: Locale;
  /** The other language, the one it offers. */
  target: Locale;
  /** Texts of the notice in the language it offers: whoever needs it may not read the page. */
  messages: Messages['localeSuggestion'];
}

/** Whether this person should be offered another language than the one of the page. */
function offersSwitch(locale: Locale, user: MeResponse | null): boolean {
  const accountLocale = user?.preferredLocale ?? null;
  const cookieLocale = readLocaleCookie();
  const sessionPending = user === null && readSessionFirstName() !== null;
  const browserLocale = consultsBrowserLocale({
    accountLocale,
    cookieLocale,
    sessionPending,
  })
    ? detectBrowserLocale(locale, navigator.languages)
    : null;
  return resolveLocaleSuggestion({
    accountLocale,
    cookieLocale,
    browserLocale,
    pageLocale: locale,
  }).suggestSwitch;
}

/**
 * The offer to read the page in another language (FC 092 T2.3, FC 143): on every public page, only
 * after it hydrates and only when the language of the person (the account's, else the cookie's, else
 * the browser's) is not the one of the page. It is a plain link to the same page: nothing redirects
 * and the static HTML of the URL never changes (FC 091). It floats, so it moves nothing in the layout
 * (CLS 0), and stays under the header, whose menus open over it.
 *
 * Closing it keeps the language of the page: for a year without a session, in the cookie; with one,
 * until the page is loaded again, because then the language of the account is what counts and
 * closing never changes it.
 */
export function LocaleSuggestionBanner({
  locale,
  target,
  messages,
}: Readonly<LocaleSuggestionBannerProps>) {
  const { firstName, user } = useHeaderAccount();
  const pathname = usePathname() ?? '/';
  const link = useLocaleLink(target);
  const [offered, setOffered] = useState(false);
  const [closed, setClosed] = useState(false);
  // Decided after mounting (the static HTML knows nothing of the person) and again once the session
  // is known or found expired, which is when the hint of the first name changes.
  useEffect(() => {
    setOffered(offersSwitch(locale, user));
  }, [locale, user, firstName]);

  if (!offered || closed || !isPublicBannerRoute(pathname)) return null;
  return (
    <aside
      aria-label={messages.label}
      lang={target}
      className="fixed right-4 top-40 z-30 flex max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-lg border border-petroleo/20 bg-marfil p-4 text-sm text-petroleo shadow-lg md:top-28"
    >
      <p className="font-semibold">{messages.text}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <a
          {...link}
          className="flex min-h-11 items-center rounded-md bg-petroleo px-4 font-semibold text-marfil"
        >
          {messages.link}
        </a>
        <Button
          icon={X}
          type="button"
          onClick={() => {
            writeLocaleCookie(locale);
            setClosed(true);
          }}
          variant="link"
          size="sm"
          className="!px-0 !font-normal"
        >
          {messages.dismiss}
        </Button>
      </div>
    </aside>
  );
}
