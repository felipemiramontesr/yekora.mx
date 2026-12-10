/**
 * FC 099 F1 evidence of the public status: it reads `/v1/status` without a session and fails open,
 * so neither the site nor the counter ever block on it.
 */
import { describe, expect, it, vi } from 'vitest';
import { readStoreStatus } from './status';

const OPEN = { active: false, endsAt: null, message: { es: '', en: '' } };
const CLOSED = {
  active: true,
  endsAt: '2026-12-10T18:30:00.000Z',
  message: { es: 'Volvemos pronto.', en: 'Back soon.' },
};

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
      })
  );

describe('readStoreStatus', () => {
  it('reads the window from the public status, never cached and without the session', async () => {
    const fetchImpl = answering(200, { maintenance: CLOSED });
    expect(await readStoreStatus(fetchImpl)).toEqual(CLOSED);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/status');
    expect(init?.cache).toBe('no-store');
    expect(init?.credentials).toBeUndefined();
  });

  it.each([
    ['a refusal', answering(503)],
    ['an answer outside the contract', answering(200, { maintenance: 'x' })],
    [
      'no network',
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('offline');
      }),
    ],
  ])('reads %s as the store open', async (_, fetchImpl) => {
    expect(await readStoreStatus(fetchImpl)).toEqual(OPEN);
  });

  it('uses the global fetch by default', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ maintenance: OPEN }), { status: 200 })
      );
    expect(await readStoreStatus()).toEqual(OPEN);
    spy.mockRestore();
  });
});
