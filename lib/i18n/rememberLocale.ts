import { getHeaderUser } from '@/lib/account/headerSession';
import { updateProfile } from '@/lib/api/accountDataClient';
import type { Locale } from '@/lib/i18n/localeSet';
import { writeLocaleCookie } from '@/lib/i18n/localePreference';

/**
 * Remembers the language the person chose (FC 092 T2.2): the cookie at once and, with a signed-in
 * account, the language of the account too, so the two never disagree. The request is kept alive
 * past the page change and its failure never stops the navigation. The profile route changes the
 * language on its own (FC 092 F1b), so it is saved for every account, with a phone or without.
 *
 * @param target - The language chosen, in the footer or in the offer of another language.
 */
export function rememberLocale(target: Locale): void {
  writeLocaleCookie(target);
  if (getHeaderUser() === null) return;
  void updateProfile({ preferredLocale: target }, (input, init) =>
    fetch(input, { ...init, keepalive: true })
  );
}
