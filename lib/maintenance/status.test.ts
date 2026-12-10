/**
 * FC 099 F1 evidence of the public status: it reads `/v1/status` without a session and fails open,
 * so neither the site nor the counter ever block on it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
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

describe('subscribeStoreStatus and storeStatusSnapshot (FC 099 F2)', () => {
  /** A fresh copy of the module, so each case starts before the page's one read. */
  async function freshStore() {
    vi.resetModules();
    return import('./status');
  }

  /** The global fetch answering these statuses in order, the last one from then on. */
  function serving(...statuses: unknown[]) {
    const spy = vi.spyOn(globalThis, 'fetch');
    for (const maintenance of statuses) {
      spy.mockImplementationOnce(async () => Response.json({ maintenance }));
    }
    return spy;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is open before the first read, reads once for every follower and tells them all; a far end is read again within the hour', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-12-10T18:00:00.000Z'));
    const spy = serving(
      { ...CLOSED, endsAt: '2099-01-01T00:00:00.000Z' },
      OPEN
    );
    const store = await freshStore();
    expect(store.storeStatusSnapshot()).toEqual(OPEN);
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = store.subscribeStoreStatus(first);
    store.subscribeStoreStatus(second);
    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    expect(first).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.storeStatusSnapshot().active).toBe(true);
    stopFirst();
    store.subscribeStoreStatus(vi.fn());
    expect(spy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(2));
    expect(first).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(store.storeStatusSnapshot()).toEqual(OPEN);
  });

  it('reads again a second after the announced end, so the store reopens by itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-12-10T18:00:00.000Z'));
    const spy = serving(CLOSED, OPEN);
    const store = await freshStore();
    const listener = vi.fn();
    store.subscribeStoreStatus(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    expect(store.storeStatusSnapshot()).toEqual(CLOSED);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(spy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    expect(store.storeStatusSnapshot()).toEqual(OPEN);
  });

  it('reads again at once when the end has already passed, and never loops on an end it cannot read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-12-10T19:00:00.000Z'));
    const spy = serving(CLOSED, { ...CLOSED, endsAt: 'later' });
    const store = await freshStore();
    const listener = vi.fn();
    store.subscribeStoreStatus(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
