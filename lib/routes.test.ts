import { describe, expect, it } from 'vitest';
import { CHECKOUT_RETURN_PATHS } from './checkout/checkoutTypes';
import { getMessages } from '@/app/i18n';
import { API_URL } from './api/http';
import {
  disciplinePath,
  INDEXABLE_PAGES,
  isIndexablePage,
  pathOfProduct,
  productPath,
  routeFor,
  searchIndexPath,
  translatePath,
  variantPath,
} from './routes';
import {
  disciplineMetadata,
  pageMetadata,
  productMetadata,
  siteMetadata,
} from './seo/routeMetadata';

describe('routes', () => {
  it('puts Spanish at the root and English under /en/ with translated slugs', () => {
    expect(routeFor('home', 'es-MX')).toBe('/');
    expect(routeFor('home', 'en')).toBe('/en/');
    expect(routeFor('about', 'es-MX')).toBe('/nosotros/');
    expect(routeFor('about', 'en')).toBe('/en/about/');
    expect(routeFor('terms', 'en')).toBe('/en/terms/');
    expect(routeFor('offline', 'en')).toBe('/en/offline/');
  });

  it('serves the return pages exactly where the API sends the processors (FC 012)', () => {
    for (const locale of ['es-MX', 'en'] as const) {
      expect(routeFor('checkoutSuccess', locale)).toBe(
        CHECKOUT_RETURN_PATHS[locale].success
      );
      expect(routeFor('checkoutCancel', locale)).toBe(
        CHECKOUT_RETURN_PATHS[locale].cancel
      );
    }
    expect(routeFor('checkout', 'es-MX')).toBe('/checkout/');
    expect(translatePath('/checkout/exito/', 'en')).toBe(
      '/en/checkout/success/'
    );
    expect(translatePath('/en/checkout/cancel', 'es-MX')).toBe(
      '/checkout/cancelado/'
    );
  });

  it('translates a path to the same page in the other language, with or without the final slash', () => {
    expect(translatePath('/privacidad/', 'en')).toBe('/en/privacy/');
    expect(translatePath('/en/privacy', 'es-MX')).toBe('/privacidad/');
    expect(translatePath('/en/', 'es-MX')).toBe('/');
    expect(translatePath('/does-not-exist/', 'en')).toBe('/en/');
    expect(translatePath('/catalogo/', 'en')).toBe('/en/catalog/');
  });

  it('keeps the open view of the account area across languages (FC 028 F2)', () => {
    expect(translatePath('/cuenta/', 'en')).toBe('/en/account/');
    expect(translatePath('/cuenta/YEK-2026-AB12CD34/', 'en')).toBe(
      '/en/account/YEK-2026-AB12CD34/'
    );
    expect(translatePath('/en/account/panel', 'es-MX')).toBe('/cuenta/panel/');
  });

  it('opens a variant in the page of its family, and a loose product in its own (FC 148 B1)', () => {
    expect(variantPath('bota-alpina', 'BOTA-N-26', 'es-MX')).toBe(
      '/catalogo/bota-alpina/?sku=BOTA-N-26'
    );
    const variant = { slug: 'bota-negra-26', sku: 'BOTA-N-26' };
    expect(pathOfProduct({ ...variant, familySlug: 'bota-alpina' }, 'en')).toBe(
      '/en/catalog/bota-alpina/?sku=BOTA-N-26'
    );
    for (const familySlug of [undefined, null]) {
      expect(pathOfProduct({ ...variant, familySlug }, 'en')).toBe(
        '/en/catalog/bota-negra-26/'
      );
    }
  });

  it('keeps the product when translating a product page (FC 008)', () => {
    expect(productPath('arnes-alpino', 'es-MX')).toBe(
      '/catalogo/arnes-alpino/'
    );
    expect(translatePath('/catalogo/arnes-alpino/', 'en')).toBe(
      '/en/catalog/arnes-alpino/'
    );
    expect(translatePath('/en/catalog/arnes-alpino', 'es-MX')).toBe(
      '/catalogo/arnes-alpino/'
    );
    expect(translatePath('/en/catalog/arnes-alpino/', 'en')).toBe(
      '/en/catalog/arnes-alpino/'
    );
  });

  it('puts each discipline under its own prefix, apart from the catalog, and keeps it across languages (FC 091 T2.4)', () => {
    expect(disciplinePath('escalada', 'es-MX')).toBe('/disciplina/escalada/');
    expect(disciplinePath('escalada', 'en')).toBe('/en/discipline/escalada/');
    expect(translatePath('/disciplina/trail-running/', 'en')).toBe(
      '/en/discipline/trail-running/'
    );
    expect(translatePath('/en/discipline/campismo', 'es-MX')).toBe(
      '/disciplina/campismo/'
    );
    // The bare prefix is no page: it falls back to the home page.
    expect(translatePath('/disciplina/', 'en')).toBe('/en/');
  });

  it('builds discipline metadata from the approved texts, indexable only with products (FC 091 T2.4)', () => {
    const empty = { slug: 'montana', name: 'Montaña', products: [] };
    const metadata = disciplineMetadata(empty, 'es-MX');
    expect(metadata.title).toBe('Montaña | YĒKORA');
    expect(metadata.description).toBe(
      getMessages('es-MX').disciplinePage.items.montana.metaDescription
    );
    expect(metadata.alternates).toEqual({
      canonical: '/disciplina/montana/',
      languages: {
        'es-MX': '/disciplina/montana/',
        en: '/en/discipline/montana/',
        'x-default': '/disciplina/montana/',
      },
    });
    expect(metadata.openGraph).toMatchObject({
      url: '/disciplina/montana/',
      locale: 'es_MX',
    });
    expect(metadata.robots).toEqual({ index: false, follow: true });
    const stocked = disciplineMetadata(
      { ...empty, products: [{} as never] },
      'en'
    );
    expect(stocked.title).toBe('Mountaineering | YĒKORA');
    expect(stocked.robots).toBeUndefined();
  });

  it('builds product metadata from the product, with hreflang to the same product and the brand card without a photo', () => {
    const metadata = productMetadata(
      {
        slug: 'arnes-alpino',
        name: 'Alpine harness',
        description: 'Light.',
        disciplineName: 'Climbing',
        images: [],
      },
      'en'
    );
    const description =
      'Light. Alpine harness for Climbing at YĒKORA, shipped across Mexico.';
    expect(metadata).toEqual({
      title: 'Alpine harness | YĒKORA',
      description,
      alternates: {
        canonical: '/en/catalog/arnes-alpino/',
        languages: {
          'es-MX': '/catalogo/arnes-alpino/',
          en: '/en/catalog/arnes-alpino/',
          'x-default': '/catalogo/arnes-alpino/',
        },
      },
      openGraph: {
        type: 'website',
        siteName: 'YĒKORA',
        title: 'Alpine harness | YĒKORA',
        description,
        url: '/en/catalog/arnes-alpino/',
        locale: 'en_US',
        alternateLocale: ['es_MX'],
        images: [
          {
            url: '/og/yekora-og.png',
            width: 1200,
            height: 630,
            alt: 'YĒKORA | Outdoor Store',
          },
        ],
      },
      twitter: {
        card: 'summary_large_image',
        title: 'Alpine harness | YĒKORA',
        description,
        images: ['/og/yekora-og.png'],
      },
    });
  });

  it('shares a product with its first photo, served by the API', () => {
    const metadata = productMetadata(
      {
        slug: 'arnes-alpino',
        name: 'Arnés alpino',
        description: 'Arnés ligero.',
        disciplineName: 'Escalada',
        images: [
          { path: `/v1/media/${'a'.repeat(64)}`, alt: 'Arnés de frente' },
          { path: `/v1/media/${'b'.repeat(64)}`, alt: 'Arnés de lado' },
        ],
      },
      'es-MX'
    );
    expect(metadata.openGraph?.images).toEqual([
      { url: `${API_URL}/v1/media/${'a'.repeat(64)}`, alt: 'Arnés de frente' },
    ]);
    expect(metadata.openGraph).toMatchObject({
      locale: 'es_MX',
      alternateLocale: ['en_US'],
    });
  });

  it('builds page metadata: canonical in its language, hreflang pair, Spanish x-default', () => {
    expect(pageMetadata('cart', 'en')).toEqual({
      title: 'Your pack | YĒKORA',
      alternates: {
        canonical: '/en/cart/',
        languages: {
          'es-MX': '/carrito/',
          en: '/en/cart/',
          'x-default': '/carrito/',
        },
      },
    });
    expect(pageMetadata('home', 'es-MX').title).toBe('YĒKORA | Tienda Outdoor');
    expect(pageMetadata('offline', 'es-MX').title).toBe(
      'Sin conexión | YĒKORA'
    );
    expect(pageMetadata('cookies', 'es-MX').title).toBe(
      'Política de cookies | YĒKORA'
    );
    expect(pageMetadata('catalog', 'en').title).toBe('Catalog | YĒKORA');
    // FC 088: the page of the unsubscribe link, in both languages.
    expect(pageMetadata('unsubscribe', 'en').title).toBe(
      'Unsubscribe from marketing e-mails | YĒKORA'
    );
    expect(translatePath('/desuscribir/', 'en')).toBe('/en/unsubscribe/');
  });

  it('gives each indexable page its own description and share cards with the brand image (FC 091 F0)', () => {
    for (const locale of ['es-MX', 'en'] as const) {
      const { seo } = getMessages(locale);
      for (const page of INDEXABLE_PAGES) {
        const metadata = pageMetadata(page, locale);
        expect(metadata.description).toBe(seo.descriptions[page]);
        expect(metadata.openGraph).toMatchObject({
          title: metadata.title,
          description: metadata.description,
          url: routeFor(page, locale),
          images: [{ url: '/og/yekora-og.png', width: 1200, height: 630 }],
        });
        expect(metadata.twitter).toMatchObject({
          card: 'summary_large_image',
        });
      }
    }
    expect(pageMetadata('about', 'en').openGraph).toMatchObject({
      locale: 'en_US',
      alternateLocale: ['es_MX'],
    });
  });

  it('keeps private pages without a description or share cards', () => {
    expect(isIndexablePage('home')).toBe(true);
    expect(isIndexablePage('cart')).toBe(false);
    const metadata = pageMetadata('checkout', 'es-MX');
    expect(metadata.description).toBeUndefined();
    expect(metadata.openGraph).toBeUndefined();
  });

  it('builds site metadata with the absolute base URL', () => {
    const metadata = siteMetadata('en');
    expect(metadata.metadataBase?.toString()).toBe('https://yekora.mx/');
    expect(metadata.description).toContain('Mexican and international brands');
  });
});

describe('search index path (FC 047 T0.2)', () => {
  it('is one static file per language, next to the catalog', () => {
    expect(searchIndexPath('es-MX')).toBe('/search-index.json');
    expect(searchIndexPath('en')).toBe('/en/search-index.json');
  });
});
