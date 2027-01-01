import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import type { Product } from '@/lib/api/catalogClient';
import { parseSnapshot } from '@/lib/catalog/snapshot';
import type { LiveView } from './livePrice';
import {
  disciplinesOf,
  gridItem,
  listedProducts,
  liveOffer,
  withLive,
} from './gridItem';

const MAIN = { discipline: 'montana', disciplineName: 'Montaña' };

describe('disciplinesOf (FC 114 T2.2)', () => {
  it('is the main discipline alone in a snapshot from before the list', () => {
    expect(disciplinesOf(MAIN)).toEqual([{ slug: 'montana', name: 'Montaña' }]);
  });

  it('gives the main one first and none twice, named by its slug when the name is missing', () => {
    expect(
      disciplinesOf({
        ...MAIN,
        disciplines: ['escalada', 'montana', 'surf'],
        disciplineNames: ['Escalada', 'Montaña'],
      })
    ).toEqual([
      { slug: 'montana', name: 'Montaña' },
      { slug: 'escalada', name: 'Escalada' },
      { slug: 'surf', name: 'surf' },
    ]);
    expect(disciplinesOf({ ...MAIN, disciplines: ['surf'] })[1].name).toBe(
      'surf'
    );
  });
});

describe('the photo of a card (FC 117)', () => {
  const PHOTO = `/v1/media/${'a'.repeat(64)}`;
  const THUMB = `/v1/media/${'b'.repeat(64)}`;
  const card = (images: Product['images']) =>
    gridItem(
      {
        ...MAIN,
        slug: 'cuerda',
        name: 'Cuerda',
        priceMxnCents: 100,
        inStock: true,
        images,
      } as unknown as Product,
      'es-MX'
    ).image;

  it('is the 300 px version of the first photo, else the photo itself, else none', () => {
    expect(card([{ path: PHOTO, thumbPath: THUMB, alt: 'Cuerda' }])).toEqual({
      path: THUMB,
      alt: 'Cuerda',
    });
    expect(card([{ path: PHOTO, alt: 'Cuerda' }])).toEqual({
      path: PHOTO,
      alt: 'Cuerda',
    });
    expect(card([])).toBeNull();
  });
});

describe('the stars of a card (FC 125 T1.1, T2.1)', () => {
  const card = (reviewSummary?: object) =>
    gridItem(
      {
        ...MAIN,
        slug: 'cuerda',
        name: 'Cuerda',
        priceMxnCents: 100,
        inStock: true,
        images: [],
        ...(reviewSummary === undefined ? {} : { reviewSummary }),
      } as unknown as Product,
      'es-MX'
    );

  it('takes the average and the count of the snapshot, and nothing else of the reviews', () => {
    expect(
      card({ averageRating: 4.3, reviewCount: 3, recentReviews: [] }).rating
    ).toEqual({ average: 4.3, count: 3 });
  });

  it('has no rating at all without published reviews', () => {
    expect('rating' in card()).toBe(false);
  });
});

describe('a card with what is true now (FC 128)', () => {
  const built = gridItem(
    {
      ...MAIN,
      slug: 'cuerda',
      name: 'Cuerda',
      priceMxnCents: 100,
      inStock: true,
      images: [],
      reviewSummary: { averageRating: 4, reviewCount: 2, recentReviews: [] },
    } as unknown as Product,
    'es-MX'
  );
  const shown = {
    priceMxnCents: 80,
    priceUsdCents: null,
    regularPriceMxnCents: 100,
  };

  it('takes price, availability and stars, also the lack of them', () => {
    const now = withLive(built, {
      complete: true,
      entries: new Map([['cuerda', { shown, availability: 'low' as const }]]),
    });
    expect(now).toMatchObject({
      name: 'Cuerda',
      shown,
      priceMxnCents: 80,
      availability: 'low',
    });
    expect(now.rating).toBeUndefined();
  });

  it('is sold out when the whole catalog lacks it, and as it was when one cut short does (T1.5)', () => {
    const entries = new Map();
    expect(withLive(built, { complete: true, entries })).toEqual({
      ...built,
      availability: 'none',
    });
    expect(withLive(built, { complete: false, entries })).toBe(built);
  });
});

