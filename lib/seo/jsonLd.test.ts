import { describe, expect, it } from 'vitest';
import type { Family, Product } from '@/lib/api/catalogClient';
import { API_URL } from '@/lib/api/http';
import { SOCIAL_PROFILES } from '@/lib/social';
import {
  breadcrumbLd,
  collectionLd,
  organizationLd,
  productGroupLd,
  productLd,
  serializeJsonLd,
  trailFrom,
  websiteLd,
} from './jsonLd';

const product = (overrides: Partial<Product> = {}): Product =>
  ({
    sku: 'ARN-01',
    slug: 'arnes-alpino',
    name: 'Arnés alpino',
    description: 'Arnés ligero.',
    discipline: 'escalada',
    disciplineName: 'Escalada',
    brand: null,
    brandName: null,
    properties: [],
    priceMxnCents: 485000,
    priceUsdCents: null,
    regularPriceMxnCents: null,
    promoEndsAt: null,
    inStock: true,
    allowsReturn: true,
    images: [],
    ...overrides,
  }) as Product;

type Offer = Record<string, unknown>;
const offerOf = (node: Record<string, unknown>) => node.offers as Offer;

describe('JSON-LD serialization (FC 091 T2.2, OWASP A03)', () => {
  it('escapes <, > and & so catalog text cannot close the script, and parses back the same', () => {
    const data = { '@type': 'Product', name: '</script><b>A & B</b>' };
    const text = serializeJsonLd(data);
    expect(text).not.toMatch(/[<>&]/u);
    expect(text).toContain(String.raw`\u003c/script\u003e`);
    expect(JSON.parse(text)).toEqual(data);
    expect(JSON.parse(serializeJsonLd([data, data]))).toHaveLength(2);
  });
});

describe('store and site', () => {
  it('describes the store with its logo, e-mail and legal address and social profiles (FC 112 T0.3)', () => {
    expect(organizationLd()).toEqual({
      '@context': 'https://schema.org',
      '@type': 'OnlineStore',
      '@id': 'https://yekora.mx/#organization',
      name: 'YĒKORA',
      url: 'https://yekora.mx/',
      logo: 'https://yekora.mx/icons/icon-512.png',
      email: 'contacto@yekora.mx',
      address: {
        '@type': 'PostalAddress',
        streetAddress: 'Av. Barones 209, Las Américas',
        addressLocality: 'Guadalupe',
        addressRegion: 'Zacatecas',
        postalCode: '98612',
        addressCountry: 'MX',
      },
      sameAs: SOCIAL_PROFILES.map((profile) => profile.url),
    });
    expect(organizationLd().sameAs).toHaveLength(2);
  });

  it('describes the site of each language without a SearchAction', () => {
    expect(websiteLd('en')).toEqual({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'YĒKORA',
      url: 'https://yekora.mx/en/',
      inLanguage: 'en',
      publisher: { '@id': 'https://yekora.mx/#organization' },
    });
    expect(websiteLd('es-MX')).not.toHaveProperty('potentialAction');
  });
});

describe('trails and lists', () => {
  it('puts «Inicio» first, as the page shows it', () => {
    expect(trailFrom('es-MX', [{ label: 'Catálogo' }])).toEqual([
      { label: 'Inicio', href: '/' },
      { label: 'Catálogo' },
    ]);
  });

  it('numbers the trail and links every step but the page itself', () => {
    expect(
      breadcrumbLd('en', [
        { label: 'Catalog', href: '/en/catalog/' },
        { label: 'Harness' },
      ])
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Home',
          item: 'https://yekora.mx/en/',
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Catalog',
          item: 'https://yekora.mx/en/catalog/',
        },
        { '@type': 'ListItem', position: 3, name: 'Harness' },
      ],
    });
  });

  it('lists the products of a page in the order shown, with their URL in its language', () => {
    expect(
      collectionLd(
        { name: 'Catálogo', path: '/catalogo/' },
        [product(), product({ slug: 'mochila', name: 'Mochila' })],
        'es-MX'
      )
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: 'Catálogo',
      url: 'https://yekora.mx/catalogo/',
      inLanguage: 'es-MX',
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: 2,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Arnés alpino',
            url: 'https://yekora.mx/catalogo/arnes-alpino/',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Mochila',
            url: 'https://yekora.mx/catalogo/mochila/',
          },
        ],
      },
    });
  });
});

