// @vitest-environment jsdom
/**
 * FC 125 evidence of the stars in the catalog: the card shows «★ promedio (conteo)» only with
 * published reviews (T1.1), the rating filter lets through only the rated cards that reach its
 * threshold (T1.2) and is not offered while no product has reviews (T2.2), and «Mejor calificados»
 * is a total order (T2.3).
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import type { GridItem } from '@/lib/catalog/gridItem';
import { CatalogGrid } from './CatalogGrid';
import { ProductCard } from './ProductCards';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

afterEach(() => {
  cleanup();
  search = '';
});

function item(
  slug: string,
  rating?: GridItem['rating'],
  over: Partial<GridItem> = {}
): GridItem {
  return {
    slug,
    href: `/catalogo/${slug}/`,
    name: slug,
    discipline: 'escalada',
    disciplineName: 'Escalada',
    brandName: null,
    properties: [],
    priceMxnCents: 100000,
    shown: {
      priceMxnCents: 100000,
      priceUsdCents: null,
      regularPriceMxnCents: null,
    },
    availability: 'ok',
    image: null,
    ...(rating === undefined ? {} : { rating }),
    ...over,
  };
}

const RATED = [
  item('arnes', { average: 4.3, count: 3 }),
  item('tenis', { average: 3.5, count: 2 }, { discipline: 'trail-running' }),
  item('casco', { average: 4.3, count: 7 }),
  item('mochila'),
  item('botas', { average: 2, count: 1 }),
];

function show(items: GridItem[], locale: Locale = 'es-MX') {
  const messages = getMessages(locale);
  render(
    <CatalogGrid
      locale={locale}
      items={items}
      messages={messages.catalog}
      disciplineNames={messages.disciplines}
    />
  );
}

const f = getMessages('es-MX').catalog.filters;
const names = () =>
  within(screen.getByRole('list'))
    .getAllByRole('heading')
    .map((heading) => heading.textContent);
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('the stars of a card (T1.1)', () => {
  it.each([
    ['es-MX', '★ 4.3 (3)', '4.3 de 5, 3 reseñas'],
    ['en', '★ 4.3 (3)', '4.3 out of 5, 3 reviews'],
  ] as const)(
    'shows the average and the count, read as one phrase (%s)',
    (locale, text, label) => {
      render(
        <ProductCard
          item={item('arnes', { average: 4.3, count: 3 })}
          locale={locale}
          messages={getMessages(locale).catalog}
        />
      );
      const stars = screen.getByRole('img', { name: label });
      expect(stars.textContent).toBe(text);
    }
  );

  it('says «1 reseña» for one review', () => {
    render(
      <ProductCard
        item={item('botas', { average: 5, count: 1 })}
        locale="es-MX"
        messages={getMessages('es-MX').catalog}
      />
    );
    expect(screen.getByRole('img', { name: '5 de 5, 1 reseña' })).toBeTruthy();
  });

  it.each([
    ['without reviews', undefined],
    ['with a count of zero', { average: 4, count: 0 }],
  ])('shows no star at all %s', (_, rating) => {
    const { container } = render(
      <ProductCard
        item={item('mochila', rating)}
        locale="es-MX"
        messages={getMessages('es-MX').catalog}
      />
    );
    expect(container.querySelector('[data-card-rating]')).toBeNull();
    expect(container.textContent).not.toContain('★');
  });
});

describe('the rating filter and sort (T1.2, T2.2, T2.3)', () => {
  it('offers neither while no product has reviews, and ignores ?estrellas=', () => {
    search = 'estrellas=4';
    show([item('mochila'), item('arnes', { average: 4, count: 0 })]);
    expect(screen.queryByLabelText(f.rating)).toBeNull();
    expect(screen.queryByRole('option', { name: f.sortRating })).toBeNull();
    expect(names()).toEqual(['arnes', 'mochila']);
  });

  it('lets through only the rated cards that reach the threshold', () => {
    show(RATED);
    const select = screen.getByLabelText(f.rating);
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual([f.any, '4★ o más', '3★ o más', '2★ o más', '1★ o más']);
    expect(names()).toHaveLength(5);
    choose(f.rating, '4');
    expect(names()).toEqual(['arnes', 'casco']);
    choose(f.rating, '3');
    expect(names()).toEqual(['arnes', 'casco', 'tenis']);
    choose(f.rating, '1');
    expect(names()).toEqual(['arnes', 'botas', 'casco', 'tenis']);
    choose(f.rating, '');
    expect(names()).toHaveLength(5);
  });

  it('reads ?estrellas= from the address, with the other filters, and ignores what is not 1 to 4', () => {
    search = 'estrellas=3&disciplina=escalada';
    show(RATED);
    expect(names()).toEqual(['arnes', 'casco']);
    cleanup();
    search = 'estrellas=5';
    show(RATED);
    expect(names()).toHaveLength(5);
  });

  it('sorts the best rated first: average, then more reviews, then name, the unrated last', () => {
    show([...RATED, item('agua'), item('anillo', { average: 4.3, count: 3 })]);
    choose(f.sort, 'rating_desc');
    expect(names()).toEqual([
      'casco',
      'anillo',
      'arnes',
      'tenis',
      'botas',
      'agua',
      'mochila',
    ]);
  });

  it('keeps a filter that leaves nothing resettable, and the reset clears the threshold', () => {
    show([item('botas', { average: 2, count: 1 })]);
    choose(f.rating, '4');
    expect(screen.getByText(f.empty)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: f.reset }));
    expect(names()).toEqual(['botas']);
    expect((screen.getByLabelText(f.rating) as HTMLSelectElement).value).toBe(
      ''
    );
  });
});
