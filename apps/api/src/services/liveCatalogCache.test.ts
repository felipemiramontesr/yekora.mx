import { describe, expect, it } from 'vitest';
import { createLiveCatalogCache, liveCacheControl } from './liveCatalogCache';

const T0 = Date.parse('2026-12-23T18:00:00.000Z');

/** A cache over a clock and a load the test drives by hand. */
function setup(boundary: number | null = null) {
  let clock = T0;
  const seen: Date[] = [];
  const settle: { ok: () => void; fail: (error: Error) => void }[] = [];
  const cache = createLiveCatalogCache<number>(
    (asOf) => {
      seen.push(asOf);
      const turn = seen.length;
      return new Promise((resolve, reject) => {
        settle.push({
          ok: () =>
            resolve({
              value: turn,
              nextPromoBoundary: boundary === null ? null : new Date(boundary),
            }),
          fail: reject,
        });
      });
    },
    () => new Date(clock)
  );
  return {
    cache,
    seen,
    settle,
    at: (ms: number) => {
      clock = T0 + ms;
    },
  };
}

describe('the live catalog cache (FC 128 T1.2)', () => {
  it('reads once for everyone who asks at the same time', async () => {
    const { cache, seen, settle } = setup();
    const answers = [cache.read(), cache.read(), cache.read()];
    expect(seen).toEqual([new Date(T0)]);
    settle[0].ok();
    expect((await Promise.all(answers)).map(({ value }) => value)).toEqual([
      1, 1, 1,
    ]);
  });

  it('keeps the answer 15 s from the instant it describes, not from when it arrived', async () => {
    const { cache, seen, settle, at } = setup();
    const first = cache.read();
    at(4_000);
    settle[0].ok();
    expect(await first).toEqual({ value: 1, expiresAt: T0 + 15_000 });
    at(14_999);
    expect((await cache.read()).value).toBe(1);
    at(15_000);
    const second = cache.read();
    settle[1].ok();
    expect((await second).value).toBe(2);
    expect(seen).toHaveLength(2);
  });

  it('never keeps a price past the start or the end of an offer, to the millisecond', async () => {
    const { cache, seen, settle, at } = setup(T0 + 2_500);
    const first = cache.read();
    settle[0].ok();
    expect((await first).expiresAt).toBe(T0 + 2_500);
    at(2_499);
    await cache.read();
    expect(seen).toHaveLength(1);
    at(2_500);
    void cache.read();
    expect(seen).toHaveLength(2);
  });

  it('forgets the answer when something changes', async () => {
    const { cache, settle } = setup();
    const first = cache.read();
    settle[0].ok();
    await first;
    cache.invalidate();
    const second = cache.read();
    settle[1].ok();
    expect((await second).value).toBe(2);
  });

  it('does not keep a read that started before the change', async () => {
    const { cache, seen, settle } = setup();
    const before = cache.read();
    cache.invalidate();
    const after = cache.read();
    settle[1].ok();
    expect((await after).value).toBe(2);
    settle[0].ok();
    expect((await before).value).toBe(1);
    expect((await cache.read()).value).toBe(2);
    expect(seen).toHaveLength(2);
  });

  it('tries again after a failure instead of keeping it', async () => {
    const { cache, settle } = setup();
    const broken = cache.read();
    settle[0].fail(new Error('down'));
    await expect(broken).rejects.toThrow('down');
    const next = cache.read();
    settle[1].ok();
    expect((await next).value).toBe(2);
  });
});

describe('liveCacheControl', () => {
  it.each([
    [15_000, 'public, max-age=15'],
    [14_999, 'public, max-age=14'],
    [1_000, 'public, max-age=1'],
    [999, 'no-store'],
    [-5, 'no-store'],
  ])('with %i ms left answers %s', (left, header) => {
    expect(liveCacheControl(T0 + left, new Date(T0))).toBe(header);
  });
});
