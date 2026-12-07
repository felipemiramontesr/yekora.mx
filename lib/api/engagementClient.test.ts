/**
 * FC 093 evidence of the engagement client: each verb reaches its path with the session and, for
 * a write, a key; the answers are checked against the contract; each refusal is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  addEngagement,
  listEngagement,
  removeEngagement,
} from './engagementClient';

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
      })
  );

describe('the lists', () => {
  it.each(['wishlist', 'stock-alerts'] as const)(
    'reads %s with the session',
    async (list) => {
      const fetchImpl = answering(200, {
        items: [{ slug: 'tienda', addedAt: '2026-12-07T10:00:00.000Z' }],
      });
      const answer = await listEngagement(list, fetchImpl);
      expect(answer).toEqual({
        ok: true,
        data: {
          items: [{ slug: 'tienda', addedAt: '2026-12-07T10:00:00.000Z' }],
        },
      });
      const [url, init] = fetchImpl.mock.calls[0];
      expect(url).toBe(`https://apiv1.yekora.mx/v1/account/${list}`);
      expect(init?.credentials).toBe('include');
    }
  );

  it('says the answer is invalid when it is outside the contract', async () => {
    expect(
      await listEngagement('wishlist', answering(200, { items: 3 }))
    ).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });
});

describe('the writes', () => {
  it('adds with a PUT and a key, and encodes the slug', async () => {
    const fetchImpl = answering(200, { saved: true });
    expect(await addEngagement('wishlist', 'a b', fetchImpl)).toEqual({
      ok: true,
      data: { saved: true },
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/account/wishlist/a%20b');
    expect(init?.method).toBe('PUT');
    expect(
      (init?.headers as Record<string, string>)['Idempotency-Key']
    ).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('removes with a DELETE that answers nothing', async () => {
    const fetchImpl = answering(204);
    expect(await removeEngagement('stock-alerts', 'tienda', fetchImpl)).toEqual(
      {
        ok: true,
        data: undefined,
      }
    );
    expect(fetchImpl.mock.calls[0][1]?.method).toBe('DELETE');
  });

  it.each([
    [404, 'PRODUCT_NOT_FOUND'],
    [409, 'ENGAGEMENT_PRODUCT_INELIGIBLE'],
    [409, 'ENGAGEMENT_CAP_REACHED'],
    [401, 'SESSION_INVALID_OR_EXPIRED'],
  ])('names the refusal %i %s', async (status, detail) => {
    expect(
      await addEngagement('stock-alerts', 'x', answering(status, { detail }))
    ).toEqual({ ok: false, reason: detail });
  });

  it('names the limit, an unknown refusal and a lost connection', async () => {
    expect(await addEngagement('wishlist', 'x', answering(429, {}))).toEqual({
      ok: false,
      reason: 'rate_limited',
    });
    expect(await addEngagement('wishlist', 'x', answering(500, {}))).toEqual({
      ok: false,
      reason: 'unknown',
    });
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError('network');
    });
    expect(await removeEngagement('wishlist', 'x', offline)).toEqual({
      ok: false,
      reason: 'offline',
    });
  });
});
