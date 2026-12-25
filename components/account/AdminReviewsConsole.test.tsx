// @vitest-environment jsdom
/**
 * FC 094 F2 evidence of the moderation console (T2.4): the queue by state, oldest first; each
 * state offers only the actions the API's gate lets through; a rejection asks for a reason of the
 * closed catalog and a note only with «Otro motivo»; a row leaves a filtered list when it changes
 * state; refusals and failures are said and the stars never decide anything. FC 125 T2.5: the
 * pending reviews are ticked, up to 50, and approved in one request.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { fill } from '@/lib/catalog/format';
import * as client from '@/lib/api/reviewsClient';
import { AdminReviewsConsole } from './AdminReviewsConsole';

vi.mock('@/lib/api/reviewsClient');

const api = vi.mocked(client);
const { account } = getMessages('es-MX');
const t = account.reviews;
const m = t.moderation;
/** What a decision says once applied, for the review of the fixture with that id. */
const said = (template: string, id: number) =>
  fill(template, { title: `Título ${id}`, author: 'Ana F.' });
/** The same, for a change that moves the stars of the store: it says they update alone (FC 132). */
const saidToPublish = (template: string, id: number) =>
  `${said(template, id)} ${m.publishReminder}`;
const row = (
  id: number,
  status: 'PENDING' | 'PUBLISHED' | 'REJECTED' | 'HIDDEN',
  over: Partial<client.AdminReview> = {}
): client.AdminReview => ({
  id,
  slug: 'tienda',
  rating: 1,
  title: `Título ${id}`,
  body: `Opinión ${id}`,
  displayName: 'Ana F.',
  createdAt: '2026-12-01T10:00:00.000Z',
  locale: 'es-MX',
  status,
  rejectionCode: null,
  rejectionReason: null,
  moderatedAt: null,
  ...over,
});
const page = (
  items: client.AdminReview[],
  nextCursor: string | null = null
) => ({
  ok: true as const,
  data: { items, nextCursor, hasMore: nextCursor !== null, limit: 10 },
});

/** What every read sends when nothing was searched. */
const WORDLESS = { q: '', lang: 'es-MX' };

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const show = () =>
  render(
    <AdminReviewsConsole
      texts={t}
      exampleLabel={account.exampleLabel}
      locale="es-MX"
    />
  );
const card = (title: string) =>
  screen.getByText(title).closest('li') as HTMLElement;