describe('a family in a listing (FC 148 T0.4, T2.4)', () => {
  const { products, families } = parseSnapshot(fixture);
  const all = products['es-MX'];
  const [boot] = families!['es-MX'];
  const cards = (list = all, of = families!['es-MX']) =>
    listedProducts(list, of);
  const family = (list = all) => cards(list).at(-1)!;
  const priced = (priceMxnCents: number) => ({
    priceMxnCents,
    priceUsdCents: null,
    regularPriceMxnCents: null,
  });
  const view = (
    entries: [string, ReturnType<LiveView['entries']['get']>][],
    complete = true
  ) => ({ complete, entries: new Map(entries) }) as LiveView;
  const [BLACK_26, BLACK_27, BROWN_26] = boot.variants;

  it('is one product, where its first variant was, with the values of them all', () => {
    expect(cards().map(({ slug }) => slug)).toEqual([
      'e2e-arnes-alpino',
      'e2e-mochila-ligera-28l',
      'e2e-tenis-trail',
      'e2e-bota-alpina',
    ]);
    expect(family()).toMatchObject({
      name: 'Bota alpina (prueba E2E)',
      description: boot.description,
      inStock: true,
      featuredDiscipline: null,
    });
    expect(family().variants).toHaveLength(3);
    expect(family().properties.map(({ valueCode }) => valueCode)).toEqual([
      'cuero',
      'negro',
      '26',
      '27',
      'cafe',
    ]);
    expect(cards()[0]).toBe(all[0]);
  });

  it('is as new as its last variant and is featured as the family says', () => {
    const dated = all.map((one, index) => ({
      ...one,
      createdAt:
        index === 4 ? undefined : `2026-12-0${index + 1}T00:00:00.000Z`,
    }));
    expect(family(dated).createdAt).toBe('2026-12-06T00:00:00.000Z');
    const featured = {
      ...boot,
      featuredDiscipline: 'senderismo',
      featuredUntil: '2027-02-01',
    };
    expect(cards(all, [featured]).at(-1)).toMatchObject({
      featuredDiscipline: 'senderismo',
      featuredUntil: '2027-02-01',
    });
    // Without the family itself, what its first variant says of it.
    expect(listedProducts(all).at(-1)).toMatchObject({
      name: 'Bota alpina (prueba E2E)',
      description: all[3].description,
      featuredDiscipline: null,
    });
  });

  it('has a card with «desde» the lowest price that can be bought', () => {
    const card = gridItem(family(), 'es-MX');
    expect(card).toMatchObject({
      href: '/catalogo/e2e-bota-alpina/',
      priceMxnCents: 259900,
      isFrom: true,
      availability: 'ok',
    });
    expect(card.variants?.map(({ availability }) => availability)).toEqual([
      'ok',
      'none',
      'ok',
    ]);
  });

  it('takes price, stock and stars of now from its variants', () => {
    const card = gridItem(family(), 'es-MX');
    const rating = { average: 5, count: 1 };
    const now = withLive(
      card,
      view([
        [BLACK_27, { shown: priced(200000), availability: 'low', rating }],
      ] as never)
    );
    // The other two are gone from a whole catalog: retired, none left.
    expect(now).toMatchObject({
      priceMxnCents: 200000,
      isFrom: false,
      availability: 'low',
      rating,
    });
    const cut = withLive(
      card,
      view([[BROWN_26, { shown: priced(100), availability: 'none' }]], false)
    );
    expect(cut).toMatchObject({ priceMxnCents: 259900, availability: 'ok' });
    expect(cut.rating).toBeUndefined();
    expect(withLive({ ...card, rating }, view([]))).toMatchObject({
      availability: 'none',
      rating,
    });
  });

  it('gives one variant its price of now, else the one of the build', () => {
    const built = {
      slug: BLACK_26,
      shown: priced(1),
      availability: 'ok' as const,
    };
    expect(liveOffer(built, null)).toEqual({
      shown: priced(1),
      availability: 'ok',
    });
    expect(liveOffer(built, view([])).availability).toBe('none');
    expect(liveOffer(built, view([], false)).availability).toBe('ok');
    expect(
      liveOffer(
        built,
        view([[BLACK_26, { shown: priced(2), availability: 'low' }]])
      )
    ).toEqual({ shown: priced(2), availability: 'low' });
  });
});
