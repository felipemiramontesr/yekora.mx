// @vitest-environment jsdom
/**
 * FC 094 F2 evidence of the reviews of a product (T2.2, T2.6): the summary and the latest reviews
 * are on the static page with the badge, the first name and initial and the link to the policy;
 * the star filter and «Ver más» ask the API and replace or extend the list; a failure says so and
 * retries; no text is ever read as markup.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { Product } from '@/lib/api/catalogClient';
import * as client from '@/lib/api/reviewsClient';
import { fetchLiveCatalogItem, type LiveView } from '@/lib/catalog/livePrice';
import { fill } from '@/lib/catalog/format';
import { ProductReviews } from './ProductReviews';

vi.mock('@/lib/api/reviewsClient');
vi.mock('@/lib/catalog/livePrice', () => ({ fetchLiveCatalogItem: vi.fn() }));

const api = vi.mocked(client);
const t = getMessages('es-MX').catalog.reviews;
const review = (id: number, rating: number, body = `Opinión ${id}`) => ({
  id,
  rating,
  title: `Título ${id}`,
  body,
  displayName: 'Ana F.',
  verified: true as const,
  createdAt: '2026-12-01T10:00:00.000Z',
});
const SUMMARY: NonNullable<Product['reviewSummary']> = {
  averageRating: 4.5,
  reviewCount: 4,
  recentReviews: [review(3, 5), review(2, 4)],
};
const page = (
  items: ReturnType<typeof review>[],
  nextCursor: string | null = null
) => ({
  ok: true as const,
  data: {
    items,
    nextCursor,
    hasMore: nextCursor !== null,
    limit: 10,
    summary: {
      averageRating: 4.5,
      reviewCount: 4,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 2 },
    },
  },
});

const live = vi.mocked(fetchLiveCatalogItem);
/** What the API says of the product now: its stars, or that it has none. */
const liveView = (rating?: { average: number; count: number }): LiveView => ({
  complete: true,
  entries: new Map([
    [
      'tienda',
      {
        shown: {
          priceMxnCents: 100,
          priceUsdCents: null,
          regularPriceMxnCents: null,
        },
        availability: 'ok',
        ...(rating === undefined ? {} : { rating }),
      },
    ],
  ]),
});

