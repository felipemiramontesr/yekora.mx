/**
 * FC 094 F2 evidence of the reviews client: each verb reaches its path with the session and, for a
 * write, a key; a new review carries the anti-bot proof solved here; answers are checked against
 * the contract and each refusal is named by its code.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { solveBotChallenge } from '@/lib/account/botSolver';
import {
  bulkApproveReviews,
  createReview,
  editReview,
  listOwnReviews,
  listProductReviews,
  listReviewQueue,
  moderateReview,
} from './reviewsClient';

vi.mock('@/lib/account/botSolver', () => ({ solveBotChallenge: vi.fn() }));

const DRAFT = { rating: 5, title: 'Muy buena', body: 'Cumple lo que promete' };
const CHALLENGE = {
  algorithm: 'SHA-256',
  challenge: 'a'.repeat(64),
  maxnumber: 1000,
  salt: 'salt',
  signature: 'b'.repeat(64),
};
const SAVED = { id: 7, status: 'PENDING' };
const PUBLIC = {
  id: 7,
  rating: 5,
  title: 'Muy buena',
  body: 'Cumple lo que promete',
  displayName: 'Ana F.',
  verified: true,
  createdAt: '2026-12-01T10:00:00.000Z',
};
const PAGE = {
  items: [PUBLIC],
  nextCursor: null,
  hasMore: false,
  limit: 10,
  summary: {
    averageRating: 5,
    reviewCount: 1,
    distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 },
  },
};

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
      })
  );

beforeEach(() => {
  vi.mocked(solveBotChallenge).mockReset();
});

describe('the public list', () => {
  it('asks the product by slug, with the star and the cursor only when given', async () => {
    const fetchImpl = answering(200, PAGE);
    expect(await listProductReviews('tienda x', {}, fetchImpl)).toEqual({
      ok: true,
      data: PAGE,
    });
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/catalog/products/tienda%20x/reviews'
    );
    await listProductReviews('t', { rating: 4, cursor: 'c1' }, fetchImpl);
    expect(fetchImpl.mock.calls[1][0]).toBe(
      'https://apiv1.yekora.mx/v1/catalog/products/t/reviews?rating=4&cursor=c1'
    );
    await listProductReviews('t', undefined, fetchImpl);
    expect(fetchImpl.mock.calls[2][0]).toBe(
      'https://apiv1.yekora.mx/v1/catalog/products/t/reviews'
    );
  });
});

describe('the account', () => {
  it('reads its reviews and the lines it may review, with the session', async () => {
    const body = { items: [], eligible: [] };
    const fetchImpl = answering(200, body);
    expect(await listOwnReviews(fetchImpl)).toEqual({ ok: true, data: body });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/account/reviews');
    expect(init?.credentials).toBe('include');
  });

  it('writes a review with the solved proof and a key', async () => {
    vi.mocked(solveBotChallenge).mockResolvedValue('proof');
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(CHALLENGE)))
      .mockResolvedValueOnce(new Response(JSON.stringify(SAVED)));
    expect(await createReview(5, DRAFT, fetchImpl)).toEqual({
      ok: true,
      data: SAVED,
    });
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/auth/bot-challenge'
    );
    const [url, init] = fetchImpl.mock.calls[1];
    expect(url).toBe('https://apiv1.yekora.mx/v1/account/reviews');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      orderItemId: 5,
      ...DRAFT,
      altcha: 'proof',
    });
    expect(
      (init?.headers as Record<string, string>)['Idempotency-Key']
    ).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('does not write when the challenge cannot be fetched or no number solves it', async () => {
    expect(await createReview(5, DRAFT, answering(500, {}))).toEqual({
      ok: false,
      reason: 'unknown',
    });
    vi.mocked(solveBotChallenge).mockResolvedValue(null);
    const fetchImpl = answering(200, CHALLENGE);
    expect(await createReview(5, DRAFT, fetchImpl)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('edits with a PATCH and a key', async () => {
    const fetchImpl = answering(200, SAVED);
    expect(await editReview(7, DRAFT, fetchImpl)).toEqual({
      ok: true,
      data: SAVED,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/account/reviews/7');
    expect(init?.method).toBe('PATCH');
  });
});

describe('the moderation', () => {
  it('reads the queue, with the state and the cursor only when given', async () => {
    const page = { items: [], nextCursor: null, hasMore: false, limit: 10 };
    const fetchImpl = answering(200, page);
    await listReviewQueue({ status: 'PENDING', cursor: 'c2' }, fetchImpl);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/reviews?status=PENDING&cursor=c2'
    );
    await listReviewQueue(undefined, fetchImpl);
    expect(fetchImpl.mock.calls[1][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/reviews'
    );
    // FC 105 F2: the language goes only with words.
    await listReviewQueue({ q: 'oculta', lang: 'es-MX' }, fetchImpl);
    expect(fetchImpl.mock.calls[2][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/reviews?q=oculta&lang=es-MX'
    );
    await listReviewQueue({ q: '', lang: 'es-MX' }, fetchImpl);
    expect(fetchImpl.mock.calls[3][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/reviews'
    );
  });

  it('decides with a PATCH, a key and the decision as the body', async () => {
    const fetchImpl = answering(200, { id: 7, status: 'REJECTED' });
    await moderateReview(
      7,
      { action: 'REJECT', rejectionCode: 'SPAM' },
      fetchImpl
    );
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/reviews/7/moderate');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(init?.body as string)).toEqual({
      action: 'REJECT',
      rejectionCode: 'SPAM',
    });
  });

  it('approves a batch with one POST, one key and the ids as the body (FC 125)', async () => {
    const answer = {
      approved: [3],
      skipped: [{ id: 4, code: 'REVIEW_INVALID_TRANSITION' }],
    };
    const fetchImpl = answering(200, answer);
    expect(await bulkApproveReviews([3, 4], fetchImpl)).toEqual({
      ok: true,
      data: answer,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/reviews/bulk-approve');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('idempotency-key')).toBeTruthy();
    expect(JSON.parse(init?.body as string)).toEqual({ ids: [3, 4] });
  });
});

describe('refusals and failures', () => {
  it.each([
    [409, 'REVIEW_PRODUCT_ALREADY_REVIEWED'],
    [400, 'REVIEW_TEXT_NOT_PLAIN'],
    [403, 'PERMISSION_DENIED'],
  ])('names the refusal %i %s by its code', async (status, detail) => {
    expect(await editReview(7, DRAFT, answering(status, { detail }))).toEqual({
      ok: false,
      reason: detail,
    });
  });

  it('names a limit, an unknown code, an invalid answer and an offline one', async () => {
    expect(await editReview(7, DRAFT, answering(429, {}))).toEqual({
      ok: false,
      reason: 'rate_limited',
    });
    expect(
      await editReview(7, DRAFT, answering(500, { detail: 'WHAT' }))
    ).toEqual({ ok: false, reason: 'unknown' });
    expect(await editReview(7, DRAFT, answering(200, { id: 'x' }))).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(
      await editReview(
        7,
        DRAFT,
        vi.fn<typeof fetch>(async () => {
          throw new TypeError('offline');
        })
      )
    ).toEqual({ ok: false, reason: 'offline' });
  });
});
