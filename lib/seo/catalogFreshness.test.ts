import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/api/catalogClient';
import {
  catalogFingerprint,
  driftedSkus,
  evaluateCatalogFreshness,
  parseCatalogFingerprint,
} from './catalogFreshness';

type CatalogFreshnessCode = ReturnType<typeof evaluateCatalogFreshness>['code'];

const product = (sku: string, overrides: Partial<Product> = {}): Product =>
  ({
    sku,
    slug: sku.toLowerCase(),
    name: sku,
    description: '',
    discipline: 'escalada',
    disciplineName: 'Escalada',
    brand: null,
    brandName: null,
    properties: [],
    priceMxnCents: 10000,
    priceUsdCents: null,
    inStock: true,
    allowsReturn: true,
    images: [],
    ...overrides,
  }) as Product;

describe('T1.3 · CatalogFreshnessGate(R, D, P)', () => {
  const rows: [boolean, boolean, boolean, boolean, CatalogFreshnessCode][] = [
    [true, true, true, true, 'CATALOG_REBUILD_DISPATCHED'],
    [true, true, false, false, 'CATALOG_PUBLISH_DISPATCH_FAILED'],
    [true, false, true, true, 'CATALOG_FRESH'],
    [true, false, false, true, 'CATALOG_FRESH'],
    [false, true, true, false, 'CATALOG_UNREADABLE'],
    [false, true, false, false, 'CATALOG_UNREADABLE'],
    [false, false, true, false, 'CATALOG_UNREADABLE'],
    [false, false, false, false, 'CATALOG_UNREADABLE'],
  ];
  it.each(rows)(
    'R=%s D=%s P=%s → handled=%s, %s',
    (bothSourcesReadable, catalogDrifted, publishDispatched, handled, code) => {
      expect(
        evaluateCatalogFreshness({
          bothSourcesReadable,
          catalogDrifted,
          publishDispatched,
        })
      ).toEqual({ handled, code });
    }
  );
});

