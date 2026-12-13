import { defaultLocale } from '@/lib/i18n/localeSet';
import { loadSnapshot } from '@/lib/catalog/snapshot';
import { catalogFingerprint } from '@/lib/seo/catalogFreshness';

/** The static export writes this file at build time (FC 091 T1.3). */
export const dynamic = 'force-static';

/**
 * The fingerprint of the published catalog: what its structured data states about each product.
 * The hourly freshness check compares it with the live API.
 */
export function GET() {
  return Response.json(
    catalogFingerprint(loadSnapshot().products[defaultLocale])
  );
}
