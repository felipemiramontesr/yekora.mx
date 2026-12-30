'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { isPublicBannerRoute } from '@/lib/i18n/localePreference';
import type { Locale } from '@/lib/i18n/localeSet';
import { rememberLocale } from '@/lib/i18n/rememberLocale';
import { prefetchPage } from '@/lib/navigation/prefetchPage';
import { translatePath } from '@/lib/routes';

/** The attributes of a link to the current page in another language. */
interface LocaleLink {
  href: string;
  hrefLang: Locale;
  lang: Locale;
  onPointerEnter: () => void;
  onFocus: () => void;
  onTouchStart: () => void;
  onClick: () => void;
}

/**
 * The link to this same page in another language (FC 143), for the footer and for the offer: a real
 * `<a href>` between the two root documents, so it works without JavaScript. The prerendered address
 * has no query, which the static HTML cannot know; once mounted it carries the one of the page (the
 * filters of the catalog), read again when the person points at it, since the filters change the
 * query without changing the path. Choosing it remembers the language.
 *
 * FC 053 T1.2: pointed at, touched or focused, the page is fetched (and prerendered where the browser
 * can), so it opens without a wait. Outside the public pages it is fetched without its query: there
 * the query may hold a token or an action, which nothing may run before the click.
 *
 * @param target - The other language.
 * @returns The attributes to spread on the `<a>`.
 */
export function useLocaleLink(target: Locale): LocaleLink {
  // Spanish and English slugs differ, so the path goes through the route table.
  const pathname = usePathname() ?? '/';
  const [search, setSearch] = useState('');
  useEffect(() => setSearch(globalThis.location.search), [pathname]);

  const path = translatePath(pathname, target);
  const warm = () => {
    const query = globalThis.location.search;
    setSearch(query);
    prefetchPage(isPublicBannerRoute(pathname) ? path + query : path);
  };
  return {
    href: path + search,
    hrefLang: target,
    lang: target,
    onPointerEnter: warm,
    onFocus: warm,
    onTouchStart: warm,
    onClick: () => rememberLocale(target),
  };
}
