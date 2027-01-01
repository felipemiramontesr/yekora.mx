import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import {
  EMPTY_SNAPSHOT,
  parseSnapshot,
  type CatalogSnapshot,
} from '@/lib/catalog/snapshot';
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
  it('lists the seven indexable pages in both languages, with their hreflang set and no lastmod, and no empty discipline', () => {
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
      /carrito|checkout|cuenta|offline|desuscribir|disciplin/u
    );
  });

  it('adds every product and the disciplines that have one, in both languages (FC 091 T2.4)', () => {
    const product = {
      slug: 'arnes-alpino',
      discipline: 'escalada',
      disciplineName: 'Escalada',
    } as CatalogSnapshot['products']['es-MX'][number];
    const snapshot: CatalogSnapshot = {
      ...EMPTY_SNAPSHOT,
      products: { 'es-MX': [product], en: [product] },
    };
    const urls = sitemapEntries(snapshot).map(({ url }) => url);
    expect(urls).toHaveLength(18);
    expect(urls.slice(-4)).toEqual([
      'https://yekora.mx/disciplina/escalada/',
      'https://yekora.mx/en/discipline/escalada/',
      'https://yekora.mx/catalogo/arnes-alpino/',
      'https://yekora.mx/en/catalog/arnes-alpino/',
    ]);
    // A discipline with no products stays out until one arrives (anti-thin-content).
    expect(urls.join(' ')).not.toContain('/disciplina/montana/');
  });

  it('adds a family once, and none of its variants (FC 148)', () => {
    const paths = sitemapEntries(parseSnapshot(fixture))
      .map(({ url }) => url)
      .filter((url) => url.includes('bota'));
    expect(paths).toEqual([
      'https://yekora.mx/catalogo/e2e-bota-alpina/',
      'https://yekora.mx/en/catalog/e2e-bota-alpina/',
    ]);
  });
});
