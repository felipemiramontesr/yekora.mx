// @vitest-environment jsdom
/**
 * FC 094 F2 evidence of «Mis reseñas» (T2.4, T2.6): the lines the account may review and the ones
 * it wrote, each with its state and its reason when rejected; the form opens in place and, once the
 * API keeps the review, the lists are read again; the edit closes with its 30 days or when a
 * moderator hid the review; and the queue appears only for who may moderate.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { listOrders, me } from '@/lib/api/accountClient';
import * as client from '@/lib/api/reviewsClient';
import * as live from '@/lib/catalog/livePrice';
import { AccountApp } from './AccountApp';
import { AccountReviews } from './AccountReviews';

vi.mock('@/lib/api/accountClient', () => ({
  me: vi.fn(),
  listOrders: vi.fn(),
}));
vi.mock('@/lib/api/reviewsClient');
vi.mock('@/lib/catalog/livePrice', async (original) => ({
  ...(await original<typeof import('@/lib/catalog/livePrice')>()),
  fetchLiveProduct: vi.fn(),
}));

const api = vi.mocked(client);
const catalog = vi.mocked(live);
const { account, checkout } = getMessages('es-MX');
const t = account.reviews;
const NOW = new Date('2026-12-10T10:00:00Z');
const own = (
  id: number,
  over: Partial<client.OwnReview> = {}
): client.OwnReview => ({
  id,
  slug: 'tienda',
  rating: 4,
  title: `Título ${id}`,
  body: `Opinión ${id}`,
  status: 'PUBLISHED',
  rejectionCode: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  editableUntil: '2026-12-31T10:00:00.000Z',
  ...over,
});
const lists = (
  items: client.OwnReview[],
  eligible: client.EligibleLine[] = []
) => ({ ok: true as const, data: { items, eligible } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  catalog.fetchLiveProduct.mockImplementation(async (slug) =>
    slug === 'gone' ? null : ({ name: `Producto ${slug}` } as never)
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const show = (canModerate = false) =>
  render(
    <AccountReviews
      texts={t}
      exampleLabel={account.exampleLabel}
      locale="es-MX"
      canModerate={canModerate}
    />
  );

describe('the lists', () => {
  it('opens the family of a variant with it chosen (FC 148)', async () => {
    catalog.fetchLiveProduct.mockResolvedValue({
      sku: 'BOTA-26',
      name: 'Bota — Negro, 26',
      family: { slug: 'bota', name: 'Bota', variant: 'Negro, 26' },
    } as never);
    api.listOwnReviews.mockResolvedValue(
      lists(
        [],
        [{ orderItemId: 5, orderNumber: 'YEK-2026-AB12CD34', slug: 'bota-26' }]
      )
    );
    show();
    const link = await screen.findByRole('link', { name: 'Bota — Negro, 26' });
    expect(link.getAttribute('href')).toBe('/catalogo/bota/?sku=BOTA-26');
  });

  it('shows what may be reviewed and what was written, each with the name of its product', async () => {
    api.listOwnReviews.mockResolvedValue(
      lists(
        [
          own(1),
          own(2, { status: 'REJECTED', rejectionCode: 'SPAM' }),
          own(3, { slug: 'gone' }),
        ],
        [{ orderItemId: 5, orderNumber: 'YEK-2026-AB12CD34', slug: 'mochila' }]
      )
    );
    show();
    await screen.findByText('Opinión 1');
    expect(
      screen.getByRole('link', { name: 'Producto mochila' })
    ).toHaveProperty('href', expect.stringContaining('/catalogo/mochila/'));
    expect(screen.getByText('Pedido YEK-2026-AB12CD34')).toBeTruthy();
    expect(screen.getByText(`${t.reasonLead} ${t.reasons.SPAM}`)).toBeTruthy();
    expect(screen.getByText(/^gone · /)).toBeTruthy();
    expect(
      screen.getAllByText(
        t.editableUntil.replace('{date}', '31 de diciembre de 2026')
      )
    ).toHaveLength(3);
    expect(screen.queryByText(t.moderation.title)).toBeNull();
  });

  it('says there is nothing yet, and closes the edit when the 30 days passed or it is hidden', async () => {
    api.listOwnReviews.mockResolvedValueOnce(lists([]));
    show();
    await screen.findByText(t.toReviewEmpty);
    expect(screen.getByText(t.yoursEmpty)).toBeTruthy();
    cleanup();
    api.listOwnReviews.mockResolvedValueOnce(
      lists([
        own(1, { editableUntil: '2026-12-05T10:00:00.000Z' }),
        own(2, { status: 'HIDDEN' }),
      ])
    );
    show();
    await screen.findByText('Opinión 1');
    expect(screen.getAllByText(t.editClosed)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: t.edit })).toBeNull();
  });

  it('says it could not load and retries', async () => {
    api.listOwnReviews.mockResolvedValueOnce({ ok: false, reason: 'server' });
    show();
    await screen.findByText(t.error, { exact: false });
    api.listOwnReviews.mockResolvedValueOnce(lists([own(1)]));
    fireEvent.click(screen.getByRole('button', { name: t.retry }));
    expect(await screen.findByText('Opinión 1')).toBeTruthy();
  });
});

describe('writing and editing', () => {
  it('opens the form of a line, and reads the lists again once the review is kept', async () => {
    api.listOwnReviews
      .mockResolvedValueOnce(
        lists(
          [],
          [
            {
              orderItemId: 5,
              orderNumber: 'YEK-2026-AB12CD34',
              slug: 'mochila',
            },
          ]
        )
      )
      .mockResolvedValueOnce(lists([own(9, { status: 'PENDING' })]));
    api.createReview.mockResolvedValue({
      ok: true,
      data: { id: 9, status: 'PENDING' },
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: t.write }));
    const form = screen.getByRole('form', {
      name: `${t.title}: Producto mochila`,
    });
    fireEvent.change(within(form).getByLabelText(t.form.ratingLabel), {
      target: { value: '4' },
    });
    fireEvent.change(within(form).getByLabelText(t.form.titleLabel), {
      target: { value: 'Ligera y firme' },
    });
    fireEvent.change(within(form).getByLabelText(t.form.bodyLabel), {
      target: { value: 'Aguantó tres días de trekking' },
    });
    fireEvent.click(within(form).getByRole('button', { name: t.form.submit }));
    const savedNew = t.form.savedNew.replace('{product}', 'Producto mochila');
    await screen.findByText(savedNew);
    await screen.findByText('Opinión 9');
    expect(screen.queryByRole('form')).toBeNull();
    expect(api.createReview).toHaveBeenCalledWith(5, {
      rating: 4,
      title: 'Ligera y firme',
      body: 'Aguantó tres días de trekking',
    });
  });

  it('edits a review in place and says it went back to review; the form can be closed', async () => {
    api.listOwnReviews.mockResolvedValue(lists([own(1)]));
    api.editReview.mockResolvedValue({
      ok: true,
      data: { id: 1, status: 'PENDING' },
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: t.edit }));
    fireEvent.click(screen.getByRole('button', { name: t.form.cancel }));
    expect(screen.queryByRole('form')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t.edit }));
    fireEvent.click(screen.getByRole('button', { name: t.form.submit }));
    const savedEdit = t.form.savedEdit.replace('{product}', 'Producto tienda');
    await screen.findByText(savedEdit);
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(savedEdit)).toBeNull();
    expect(api.editReview).toHaveBeenCalledWith(1, {
      rating: 4,
      title: 'Título 1',
      body: 'Opinión 1',
    });
  });
});

describe('the moderation queue', () => {
  it('appears below only for an account that may moderate', async () => {
    api.listOwnReviews.mockResolvedValue(lists([]));
    api.listReviewQueue.mockResolvedValue({
      ok: true,
      data: { items: [], nextCursor: null, hasMore: false, limit: 10 },
    });
    show(true);
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: t.moderation.title })
      ).toBeTruthy()
    );
  });
});

describe('the tab of the area (T2.6)', () => {
  const BUYER = {
    id: 'b0000000-0000-4000-8000-000000000001',
    email: 'ana@example.test',
    fullName: 'Ana Flores',
    roles: ['customer'],
    permissions: ['account:self'],
  };
  const open = () => {
    vi.mocked(listOrders).mockResolvedValue({
      ok: true,
      data: { items: [], nextCursor: null, hasMore: false, limit: 20 },
    } as never);
    api.listOwnReviews.mockResolvedValue(lists([own(1)]));
    globalThis.history.replaceState(null, '', '/cuenta/resenas/');
    render(
      <AccountApp
        locale="es-MX"
        messages={account}
        methods={checkout.method.options}
      />
    );
  };

  it('opens by its address under its breadcrumb, without the queue for a buyer', async () => {
    vi.mocked(me).mockResolvedValue({ ok: true, data: BUYER } as never);
    open();
    expect(await screen.findByText('Opinión 1')).toBeTruthy();
    const crumbs = screen.getByRole('navigation', {
      name: account.dashboard.breadcrumb,
    });
    expect(within(crumbs).getByText(account.dashboard.reviews)).toBeTruthy();
    expect(screen.queryByText(t.moderation.title)).toBeNull();
  });

  it('adds the queue for an account that may moderate', async () => {
    vi.mocked(me).mockResolvedValue({
      ok: true,
      data: {
        ...BUYER,
        roles: ['admin'],
        permissions: ['account:self', 'reviews:moderate'],
      },
    } as never);
    api.listReviewQueue.mockResolvedValue({
      ok: true,
      data: { items: [], nextCursor: null, hasMore: false, limit: 10 },
    });
    open();
    expect(
      await screen.findByRole('heading', { name: t.moderation.title })
    ).toBeTruthy();
  });
});
