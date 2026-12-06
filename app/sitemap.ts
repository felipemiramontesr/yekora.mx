import type { MetadataRoute } from 'next';
import { loadSnapshot } from '@/lib/catalog/snapshot';
import { sitemapEntries } from '@/lib/seo/crawl';

/** The static export writes `out/sitemap.xml` at build time (FC 091 F0). */
export const dynamic = 'force-static';

/**
 * sitemap.xml: every indexable page and product of the published catalog, in both languages.
 *
 * @returns The entries Next serializes to sitemap.xml.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries(loadSnapshot());
}