describe('the queue', () => {
  it('opens on the reviews waiting, oldest first, with what each state allows', async () => {
    api.listReviewQueue.mockResolvedValue(
      page([
        row(1, 'PENDING'),
        row(2, 'PUBLISHED'),
        row(3, 'HIDDEN'),
        row(4, 'REJECTED', {
          rejectionCode: 'OTHER',
          rejectionReason: 'Nombra a alguien',
        }),
        row(5, 'REJECTED', { rejectionCode: 'SPAM' }),
      ])
    );
    show();
    await screen.findByText('Opinión 1');
    expect(api.listReviewQueue).toHaveBeenCalledWith({
      status: 'PENDING',
      ...WORDLESS,
    });
    // A one-star review is judged like any other: the stars decide nothing here.
    const labels = (title: string) =>
      within(card(title))
        .queryAllByRole('button')
        .map((b) => b.textContent);
    expect(labels('Opinión 1')).toEqual([m.approve, m.reject]);
    expect(labels('Opinión 2')).toEqual([m.hide]);
    expect(labels('Opinión 3')).toEqual([m.restore]);
    expect(labels('Opinión 4')).toEqual([]);
    expect(screen.getByText(/Nombra a alguien/)).toBeTruthy();
  });

  it('says it is empty, loads more by cursor and asks all states', async () => {
    api.listReviewQueue.mockResolvedValueOnce(page([]));
    show();
    await screen.findByText(m.empty);
    api.listReviewQueue.mockResolvedValueOnce(page([row(1, 'PENDING')], 'c1'));
    fireEvent.change(screen.getByLabelText(m.filterLabel), {
      target: { value: '' },
    });
    await screen.findByText('Opinión 1');
    expect(api.listReviewQueue).toHaveBeenLastCalledWith(WORDLESS);
    api.listReviewQueue.mockResolvedValueOnce(page([row(2, 'PENDING')]));
    fireEvent.click(screen.getByRole('button', { name: m.more }));
    await screen.findByText('Opinión 2');
    expect(api.listReviewQueue).toHaveBeenLastCalledWith({
      ...WORDLESS,
      cursor: 'c1',
    });
    expect(screen.getByText('Opinión 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: m.more })).toBeNull();
  });

  it('searches on the server, says when nothing holds the words, and loads more of the search (FC 105 F2)', async () => {
    api.listReviewQueue.mockResolvedValue(page([row(1, 'PENDING')]));
    show();
    await screen.findByText('Opinión 1');
    api.listReviewQueue.mockResolvedValue(page([]));
    fireEvent.change(screen.getByLabelText(m.search.label), {
      target: { value: ' spam ' },
    });
    expect(await screen.findByText(m.search.noMatches)).toBeTruthy();
    expect(screen.queryByText(m.empty)).toBeNull();
    expect(api.listReviewQueue).toHaveBeenLastCalledWith({
      status: 'PENDING',
      q: 'spam',
      lang: 'es-MX',
    });
    api.listReviewQueue.mockResolvedValueOnce(page([row(3, 'PENDING')], 'c3'));
    fireEvent.change(screen.getByLabelText(m.search.label), {
      target: { value: 'tienda' },
    });
    await screen.findByText('Opinión 3');
    api.listReviewQueue.mockResolvedValueOnce(page([row(4, 'PENDING')]));
    fireEvent.click(screen.getByRole('button', { name: m.more }));
    await screen.findByText('Opinión 4');
    expect(api.listReviewQueue).toHaveBeenLastCalledWith({
      status: 'PENDING',
      q: 'tienda',
      lang: 'es-MX',
      cursor: 'c3',
    });
  });

  it('says it could not load and retries', async () => {
    api.listReviewQueue.mockResolvedValueOnce({ ok: false, reason: 'server' });
    show();
    await screen.findByText(m.error, { exact: false });
    api.listReviewQueue.mockResolvedValueOnce(page([row(1, 'PENDING')]));
    fireEvent.click(screen.getByRole('button', { name: m.retry }));
    expect(await screen.findByText('Opinión 1')).toBeTruthy();
  });
});

describe('deciding', () => {
  it('approves, and the row leaves the list of waiting reviews', async () => {
    api.listReviewQueue.mockResolvedValue(
      page([row(1, 'PENDING'), row(2, 'PENDING')])
    );
    api.moderateReview.mockResolvedValue({
      ok: true,
      data: { id: 1, status: 'PUBLISHED' },
    });
    show();
    await screen.findByText('Opinión 1');
    fireEvent.click(
      within(card('Opinión 1')).getByRole('button', { name: m.approve })
    );
    // While the API answers, the notice names the review and the actions wait.
    expect(screen.getByText(said(m.applyingNotice, 1))).toBeTruthy();
    expect(
      (
        within(card('Opinión 2')).getByRole('button', {
          name: m.approve,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    await screen.findByText(saidToPublish(m.approved, 1));
    fireEvent.click(screen.getByRole('button', { name: m.dismiss }));
    expect(screen.queryByText(saidToPublish(m.approved, 1))).toBeNull();
    expect(api.moderateReview).toHaveBeenCalledWith(1, { action: 'APPROVE' });
    expect(screen.queryByText('Opinión 1')).toBeNull();
    expect(screen.getByText('Opinión 2')).toBeTruthy();
  });

  it('keeps the row, with its new state, when the list shows every state', async () => {
    api.listReviewQueue.mockResolvedValue(page([row(2, 'PUBLISHED')]));
    api.moderateReview.mockResolvedValue({
      ok: true,
      data: { id: 2, status: 'HIDDEN' },
    });
    show();
    await screen.findByText('Opinión 2');
    fireEvent.change(screen.getByLabelText(m.filterLabel), {
      target: { value: '' },
    });
    await waitFor(() =>
      expect(api.listReviewQueue).toHaveBeenLastCalledWith(WORDLESS)
    );
    fireEvent.click(
      within(card('Opinión 2')).getByRole('button', { name: m.hide })
    );
    await screen.findByText(saidToPublish(m.hidden, 2));
    expect(
      within(card('Opinión 2')).getByRole('button', { name: m.restore })
    ).toBeTruthy();
  });

  it('rejects with a reason of the catalog, and a note only for «Otro motivo»', async () => {
    api.listReviewQueue.mockResolvedValue(page([row(1, 'PENDING')]));
    api.moderateReview.mockResolvedValue({
      ok: true,
      data: { id: 1, status: 'REJECTED' },
    });
    show();
    await screen.findByText('Opinión 1');
    fireEvent.click(
      within(card('Opinión 1')).getByRole('button', { name: m.reject })
    );
    expect(screen.queryByLabelText(m.noteLabel)).toBeNull();
    fireEvent.change(screen.getByLabelText(m.reasonLabel), {
      target: { value: 'OTHER' },
    });
    fireEvent.change(screen.getByLabelText(m.noteLabel), {
      target: { value: ' Nombra a alguien ' },
    });
    fireEvent.click(screen.getByRole('button', { name: m.confirmReject }));
    await screen.findByText(said(m.rejected, 1));
    expect(api.moderateReview).toHaveBeenCalledWith(1, {
      action: 'REJECT',
      rejectionCode: 'OTHER',
      rejectionReason: 'Nombra a alguien',
    });
  });

  it('sends a reason alone without a note, and can close the form', async () => {
    api.listReviewQueue.mockResolvedValue(page([row(1, 'PENDING')]));
    api.moderateReview.mockResolvedValue({
      ok: false,
      reason: 'REVIEW_REASON_REQUIRED',
    });
    show();
    await screen.findByText('Opinión 1');
    fireEvent.click(
      within(card('Opinión 1')).getByRole('button', { name: m.reject })
    );
    fireEvent.click(screen.getByRole('button', { name: m.cancel }));
    expect(screen.queryByLabelText(m.reasonLabel)).toBeNull();
    fireEvent.click(
      within(card('Opinión 1')).getByRole('button', { name: m.reject })
    );
    fireEvent.change(screen.getByLabelText(m.reasonLabel), {
      target: { value: 'SPAM' },
    });
    fireEvent.click(screen.getByRole('button', { name: m.confirmReject }));
    await screen.findByText(m.errors.REVIEW_REASON_REQUIRED);
    expect(api.moderateReview).toHaveBeenCalledWith(1, {
      action: 'REJECT',
      rejectionCode: 'SPAM',
    });
    expect(screen.getByText('Opinión 1')).toBeTruthy();
  });

  it('says a refusal by its code and anything else in general terms', async () => {
    api.listReviewQueue.mockResolvedValue(page([row(1, 'PENDING')]));
    api.moderateReview.mockResolvedValueOnce({
      ok: false,
      reason: 'REVIEW_INVALID_TRANSITION',
    });
    show();
    await screen.findByText('Opinión 1');
    fireEvent.click(
      within(card('Opinión 1')).getByRole('button', { name: m.approve })
    );
    await screen.findByText(m.errors.REVIEW_INVALID_TRANSITION);
    api.moderateReview.mockResolvedValueOnce({ ok: false, reason: 'offline' });
    fireEvent.click(
      within(card('Opinión 1')).getByRole('button', { name: m.approve })
    );
    expect(await screen.findByText(m.errors.unknown)).toBeTruthy();
  });
});

describe('approving several at once (FC 125 T2.5)', () => {
  const tick = (id: number) =>
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: fill(m.selectOne, { title: `Título ${id}`, author: 'Ana F.' }),
      })
    );
  const bulk = (count: number) =>
    screen.getByRole('button', {
      name: fill(m.bulkApprove, { count }),
    }) as HTMLButtonElement;
  const all = () =>
    screen.getByRole('checkbox', {
      name: fill(m.selectAll, { max: 50 }),
    }) as HTMLInputElement;

  it('ticks only the pending reviews, approves them in one request, says what was skipped and reads the queue again', async () => {
    api.listReviewQueue.mockResolvedValueOnce(
      page([row(1, 'PENDING'), row(2, 'PENDING'), row(3, 'PUBLISHED')])
    );
    api.listReviewQueue.mockResolvedValueOnce(page([]));
    api.bulkApproveReviews.mockResolvedValue({
      ok: true,
      data: {
        approved: [1],
        skipped: [{ id: 2, code: 'REVIEW_INVALID_TRANSITION' }],
      },
    });
    show();
    await screen.findByText('Opinión 3');
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(within(card('Opinión 3')).queryByRole('checkbox')).toBeNull();
    expect(bulk(0).disabled).toBe(true);
    tick(1);
    tick(2);
    tick(2);
    tick(2);
    fireEvent.click(bulk(2));
    expect(screen.getByText(fill(m.bulkApplying, { count: 2 }))).toBeTruthy();
    expect(
      await screen.findByText(
        `${fill(m.bulkDone, { approved: 1, count: 2 })} ${fill(m.bulkSkipped, { skipped: 1 })} ${m.publishReminder}`
      )
    ).toBeTruthy();
    expect(api.bulkApproveReviews).toHaveBeenCalledWith([1, 2]);
    expect(api.moderateReview).not.toHaveBeenCalled();
    await screen.findByText(m.empty);
    expect(api.listReviewQueue).toHaveBeenCalledTimes(2);
    expect(api.listReviewQueue).toHaveBeenLastCalledWith({
      status: 'PENDING',
      ...WORDLESS,
    });
  });

  it('selects up to 50 with one box, keeps the rest unticked, and clears them all', async () => {
    const many = Array.from({ length: 52 }, (_, i) => row(i + 1, 'PENDING'));
    api.listReviewQueue.mockResolvedValue(page(many));
    show();
    await screen.findByText('Opinión 52');
    fireEvent.click(all());
    expect(all().checked).toBe(true);
    expect(bulk(50).disabled).toBe(false);
    expect(screen.getByText(fill(m.bulkLimit, { max: 50 }))).toBeTruthy();
    const last = within(card('Opinión 52')).getByRole(
      'checkbox'
    ) as HTMLInputElement;
    expect([last.checked, last.disabled]).toEqual([false, true]);
    fireEvent.click(last);
    expect(bulk(50)).toBeTruthy();
    tick(1);
    expect(bulk(49)).toBeTruthy();
    tick(52);
    expect(bulk(50)).toBeTruthy();
    fireEvent.click(all());
    expect([all().checked, bulk(0).disabled]).toEqual([false, true]);
  });

  it('says a refused batch and keeps the selection; publishes nothing to remind when nothing was approved', async () => {
    api.listReviewQueue.mockResolvedValue(page([row(1, 'PENDING')]));
    api.bulkApproveReviews.mockResolvedValueOnce({
      ok: false,
      reason: 'PERMISSION_DENIED',
    });
    show();
    await screen.findByText('Opinión 1');
    tick(1);
    fireEvent.click(bulk(1));
    expect(await screen.findByText(m.errors.PERMISSION_DENIED)).toBeTruthy();
    expect(bulk(1).disabled).toBe(false);
    api.bulkApproveReviews.mockResolvedValueOnce({
      ok: true,
      data: {
        approved: [],
        skipped: [{ id: 1, code: 'REVIEW_NOT_FOUND' }],
      },
    });
    fireEvent.click(bulk(1));
    expect(
      await screen.findByText(
        `${fill(m.bulkDone, { approved: 0, count: 1 })} ${fill(m.bulkSkipped, { skipped: 1 })}`
      )
    ).toBeTruthy();
    tick(1);
    api.bulkApproveReviews.mockResolvedValueOnce({
      ok: true,
      data: { approved: [1], skipped: [] },
    });
    fireEvent.click(bulk(1));
    expect(
      await screen.findByText(
        `${fill(m.bulkDone, { approved: 1, count: 1 })} ${m.publishReminder}`
      )
    ).toBeTruthy();
  });
});
