/**
 * FC 144 T2.2: who appears in «Destacados por disciplina». No product twice, four per discipline at
 * most, no discipline empty when some sharing could fill it, and always the same answer.
 */
import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import type { Product } from '@/lib/api/catalogClient';
import { parseSnapshot } from '@/lib/catalog/snapshot';
import { disciplines } from '@/lib/i18n/localeSet';
import { allocateFeaturedProducts } from './featuredAllocation';

const [BASE] = parseSnapshot(fixture).products['es-MX'];
const TODAY = '2026-12-30';

/** A product in stock of some disciplines, the first one the main. */
function product(
  slug: string,
  of: readonly string[],
  extra: Partial<Product> = {}
): Product {
  return {
    ...BASE,
    slug,
    discipline: of[0],
    disciplineName: of[0],
    disciplines: [...of],
    disciplineNames: [...of],
    inStock: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    reviewSummary: undefined,
    ...extra,
  };
}

const rated = (averageRating: number, reviewCount: number) => ({
  reviewSummary: { averageRating, reviewCount, recentReviews: [] },
});

/** The answer as `discipline → slugs`, over the seven pages of the menu unless told others. */
const shared = (
  products: readonly Product[],
  pages: readonly string[] = disciplines
) =>
  allocateFeaturedProducts(
    pages.map((slug) => ({ slug })),
    products,
    TODAY
  ).map(({ page, products: shown }) => [
    page.slug,
    shown.map(({ slug }) => slug),
  ]);