describe('product (FC 091 T2.2, FC 082, FC 085)', () => {
  it('states the price with VAT in pesos, stock, condition, the 30-day policy and Mexico without a rate', () => {
    const node = productLd(product(), 'es-MX');
    expect(node).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Arnés alpino',
      description: 'Arnés ligero.',
      sku: 'ARN-01',
      category: 'Escalada',
      url: 'https://yekora.mx/catalogo/arnes-alpino/',
    });
    expect(node).not.toHaveProperty('image');
    expect(node).not.toHaveProperty('brand');
    expect(offerOf(node)).toEqual({
      '@type': 'Offer',
      url: 'https://yekora.mx/catalogo/arnes-alpino/',
      price: '4850.00',
      priceCurrency: 'MXN',
      availability: 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'MX',
        returnPolicyCategory:
          'https://schema.org/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: 30,
        returnMethod: 'https://schema.org/ReturnByMail',
        customerRemorseReturnFees:
          'https://schema.org/ReturnFeesCustomerResponsibility',
        itemDefectReturnFees: 'https://schema.org/FreeReturn',
      },
      shippingDetails: {
        '@type': 'OfferShippingDetails',
        shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'MX' },
      },
      seller: { '@id': 'https://yekora.mx/#organization' },
    });
    expect(JSON.stringify(node)).not.toMatch(/Rating|review|shippingRate/u);
  });

  it('adds photos from the API and the brand, in the page language', () => {
    const node = productLd(
      product({
        brandName: 'Andes',
        images: [{ path: `/v1/media/${'a'.repeat(64)}`, alt: 'Frente' }],
      }),
      'en'
    );
    expect(node.image).toEqual([`${API_URL}/v1/media/${'a'.repeat(64)}`]);
    expect(node.brand).toEqual({ '@type': 'Brand', name: 'Andes' });
    expect(node.url).toBe('https://yekora.mx/en/catalog/arnes-alpino/');
  });

  it('states the offer price until its last day in Mexico City while it is in force', () => {
    const offer = offerOf(
      productLd(
        product({
          priceMxnCents: 400000,
          regularPriceMxnCents: 485000,
          promoEndsAt: '2026-12-31T06:00:00.000Z',
        }),
        'es-MX'
      )
    );
    expect(offer.price).toBe('4000.00');
    expect(offer.priceValidUntil).toBe('2026-12-30');
  });

  it('gives no end date to a lower price without one, nor to a regular price that is not higher', () => {
    expect(
      offerOf(
        productLd(
          product({ priceMxnCents: 400000, regularPriceMxnCents: 485000 }),
          'es-MX'
        )
      )
    ).not.toHaveProperty('priceValidUntil');
    expect(
      offerOf(
        productLd(
          product({
            regularPriceMxnCents: 485000,
            promoEndsAt: '2026-12-31T06:00:00.000Z',
          }),
          'es-MX'
        )
      )
    ).not.toHaveProperty('priceValidUntil');
  });

  it('points a final sale to its policy, with no days, and marks a product without stock as out of stock (FC 142 T2.4)', () => {
    const offer = offerOf(
      productLd(product({ allowsReturn: false, inStock: false }), 'es-MX')
    );
    expect(offer.availability).toBe('https://schema.org/OutOfStock');
    expect(offer.hasMerchantReturnPolicy).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'MX',
      returnPolicyCategory: 'https://schema.org/MerchantReturnUnspecified',
      merchantReturnLink: 'https://yekora.mx/envios-y-devoluciones/',
    });
    expect(
      offerOf(productLd(product({ allowsReturn: false }), 'en'))
    ).toHaveProperty(
      'hasMerchantReturnPolicy.merchantReturnLink',
      'https://yekora.mx/en/shipping-and-returns/'
    );
  });
});

