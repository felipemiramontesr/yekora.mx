import type { MetadataRoute } from 'next';
import { robotsRules } from '@/lib/seo/crawl';

/** The static export writes `out/robots.txt` at build time (FC 091 F0). */
export const dynamic = 'force-static';

/**
 * robots.txt: the whole site open to crawlers except the private pages, with the sitemap.
 *
 * @returns The rules Next serializes to robots.txt.
 */
export default function robots(): MetadataRoute.Robots {
  return robotsRules();
}