describe('allocateFeaturedProducts (FC 144)', () => {
  it('gives a family one place, as its card, where the store featured it (FC 148)', () => {
    const { products, families } = parseSnapshot(fixture);
    const [boot] = families!['es-MX'];
    const answer = allocateFeaturedProducts(
      disciplines.map((slug) => ({ slug })),
      products['es-MX'],
      TODAY,
      [{ ...boot, featuredDiscipline: 'senderismo' }]
    );
    const hiking = answer.find(({ page }) => page.slug === 'senderismo');
    expect(hiking?.products.map(({ slug }) => slug)).toEqual([
      'e2e-bota-alpina',
      'e2e-mochila-ligera-28l',
    ]);
    expect(hiking?.products[0].variants).toHaveLength(3);
  });

  it('shows nothing without products', () => {
    expect(shared([])).toEqual([]);
  });

  it('shares the live catalog out: the helmet of three disciplines appears once', () => {
    const others = ['arnes', 'cuerda', 'magnesio'].map((slug) =>
      product(slug, ['escalada'])
    );
    const helmet = product('casco', ['escalada', 'montana', 'canonismo'], {
      ...rated(5, 2),
    });
    expect(shared([helmet, ...others])).toEqual([
      ['montana', ['casco']],
      ['escalada', ['arnes', 'cuerda', 'magnesio']],
    ]);
  });

  it('shows four of a discipline at most, by rating, reviews, date and slug (T0.2)', () => {
    const ranked = [
      product('a-mejor', ['escalada'], rated(5, 1)),
      product('b-mas-resenas', ['escalada'], rated(4, 9)),
      product('c-menos-resenas', ['escalada'], rated(4, 2)),
      product('d-nuevo', ['escalada'], {
        createdAt: '2026-12-20T00:00:00.000Z',
      }),
      product('e-igual', ['escalada']),
      product('f-igual', ['escalada']),
      product('g-sin-fecha', ['escalada'], { createdAt: undefined }),
      product('h-sin-fecha', ['escalada'], { createdAt: undefined }),
    ];
    const four = ranked.slice(0, 4).map(({ slug }) => slug);
    expect(shared(ranked.toReversed())).toEqual([['escalada', four]]);
    // Without the first four, the ones without reviews: newest first, then by slug.
    expect(shared(ranked.slice(4).toReversed())).toEqual([
      ['escalada', ['e-igual', 'f-igual', 'g-sin-fecha', 'h-sin-fecha']],
    ]);
  });

  it('leaves out what is sold out, and the discipline that only had that', () => {
    expect(
      shared([
        product('agotado', ['montana'], { inStock: false }),
        product('arnes', ['escalada']),
      ])
    ).toEqual([['escalada', ['arnes']]]);
  });

  it('moves the products already given when a later discipline would be left empty (Kuhn)', () => {
    // In turns, senderismo would take «a», montana «b», and escalada, with only those, nothing.
    expect(
      shared([
        product('a', ['senderismo', 'escalada'], rated(5, 1)),
        product('b', ['senderismo', 'montana', 'escalada'], rated(4, 1)),
        product('c', ['montana'], rated(3, 1)),
      ])
    ).toEqual([
      ['senderismo', ['b']],
      ['montana', ['c']],
      ['escalada', ['a']],
    ]);
  });

  it('moves a whole chain of disciplines to fill the last one (Kuhn)', () => {
    const both = (slug: string, a: string, b: string, stars: number) =>
      product(slug, [a, b], rated(stars, 1));
    const chain = [
      both('uno', 'senderismo', 'montana', 5),
      both('dos', 'montana', 'escalada', 4),
      both('tres', 'escalada', 'senderismo', 3),
    ];
    const answer = shared(chain);
    expect(answer.map(([slug]) => slug)).toEqual([
      'senderismo',
      'montana',
      'escalada',
    ]);
    expect(answer.flatMap(([, slugs]) => slugs).toSorted()).toEqual([
      'dos',
      'tres',
      'uno',
    ]);
  });

  it('never leaves empty a discipline that some sharing could fill, nor repeats a product', () => {
    // Every catalog of 4 products over 3 disciplines: 7^4 = 2401, each against all its sharings.
    const three = ['senderismo', 'montana', 'escalada'];
    const subsets = [1, 2, 3, 4, 5, 6, 7].map((bits) =>
      three.filter((_, index) => (bits >> index) % 2 === 1)
    );
    /** The most disciplines that can have a product of their own, trying every sharing. */
    const best = (
      left: readonly string[][],
      empty: readonly string[]
    ): number => {
      if (left.length === 0) return 0;
      const [first, ...rest] = left;
      const options: number[] = first
        .filter((slug) => empty.includes(slug))
        .map(
          (slug) =>
            1 +
            best(
              rest,
              empty.filter((one) => one !== slug)
            )
        );
      return Math.max(best(rest, empty), ...options);
    };
    const wrong: string[] = [];
    for (let code = 0; code < 7 ** 4; code += 1) {
      const sets = [0, 1, 2, 3].map(
        (digit) => subsets[Math.floor(code / 7 ** digit) % 7]
      );
      const answer = shared(
        sets.map((of, index) => product(`p${index}`, of)),
        three
      );
      const shown = answer.flatMap(([, slugs]) => slugs);
      if (
        answer.length !== best(sets, three) ||
        new Set(shown).size !== shown.length ||
        shown.length !== 4
      )
        wrong.push(JSON.stringify(sets));
    }
    expect(wrong).toEqual([]);
  });

  it('fills the poorest discipline first, so that none reaches four while another waits', () => {
    const both = ['senderismo', 'montana'];
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((slug) =>
      product(slug, both)
    );
    expect(shared(six)).toEqual([
      ['senderismo', ['b', 'c', 'e']],
      ['montana', ['a', 'd', 'f']],
    ]);
  });

  describe('what a person featured by hand (T1.1)', () => {
    const pinned = (slug: string, extra: Partial<Product> = {}) =>
      product(slug, ['escalada', 'montana'], {
        featuredDiscipline: 'montana',
        featuredUntil: null,
        ...extra,
      });

    it('goes first and in its discipline, before one with a better rating', () => {
      expect(
        shared([
          pinned('elegido'),
          product('mejor', ['montana'], rated(5, 9)),
          product('arnes', ['escalada']),
        ])
      ).toEqual([
        ['montana', ['elegido', 'mejor']],
        ['escalada', ['arnes']],
      ]);
    });

    it.each([
      ['its last day', { featuredUntil: TODAY }, 'montana'],
      ['the day after', { featuredUntil: '2026-12-29' }, 'escalada'],
      [
        'no end, from an older snapshot',
        { featuredUntil: undefined },
        'montana',
      ],
    ])('counts on %s', (_when, extra, where) => {
      // Once it ended, the only escalada product of the catalog goes where the menu needs it.
      const others = [
        product('b', ['montana'], rated(5, 1)),
        product('c', ['montana'], rated(5, 1)),
      ];
      const answer = new Map(
        shared([pinned('elegido', extra), ...others]) as [string, string[]][]
      );
      expect(answer.get(where)?.[0]).toBe('elegido');
    });

    it('is skipped without stock, and does not enter by itself either', () => {
      expect(
        shared([
          pinned('agotado', { inStock: false }),
          product('otro', ['montana']),
        ])
      ).toEqual([['montana', ['otro']]]);
    });

    it('is skipped in a discipline the product no longer belongs to', () => {
      expect(
        shared([
          product('arnes', ['escalada'], { featuredDiscipline: 'montana' }),
        ])
      ).toEqual([['escalada', ['arnes']]]);
    });

    it('takes four of the same discipline, and the fifth stays free for another', () => {
      const five = ['a', 'b', 'c', 'd', 'e'].map((slug) => pinned(slug));
      expect(shared(five)).toEqual([
        ['montana', ['a', 'b', 'c', 'd']],
        ['escalada', ['e']],
      ]);
    });
  });

  it('answers the same whatever the order of the pages and of the catalog (T0.2)', () => {
    const catalog = [
      product('a', ['montana', 'escalada', 'buceo'], rated(4, 1)),
      product('b', ['escalada', 'alpinismo-invernal']),
      product('c', ['buceo', 'montana'], rated(4, 1)),
      product('d', ['alpinismo-invernal', 'buceo', 'senderismo']),
      product('e', ['senderismo', 'escalada'], rated(5, 1)),
    ];
    const pages = [...disciplines, 'alpinismo-invernal', 'buceo'];
    const answer = shared(catalog, pages);
    // The ones the database added go after the seven, by slug.
    expect(answer.map(([slug]) => slug)).toEqual([
      'senderismo',
      'montana',
      'escalada',
      'alpinismo-invernal',
      'buceo',
    ]);
    expect(shared(catalog.toReversed(), pages.toReversed())).toEqual(answer);
    expect(shared(catalog, pages)).toEqual(answer);
  });
});
