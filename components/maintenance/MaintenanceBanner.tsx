'use client';

import { useSyncExternalStore } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { PublicStatus } from '@/lib/account/maintenanceTypes';
import { fill } from '@/lib/catalog/format';
import {
  storeStatusSnapshot,
  subscribeStoreStatus,
} from '@/lib/maintenance/status';

/**
 * The status of the store as the page knows it (FC 099 F2): open on the server, before the read
 * lands and whenever it fails, so a prerendered page never differs from its hydration and a
 * failed read never closes the store.
 *
 * @returns The public maintenance window.
 */
export function useStoreMaintenance(): PublicStatus['maintenance'] {
  return useSyncExternalStore(
    subscribeStoreStatus,
    storeStatusSnapshot,
    storeStatusSnapshot
  );
}

/** Props of {@link MaintenanceBanner}. */
interface MaintenanceBannerProps {
  /** Language of the page: picks the message and the time format. */
  locale: Locale;
  /** `maintenance` texts. */
  texts: Messages['maintenance'];
}

/**
 * The notice of a maintenance window, at the top of every page of the site (FC 099 F2, T2.5). The
 * page is prerendered without it and keeps its 200 and its SEO; after hydration it reads
 * `GET /v1/status` once and, during a window, says so in the page's language with the time the
 * store expects to be back (Mexico City). The live region is always there, empty while the store
 * is open, so a screen reader announces the notice when it appears; it is a plain polite region,
 * not a `status` role, so it never stands in for the status lines of the pages.
 */
export function MaintenanceBanner({
  locale,
  texts,
}: Readonly<MaintenanceBannerProps>) {
  const status = useStoreMaintenance();
  const message = locale === 'en' ? status.message.en : status.message.es;
  return (
    <div aria-live="polite" data-maintenance-region>
      {status.active && (
        <span
          data-maintenance-banner
          className="block border-b-2 border-amber-700 bg-amber-50 px-4 py-3 text-center text-petroleo"
        >
          <strong className="font-semibold">{texts.label}</strong> {message}{' '}
          {status.endsAt &&
            fill(texts.back, {
              time: new Intl.DateTimeFormat(locale, {
                timeStyle: 'short',
                timeZone: 'America/Mexico_City',
              }).format(new Date(status.endsAt)),
            })}
        </span>
      )}
    </div>
  );
}