describe('reviews in the product node (FC 094 T1.3)', () => {
  const review = {
    id: 7,
    rating: 5,
    title: 'Muy buen arnés',
    body: 'Cómodo y firme en vía larga.',
    displayName: 'Ana F.',
    verified: true as const,
    createdAt: '2026-12-01T10:00:00.000Z',
  };
  const summary = {
    averageRating: 4.5,
    reviewCount: 2,
    recentReviews: [review],
  };
  it('states the rating and the visible reviews only while there are published ones', () => {
    const node = productLd(product({ reviewSummary: summary }), 'es-MX');
    expect(node.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.5,
      reviewCount: 2,
      bestRating: 5,
      worstRating: 1,
    });
    expect(node.review).toEqual([
      {
        '@type': 'Review',
        author: { '@type': 'Person', name: 'Ana F.' },
        datePublished: '2026-12-01',
        name: 'Muy buen arnés',
        reviewBody: 'Cómodo y firme en vía larga.',
        inLanguage: 'es-MX',
        reviewRating: {
          '@type': 'Rating',
          ratingValue: 5,
          bestRating: 5,
          worstRating: 1,
        },
      },
    ]);
    const english = productLd(product({ reviewSummary: summary }), 'en');
    expect((english.review as { inLanguage: string }[])[0].inLanguage).toBe(
      'en'
    );
  });
  it('says nothing of ratings without published reviews', () => {
    const node = productLd(product(), 'es-MX');
    expect(node).not.toHaveProperty('aggregateRating');
    expect(node).not.toHaveProperty('review');
  });
});

describe('a family as a ProductGroup (FC 148 T2.4)', () => {
  const value = (groupCode: string, valueName: string) => ({
    groupCode,
    groupName: groupCode === 'ancho' ? 'Ancho' : groupCode,
    valueCode: valueName.toLowerCase(),
    valueName,
  });
  const axis = (groupCode: string, groupName: string) => ({
    groupCode,
    groupName,
    isVisual: false,
    values: [{ valueCode: 'x', valueName: 'x' }],
  });
  const family = (axes: Family['axes']): Family => ({
    slug: 'bota',
    name: 'Bota',
    description: 'Bota alpina.',
    featuredDiscipline: null,
    featuredUntil: null,
    axes,
    variants: ['bota-negro-26'],
  });

  it('says what its variants share, what they vary by and the offer of each at its address', () => {
    const node = productGroupLd(
      family([axis('color', 'Color'), axis('talla-calzado', 'Talla')]),
      [
        product({
          sku: 'BOTA-1',
          name: 'Bota — Negro, 26',
          brandName: 'Cumbre',
          variantValues: [
            value('color', 'Negro'),
            value('talla-calzado', '26'),
          ],
        }),
        product({
          sku: 'BOTA-2',
          name: 'Bota — Negro, 27',
          inStock: false,
          priceMxnCents: 500000,
          variantValues: [
            value('color', 'Negro'),
            value('talla-calzado', '27'),
          ],
        }),
      ],
      'es-MX'
    );
    expect(node).toMatchObject({
      '@type': 'ProductGroup',
      productGroupID: 'bota',
      name: 'Bota',
      url: 'https://yekora.mx/catalogo/bota/',
      variesBy: ['https://schema.org/color', 'https://schema.org/size'],
      brand: { '@type': 'Brand', name: 'Cumbre' },
    });
    expect(node).not.toHaveProperty('aggregateRating');
    const variants = node.hasVariant as Record<string, unknown>[];
    expect(variants[0]).toMatchObject({
      '@type': 'Product',
      sku: 'BOTA-1',
      color: 'Negro',
      size: '26',
      url: 'https://yekora.mx/catalogo/bota/?sku=BOTA-1',
    });
    expect(variants[0]).not.toHaveProperty('additionalProperty');
    expect(offerOf(variants[1])).toMatchObject({
      url: 'https://yekora.mx/catalogo/bota/?sku=BOTA-2',
      price: '5000.00',
      availability: 'https://schema.org/OutOfStock',
    });
  });

  it('names as the store does what schema.org has no name for', () => {
    const node = productGroupLd(
      family([axis('ancho', 'Ancho')]),
      [product({ variantValues: [value('ancho', 'Extra')] }), product()],
      'en'
    );
    expect(node.variesBy).toEqual(['Ancho']);
    const variants = node.hasVariant as Record<string, unknown>[];
    expect(variants[0].additionalProperty).toEqual([
      { '@type': 'PropertyValue', name: 'Ancho', value: 'Extra' },
    ]);
    expect(variants[1]).not.toHaveProperty('additionalProperty');
  });
});
