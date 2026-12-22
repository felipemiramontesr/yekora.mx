'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { routeFor } from '@/lib/routes';

// Technical cookie, declared in /cookies. Only records that the notice was read.
const CONSENT_COOKIE = 'yekora_cookie_consent';
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;
// FC 122 T2.6: what the retired location feature left in browsers (FC 055), erased on sight.
const LEGACY_LOCATION_COOKIE = 'yekora_location_consent';
const LEGACY_DELIVERY_PLACE_KEY = 'yekora_delivery_place_v1';

/** Props of {@link CookieBanner}. */
interface CookieBannerProps {
  /** Language of the page; picks the cookie policy link. */
  locale: Locale;
  /** Localized notice text, link labels and the label of its one button. */
  messages: Messages['cookieBanner'];
}

// Same test as `hasConsent`, run by the browser while it parses the page, before the first paint
// and before React. No quote, `<` or `&`: React escapes those in a script's text.
const REVEAL_SCRIPT = `document.currentScript.previousElementSibling.hidden=/(^|; )${CONSENT_COOKIE}=/.test(document.cookie)`;

function hasConsent(): boolean {
  return document.cookie
    .split('; ')
    .some((entry) => entry.startsWith(`${CONSENT_COOKIE}=`));
}

/** The `; Secure` attribute on HTTPS, where the cookies of the site are set with it. */
function secureAttribute(): string {
  return globalThis.location.protocol === 'https:' ? '; Secure' : '';
}

/**
 * Expires the location permission cookie and drops the delivery place of the tab, both left by
 * the location feature this contract retired (FC 122 T2.6). Running it again changes nothing, and
 * a browser that blocks storage simply keeps nothing to erase.
 */
function eraseLegacyLocation(): void {
  try {
    document.cookie = `${LEGACY_LOCATION_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secureAttribute()}`;
    globalThis.sessionStorage.removeItem(LEGACY_DELIVERY_PLACE_KEY);
  } catch {
    // Storage is blocked: there is nothing kept to erase.
  }
}

/**
 * Cookie notice (LFPDPPP transparency). The site sets one technical cookie here, the one that
 * records this notice was read; its one button acknowledges it. Since FC 122 the browser's location
 * is never used, so there is no permission to grant, and the cookie and the tab's place that the
 * retired feature left are erased when the notice mounts (T2.6).
 *
 * FC 043 T2.1 (327_AN, option A): the notice is in the static HTML, `hidden`, followed by a
 * one-line inline script that reveals it before the first paint when the cookie is missing. So a
 * first visit sees it with the page, not after hydration (it was the LCP of /cuenta/), a returning
 * visitor never sees it flash, and without JavaScript it stays hidden, as before. Its button is
 * disabled until hydration, so a click before React is not lost (FC 043 T1.1).
 * The cookie lasts one year, SameSite=Lax, Secure on HTTPS. On a phone the notice takes at most a third of
 * the screen: its text scrolls inside it and the button stays in sight.
 */
export function CookieBanner({
  locale,
  messages,
}: Readonly<CookieBannerProps>) {
  // Until mount the markup is the server's (hidden); the inline script has already set the real
  // state, so React only takes over after it, from the same cookie.
  const [mounted, setMounted] = useState(false);
  const [read, setRead] = useState(false);

  useEffect(() => {
    eraseLegacyLocation();
    setRead(hasConsent());
    setMounted(true);
  }, []);

  // The notice is fixed over the bottom of the screen and it is tall: while
  // it is open the page keeps its height as space at the end (`--cookie-banner-height`, used by
  // `body` in globals.css), so the links of the footer can always be scrolled out from under it.
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = section.current;
    if (!mounted || read || element === null) return;
    const root = document.documentElement;
    const reserve = () =>
      root.style.setProperty(
        '--cookie-banner-height',
        `${element.offsetHeight}px`
      );
    reserve();
    const observer = new ResizeObserver(reserve);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--cookie-banner-height');
    };
  }, [mounted, read]);

  function acknowledge() {
    document.cookie = `${CONSENT_COOKIE}=1; Max-Age=${ONE_YEAR_SECONDS}; Path=/; SameSite=Lax${secureAttribute()}`;
    setRead(true);
  }

  return (
    <>
      <section
        ref={section}
        aria-label={messages.label}
        hidden={!mounted || read}
        // The inline script below changes `hidden` before hydration, on purpose.
        suppressHydrationWarning
        className="fixed inset-x-0 bottom-0 z-50 border-t border-ocre/40 bg-petroleo text-marfil"
      >
        <div className="mx-auto flex max-h-[35vh] w-[90%] flex-col gap-4 py-5 sm:max-h-none sm:flex-row sm:items-center sm:justify-between sm:gap-8">
          <div className="min-h-0 space-y-2 overflow-y-auto text-sm leading-relaxed sm:overflow-visible">
            <p>{messages.text}</p>
            <p className="flex flex-wrap gap-x-6">
              <Link
                href={routeFor('privacy', locale)}
                className="tap-target underline underline-offset-4"
              >
                {messages.privacy}
              </Link>
              <Link
                href={routeFor('cookies', locale)}
                className="tap-target underline underline-offset-4"
              >
                {messages.policy}
              </Link>
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-3 self-start sm:self-auto">
            <button
              type="button"
              onClick={acknowledge}
              disabled={!mounted}
              className="min-h-11 rounded-md border border-marfil/40 bg-musgo px-6 py-2 text-sm font-semibold text-marfil"
            >
              {messages.acknowledge}
            </button>
          </div>
        </div>
      </section>
      <script>{REVEAL_SCRIPT}</script>
    </>
  );
}
