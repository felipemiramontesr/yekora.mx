import { describe, expect, it } from 'vitest';
import { robotsRules, sitemapEntries } from '@/lib/seo/crawl';
import { loadSnapshot } from '@/lib/catalog/snapshot';
import robots, { dynamic as robotsDynamic } from './robots';
import sitemap, { dynamic as sitemapDynamic } from './sitemap';

describe('robots.txt and sitemap.xml routes (FC 091 F0)', () => {
  it('are written once by the static export', () => {
    expect(robotsDynamic).toBe('force-static');
    expect(sitemapDynamic).toBe('force-static');
  });

  it('serve the rules and the entries of the published catalog', () => {
    expect(robots()).toEqual(robotsRules());
    expect(sitemap()).toEqual(sitemapEntries(loadSnapshot()));
  });
});
