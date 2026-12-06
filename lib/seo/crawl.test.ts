import { describe, expect, it } from 'vitest';
import { EMPTY_SNAPSHOT, type CatalogSnapshot } from '@/lib/catalog/snapshot';
import {
  privatePathPrefixes,
  robotsRules,
  SITEMAP_URL,
  sitemapEntries,
} from './crawl';

describe('robots.txt rules (FC 091 T1.1 R)', () => {
  it('blocks every private page in both languages, once per prefix', () => {
    expect(privatePathPrefixes()).toEqual([
      '/carrito/',
      '/checkout/',
      '/cuenta/',
      '/desuscribir/',
      '/en/account/',
      '/en/cart/',
      '/en/checkout/',
      '/en/offline/',
      '/en/unsubscribe/',
      '/offline/',
    ]);
  });

  it('opens the rest of the site and declares the sitemap', () => {
    expect(robotsRules()).toEqual({
      rules: { userAgent: '*', allow: '/', disallow: privatePathPrefixes() },
      sitemap: 'https://yekora.mx/sitemap.xml',
    });
    expect(SITEMAP_URL).toBe('https://yekora.mx/sitemap.xml');
  });
});

describe('sitemap entries (FC 091 T1.1 S)', () => {
  it('lists the seven indexable pages in both languages, with their hreflang set and no lastmod', () => {
    const entries = sitemapEntries(EMPTY_SNAPSHOT);
    expect(entries).toHaveLength(14);
    expect(entries[0]).toEqual({
      url: 'https://yekora.mx/',
      alternates: {
        languages: {
          'es-MX': 'https://yekora.mx/',
          en: 'https://yekora.mx/en/',
          'x-default': 'https://yekora.mx/',
        },
      },
    });
    expect(entries.map(({ url }) => url)).toContain(
      'https://yekora.mx/en/shipping-and-returns/'
    );
    expect(entries.some((entry) => 'lastModified' in entry)).toBe(false);
    expect(entries.map(({ url }) => url).join(' ')).not.toMatch(
      /carrito|checkout|cuenta|offline|desuscribir/u
    );
  });

  it('adds every product of the catalog in both languages', () => {
    const product = {
      slug: 'arnes-alpino',
    } as CatalogSnapshot['products']['es-MX'][number];
    const snapshot: CatalogSnapshot = {
      ...EMPTY_SNAPSHOT,
      products: { 'es-MX': [product], en: [product] },
    };
    const urls = sitemapEntries(snapshot).map(({ url }) => url);
    expect(urls).toHaveLength(16);
    expect(urls.slice(-2)).toEqual([
      'https://yekora.mx/catalogo/arnes-alpino/',
      'https://yekora.mx/en/catalog/arnes-alpino/',
    ]);
  });
});
