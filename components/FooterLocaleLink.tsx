'use client';

import type { Locale } from '@/lib/i18n/localeSet';
import { useLocaleLink } from './useLocaleLink';

/** Props of {@link FooterLocaleLink}. */
interface FooterLocaleLinkProps {
  /** The other language, where the link leads. */
  target: Locale;
  /** Name of that language, in that language. */
  name: string;
}

/**
 * The way to the other language for everybody, account or not (FC 143): one quiet link at the end of
 * the footer, named in the language it leads to so whoever needs it can read it.
 */
export function FooterLocaleLink({
  target,
  name,
}: Readonly<FooterLocaleLinkProps>) {
  return (
    <a
      {...useLocaleLink(target)}
      className="tap-target justify-center px-3 underline underline-offset-4"
    >
      {name}
    </a>
  );
}
