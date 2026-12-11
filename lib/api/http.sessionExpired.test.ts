/**
 * FC 101 F1 evidence (T2.1): only a 401 whose detail is `SESSION_INVALID_OR_EXPIRED`, met by
 * {@link sessionRequest}, tells the listeners that the session is gone; the typed answer stays
 * the same, and the sign-out and the checkout never tell them (O1).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { logout, forgetDevice } from './accountClient';
import { submitCheckout } from './checkoutClient';
import { onSessionExpired, sessionRequest } from './http';
import type { CheckoutRequest } from '@/lib/checkout/checkoutTypes';

const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(async () => Response.json(body, { status }));

/** One request of the panel through sessionRequest, with this answer. */
const ask = (fetchImpl: typeof fetch) =>
  sessionRequest(
    fetchImpl,
    '/v1/admin/users',
    { method: 'GET', headers: { Accept: 'application/json' } },
    1_000,
    z.object({}),
    (_status, body) => (body as { detail: string }).detail
  );

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
});

/** Listens, and stops listening after the test. */
function listen() {
  const heard = vi.fn();
  stops.push(onSessionExpired(heard));
  return heard;
}

describe('onSessionExpired (FC 101 T2.1)', () => {
  it('hears a 401 SESSION_INVALID_OR_EXPIRED once, and the answer is still the refusal', async () => {
    const heard = listen();
    await expect(
      ask(answering(401, { detail: 'SESSION_INVALID_OR_EXPIRED' }))
    ).resolves.toEqual({ ok: false, reason: 'SESSION_INVALID_OR_EXPIRED' });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, { detail: 'INVALID_CODE' }],
    [401, { detail: 'INVALID_CREDENTIALS' }],
    [403, { detail: 'PERMISSION_DENIED' }],
    [503, { detail: 'STORE_MAINTENANCE' }],
    [401, 'not an object'],
  ])('stays quiet on %s %j', async (status, body) => {
    const heard = listen();
    await ask(answering(status, body));
    expect(heard).not.toHaveBeenCalled();
  });

  it('stays quiet without an answer, and after the listener stopped', async () => {
    const heard = vi.fn();
    const stop = onSessionExpired(heard);
    await ask(
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('network down');
      })
    );
    stop();
    await ask(answering(401, { detail: 'SESSION_INVALID_OR_EXPIRED' }));
    expect(heard).not.toHaveBeenCalled();
  });

  it('never hears the sign-out, «forget this device» or the checkout of a guest (O1)', async () => {
    const heard = listen();
    const gone = () => answering(401, { detail: 'SESSION_INVALID_OR_EXPIRED' });
    await logout({ fetchImpl: gone() });
    await forgetDevice({ fetchImpl: gone() });
    await submitCheckout(
      { method: 'CARD' } as unknown as CheckoutRequest,
      'es-MX',
      {
        fetchImpl: gone(),
      }
    );
    expect(heard).not.toHaveBeenCalled();
  });
});
