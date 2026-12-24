import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/api/catalogClient';
import { disciplinesOf, gridItem, withLive } from './gridItem';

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