// Unless a test says otherwise the API does not answer, so the page keeps its build.
beforeEach(() => {
  live.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const show = (
  summary: Product['reviewSummary'],
  locale: 'es-MX' | 'en' = 'es-MX'
) =>
  render(
    <ProductReviews
      slug="tienda"
      locale={locale}
      texts={getMessages(locale).catalog.reviews}
      summary={summary}
    />
  );

describe('what the static page carries', () => {
  it('draws the average, the count and the latest reviews, without a script', () => {
    const html = renderToStaticMarkup(
      <ProductReviews
        slug="tienda"
        locale="es-MX"
        texts={t}
        summary={SUMMARY}
      />
    );
    expect(html).toContain('4.5 de 5');
    expect(html).toContain('4 reseñas');
    expect(html).toContain('Opinión 3');
    expect(html).toContain('Opinión 2');
    expect(html).toContain('Ana F.');
    expect(html).toContain('Compra verificada');
    expect(html).toContain('href="/terminos/#politica-de-resenas"');
    expect(html).not.toContain('dangerouslySetInnerHTML');
  });

  it('says which size or color each review of a family is of, in its language (FC 148)', () => {
    const summary = {
      ...SUMMARY,
      recentReviews: [
        { ...review(3, 5), variant: { 'es-MX': 'Negro, 26', en: 'Black, 26' } },
        review(2, 4),
      ],
    };
    show(summary);
    expect(screen.getAllByText(/Negro, 26/u)).toHaveLength(1);
    cleanup();
    show(summary, 'en');
    expect(screen.getByText(/Black, 26/u)).toBeTruthy();
  });

  it('writes the average in English and links the English policy', () => {
    show(SUMMARY, 'en');
    expect(screen.getByText('4.5 out of 5')).toBeTruthy();
    expect(screen.getByText('4 reviews')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Read our review policy' })
    ).toHaveProperty(
      'href',
      expect.stringContaining('/en/terms/#review-policy')
    );
  });

  it('says «1 reseña» for one, and offers no more when all are shown', () => {
    show({ averageRating: 5, reviewCount: 1, recentReviews: [review(1, 5)] });
    expect(screen.getByText('1 reseña')).toBeTruthy();
    expect(screen.queryByText(t.showMore)).toBeNull();
  });

  it('says there are none, without a filter, and still links the policy', () => {
    show(undefined);
    expect(screen.getByText(t.empty)).toBeTruthy();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getByRole('link', { name: t.policyLink })).toBeTruthy();
  });

  it('reads a text as text, never as markup', () => {
    show({
      averageRating: 5,
      reviewCount: 1,
      recentReviews: [review(1, 5, '<img src=x onerror=alert(1)>')],
    });
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('the star filter and «Ver más»', () => {
  it('asks the API for one star count and shows what it answers', async () => {
    api.listProductReviews.mockResolvedValue(
      page([review(9, 5, 'Solo cinco')])
    );
    show(SUMMARY);
    const group = screen.getByRole('group', { name: t.filterLabel });
    fireEvent.click(within(group).getByRole('button', { name: '5 estrellas' }));
    await screen.findByText('Solo cinco');
    expect(api.listProductReviews).toHaveBeenCalledWith('tienda', {
      rating: 5,
    });
    expect(
      within(group)
        .getByRole('button', { name: '5 estrellas' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(screen.queryByText('Opinión 3')).toBeNull();
  });

  it('names the single star, goes back to all, and says when none has that rating', async () => {
    api.listProductReviews.mockResolvedValue(page([]));
    show(SUMMARY);
    fireEvent.click(screen.getByRole('button', { name: '1 estrella' }));
    await screen.findByText(t.noneForFilter);
    api.listProductReviews.mockResolvedValue(page([review(5, 3, 'Todas')]));
    fireEvent.click(screen.getByRole('button', { name: t.filterAll }));
    await screen.findByText('Todas');
    expect(api.listProductReviews).toHaveBeenLastCalledWith('tienda', {});
  });

  it('shows more: the first request replaces the snapshot, the next ones add', async () => {
    api.listProductReviews
      .mockResolvedValueOnce(page([review(4, 5), review(3, 5)], 'c1'))
      .mockResolvedValueOnce(page([review(1, 2, 'La última')]));
    show(SUMMARY);
    fireEvent.click(screen.getByRole('button', { name: t.showMore }));
    await screen.findByText('Opinión 4');
    expect(api.listProductReviews).toHaveBeenNthCalledWith(1, 'tienda', {});
    fireEvent.click(screen.getByRole('button', { name: t.showMore }));
    await screen.findByText('La última');
    expect(api.listProductReviews).toHaveBeenNthCalledWith(2, 'tienda', {
      cursor: 'c1',
    });
    expect(screen.getByText('Opinión 4')).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.showMore })).toBeNull();
  });

  it('says it could not load, keeps what was there and retries', async () => {
    api.listProductReviews.mockResolvedValueOnce({
      ok: false,
      reason: 'server',
    });
    show(SUMMARY);
    fireEvent.click(screen.getByRole('button', { name: '4 estrellas' }));
    await screen.findByText(t.error, { exact: false });
    expect(screen.getByText('Opinión 3')).toBeTruthy();
    api.listProductReviews.mockResolvedValue(page([review(8, 4, 'Ya cargó')]));
    fireEvent.click(screen.getByRole('button', { name: t.retry }));
    await waitFor(() => expect(screen.getByText('Ya cargó')).toBeTruthy());
    expect(api.listProductReviews).toHaveBeenLastCalledWith('tienda', {
      rating: 4,
    });
  });

  it('says it is loading while the API answers', async () => {
    const gate = Promise.withResolvers<ReturnType<typeof page>>();
    api.listProductReviews.mockReturnValue(gate.promise as never);
    show(SUMMARY);
    fireEvent.click(screen.getByRole('button', { name: '3 estrellas' }));
    expect(await screen.findByText(t.loading)).toBeTruthy();
    gate.resolve(page([review(6, 3)]));
    await waitFor(() => expect(screen.queryByText(t.loading)).toBeNull());
  });
});

describe('the reviews of now (FC 128)', () => {
  it('replaces the summary and the list when they are no longer the ones of the build', async () => {
    live.mockResolvedValue(liveView({ average: 4.3, count: 6 }));
    api.listProductReviews.mockResolvedValue(page([review(9, 4, 'Reciente')]));
    show(SUMMARY);
    expect(await screen.findByText('4.3 de 5')).toBeTruthy();
    expect(screen.getByText('6 reseñas')).toBeTruthy();
    expect(await screen.findByText('Reciente')).toBeTruthy();
    expect(screen.queryByText('Opinión 3')).toBeNull();
    expect(api.listProductReviews).toHaveBeenCalledExactlyOnceWith(
      'tienda',
      {}
    );
  });

  it('shows the first review of a product the build had none for', async () => {
    live.mockResolvedValue(liveView({ average: 5, count: 1 }));
    api.listProductReviews.mockResolvedValue(page([review(9, 5, 'Primera')]));
    show(undefined);
    expect(await screen.findByText('Primera')).toBeTruthy();
    expect(screen.queryByText(t.empty)).toBeNull();
  });

  it('asks for nothing when the summary is still the same', async () => {
    live.mockResolvedValue(liveView({ average: 4.5, count: 4 }));
    show(SUMMARY);
    await live.mock.results[0].value;
    expect(screen.getByText('Opinión 3')).toBeTruthy();
    expect(api.listProductReviews).not.toHaveBeenCalled();
  });

  it('says there are none when the last one was hidden', async () => {
    live.mockResolvedValue(liveView());
    show(SUMMARY);
    expect(await screen.findByText(t.empty)).toBeTruthy();
    expect(screen.queryByText('Opinión 3')).toBeNull();
  });

  it('never replaces the list the visitor already asked for', async () => {
    const pending = Promise.withResolvers<LiveView | null>();
    live.mockReturnValue(pending.promise);
    api.listProductReviews.mockResolvedValue(page([review(5, 5, 'Elegida')]));
    show(SUMMARY);
    fireEvent.click(
      screen.getByRole('button', { name: fill(t.filterMany, { n: 5 }) })
    );
    expect(await screen.findByText('Elegida')).toBeTruthy();
    pending.resolve(liveView({ average: 4.3, count: 6 }));
    expect(await screen.findByText('6 reseñas')).toBeTruthy();
    expect(api.listProductReviews).toHaveBeenCalledOnce();
  });
});