describe('catalog fingerprint', () => {
  it('keeps what the structured data states, sorted by SKU, whatever the API order', () => {
    const a = product('B-2', {
      regularPriceMxnCents: 12000,
      promoEndsAt: '2026-12-31T06:00:00.000Z',
    });
    const b = product('A-1', { inStock: false, allowsReturn: false });
    const one = catalogFingerprint([a, b]);
    expect(one).toEqual(catalogFingerprint([b, a]));
    expect(one.version).toBe(1);
    expect(one.sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(one.items).toEqual([
      {
        sku: 'A-1',
        priceMxnCents: 10000,
        regularPriceMxnCents: null,
        promoEndsAt: null,
        inStock: false,
        allowsReturn: false,
        discipline: 'escalada',
      },
      {
        sku: 'B-2',
        priceMxnCents: 10000,
        regularPriceMxnCents: 12000,
        promoEndsAt: '2026-12-31T06:00:00.000Z',
        inStock: true,
        allowsReturn: true,
        discipline: 'escalada',
      },
    ]);
  });

  it('changes when a price, stock or offer changes', () => {
    const base = catalogFingerprint([product('A-1')]);
    expect(
      catalogFingerprint([product('A-1', { priceMxnCents: 9000 })]).sha256
    ).not.toBe(base.sha256);
    expect(
      catalogFingerprint([product('A-1', { inStock: false })]).sha256
    ).not.toBe(base.sha256);
  });

  it('reads back a published fingerprint and refuses a changed or malformed one', () => {
    const published = catalogFingerprint([product('A-1')]);
    expect(
      parseCatalogFingerprint(JSON.parse(JSON.stringify(published)))
    ).toEqual(published);
    expect(
      parseCatalogFingerprint({
        ...published,
        items: [{ ...published.items[0], priceMxnCents: 1 }],
      })
    ).toBeNull();
    expect(parseCatalogFingerprint({ version: 2 })).toBeNull();
    expect(parseCatalogFingerprint('<html>')).toBeNull();
  });

  it('names the SKUs that differ, added and removed ones included', () => {
    const published = catalogFingerprint([product('A-1'), product('B-2')]);
    const live = catalogFingerprint([
      product('A-1', { priceMxnCents: 9000 }),
      product('C-3'),
    ]);
    expect(driftedSkus(published, live)).toEqual(['A-1', 'B-2', 'C-3']);
    expect(driftedSkus(published, published)).toEqual([]);
  });
});

describe('T1.3 · CatalogFreshnessSecondaryDriftGate(R, D_core, D_sec) (FC 120)', () => {
  const published = catalogFingerprint([
    product('A-1', { disciplines: ['escalada', 'montana'] }),
  ]);
  const live = (core: boolean, secondary: boolean) =>
    catalogFingerprint([
      product('A-1', {
        priceMxnCents: core ? 9000 : 10000,
        disciplines: ['escalada', secondary ? 'canonismo' : 'montana'],
      }),
    ]);
  const rows: [boolean, boolean, boolean, boolean, CatalogFreshnessCode][] = [
    [true, true, true, true, 'CATALOG_REBUILD_DISPATCHED'],
    [true, true, false, true, 'CATALOG_REBUILD_DISPATCHED'],
    [true, false, true, true, 'CATALOG_REBUILD_DISPATCHED'],
    [true, false, false, false, 'CATALOG_FRESH'],
    [false, true, true, false, 'CATALOG_UNREADABLE'],
    [false, true, false, false, 'CATALOG_UNREADABLE'],
    [false, false, true, false, 'CATALOG_UNREADABLE'],
    [false, false, false, false, 'CATALOG_UNREADABLE'],
  ];
  it.each(rows)(
    'R=%s D_core=%s D_sec=%s → drift=%s, %s',
    (readable, core, secondary, drift, code) => {
      const now = live(core, secondary);
      // R ⊥: the published fingerprint does not read back, so nothing is compared.
      const read = parseCatalogFingerprint(
        readable ? JSON.parse(JSON.stringify(published)) : { version: 2 }
      );
      const catalogDrifted = read !== null && driftedSkus(read, now).length > 0;
      expect(catalogDrifted).toBe(drift);
      expect(now.sha256 !== published.sha256).toBe(core || secondary);
      expect(
        evaluateCatalogFreshness({
          bothSourcesReadable: read !== null,
          catalogDrifted,
          publishDispatched: true,
        }).code
      ).toBe(code);
    }
  );

  it('leaves out the field, and so the hash, of a product with no secondary discipline', () => {
    const before = catalogFingerprint([product('A-1')]);
    const onlyMain = catalogFingerprint([
      product('A-1', { disciplines: ['escalada'] }),
    ]);
    expect(onlyMain.items[0]).not.toHaveProperty('disciplines');
    expect(onlyMain.sha256).toBe(before.sha256);
  });

  it('lists the main discipline first and the others sorted once, so order and repeats never drift', () => {
    const one = catalogFingerprint([
      product('A-1', { disciplines: ['escalada', 'trail', 'montana'] }),
    ]);
    const other = catalogFingerprint([
      product('A-1', {
        disciplines: ['montana', 'trail', 'escalada', 'montana'],
      }),
    ]);
    expect(one.items[0].disciplines).toEqual(['escalada', 'montana', 'trail']);
    expect(other.sha256).toBe(one.sha256);
    expect(driftedSkus(one, other)).toEqual([]);
  });

  it('changes when a secondary discipline is added, removed or replaced, and reads back with or without it', () => {
    const plain = catalogFingerprint([product('A-1')]);
    const added = catalogFingerprint([
      product('A-1', { disciplines: ['escalada', 'montana'] }),
    ]);
    const replaced = catalogFingerprint([
      product('A-1', { disciplines: ['escalada', 'trail'] }),
    ]);
    expect(driftedSkus(plain, added)).toEqual(['A-1']);
    expect(driftedSkus(added, plain)).toEqual(['A-1']);
    expect(driftedSkus(added, replaced)).toEqual(['A-1']);
    for (const fingerprint of [plain, added]) {
      expect(
        parseCatalogFingerprint(JSON.parse(JSON.stringify(fingerprint)))
      ).toEqual(fingerprint);
    }
  });
});

describe('fingerprint of reviews (FC 094)', () => {
  const summary = {
    averageRating: 4.5,
    reviewCount: 2,
    recentReviews: [
      {
        id: 7,
        rating: 5,
        title: 'Muy buen arnés',
        body: 'Cómodo y firme en vía larga.',
        displayName: 'Ana F.',
        verified: true as const,
        createdAt: '2026-12-01T10:00:00.000Z',
      },
    ],
  };
  it('adds the rating only to the products that have reviews, so the others keep their hash', () => {
    const plain = catalogFingerprint([product('A-1')]);
    const rated = catalogFingerprint([
      product('A-1', { reviewSummary: summary }),
    ]);
    expect(plain.items[0]).not.toHaveProperty('reviews');
    expect(rated.items[0].reviews).toEqual({
      averageRating: 4.5,
      reviewCount: 2,
      recentIds: [7],
    });
    expect(rated.sha256).not.toBe(plain.sha256);
    expect(parseCatalogFingerprint(JSON.parse(JSON.stringify(rated)))).toEqual(
      rated
    );
    expect(driftedSkus(plain, rated)).toEqual(['A-1']);
  });
});
