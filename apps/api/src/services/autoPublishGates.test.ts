/**
 * FC 130 evidence: the four truth tables of the automatic publication, row by row (T1.1 to T1.4),
 * with every threshold checked one millisecond before and at the moment it names.
 */
import { describe, expect, it } from 'vitest';
import {
  afterFailure,
  cooledDown,
  decideAutoPublish,
  decideEditorialBatch,
  decideFailureRetry,
  decideManualPublish,
  editorialWindowElapsed,
  failuresExhausted,
  isEditorialWrite,
} from './autoPublishGates';

const NOW = new Date('2026-12-24T18:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

/** Every combination of n booleans, from all true to all false. */
const rows = (n: number) =>
  Array.from({ length: 2 ** n }, (_, i) =>
    Array.from({ length: n }, (_bit, j) => ((i >> (n - 1 - j)) & 1) === 0)
  );

describe('T1.1 · decideAutoPublish', () => {
  it.each(rows(4))('H=%s C=%s I=%s F=%s', (h, c, i, f) => {
    expect(
      decideAutoPublish({
        hashChanged: h,
        cooledDown: c,
        idle: i,
        retryPermitted: f,
      })
    ).toBe(h && c && i && f ? 'AUTO_PUBLISH_DISPATCH' : 'AUTO_PUBLISH_SKIP');
  });

  it('C: ten minutes since the last publication, or none at all', () => {
    expect(cooledDown(null, NOW)).toBe(true);
    expect(cooledDown(ago(599_999), NOW)).toBe(false);
    expect(cooledDown(ago(600_000), NOW)).toBe(true);
  });
});

describe('T1.2 · decideEditorialBatch', () => {
  it.each(rows(3))('E=%s P=%s D=%s', (editorial, pending, windowElapsed) => {
    expect(decideEditorialBatch({ editorial, pending, windowElapsed })).toBe(
      editorial && pending && windowElapsed
        ? 'EDITORIAL_BATCH_READY'
        : 'EDITORIAL_BATCH_WAIT'
    );
  });

  it('D: two minutes without edits', () => {
    expect(editorialWindowElapsed(ago(200_000), ago(119_999), NOW)).toBe(false);
    expect(editorialWindowElapsed(ago(200_000), ago(120_000), NOW)).toBe(true);
  });

  it('D: ten minutes since the first edit, even while someone keeps editing', () => {
    expect(editorialWindowElapsed(ago(599_999), ago(1), NOW)).toBe(false);
    expect(editorialWindowElapsed(ago(600_000), ago(1), NOW)).toBe(true);
    expect(editorialWindowElapsed(ago(599_999), null, NOW)).toBe(false);
  });

  it.each([
    ['POST', '/v1/admin/catalog/products', 201],
    ['PATCH', '/v1/admin/catalog/products/7', 200],
    ['PUT', '/v1/admin/catalog/products/7/media?x=1', 200],
    ['POST', '/v1/admin/catalog/brands', 201],
    ['PATCH', '/v1/admin/catalog/facet-groups/2', 200],
    ['PATCH', '/v1/admin/catalog/facet-values/2', 200],
  ])('E: %s %s is editorial', (method, url, status) => {
    expect(isEditorialWrite(method, url, status)).toBe(true);
  });

  it.each([
    ['a read', 'GET', '/v1/admin/catalog/products', 200],
    ['a refused edit', 'POST', '/v1/admin/catalog/products', 409],
    ['a photo not in a gallery yet', 'POST', '/v1/admin/catalog/media', 201],
    ['the button', 'POST', '/v1/admin/catalog/publish', 202],
    ['an offer', 'POST', '/v1/admin/pricing/promotions', 201],
    ['stock', 'POST', '/v1/admin/inventory/adjustments', 201],
    ['a review', 'POST', '/v1/admin/reviews/1/approve', 200],
    ['a sale', 'POST', '/v1/checkout', 201],
    [
      'a route that only starts alike',
      'POST',
      '/v1/admin/catalog/brandsx',
      200,
    ],
  ])('E: %s is not', (_case, method, url, status) => {
    expect(isEditorialWrite(method, url, status)).toBe(false);
  });
});

describe('T1.3 · decideManualPublish', () => {
  it.each(rows(2))('G=%s R=%s', (configured, withinRate) => {
    expect(decideManualPublish(configured, withinRate)).toBe(
      configured && withinRate
        ? 'MANUAL_PUBLISH_DISPATCH'
        : 'MANUAL_PUBLISH_BLOCKED'
    );
  });
});

describe('T1.4 · decideFailureRetry', () => {
  it.each(rows(3))('S=%s U=%s B=%s', (same, attemptsLeft, waited) => {
    const state = {
      failedHash: A,
      failureCount: attemptsLeft ? 2 : 3,
      nextRetryAt: waited ? NOW : new Date(NOW.getTime() + 1),
    };
    expect(decideFailureRetry(state, same ? A : B, NOW)).toBe(
      !same || (attemptsLeft && waited)
        ? 'FAILURE_GUARD_ALLOW'
        : 'FAILURE_GUARD_HALT'
    );
  });

  it('halts a catalog that failed and has no moment to be tried again', () => {
    const state = { failedHash: A, failureCount: 1, nextRetryAt: null };
    expect(decideFailureRetry(state, A, NOW)).toBe('FAILURE_GUARD_HALT');
  });

  it('counts 1, 2 and 3 with waits of 2 and 10 minutes, then none', () => {
    const none = { failedHash: null, failureCount: 0, nextRetryAt: null };
    const first = afterFailure(none, A, NOW);
    expect(first).toEqual({
      failedHash: A,
      failureCount: 1,
      nextRetryAt: ago(-120_000),
    });
    const second = afterFailure(first, A, NOW);
    expect(second).toEqual({
      failedHash: A,
      failureCount: 2,
      nextRetryAt: ago(-600_000),
    });
    expect(failuresExhausted(second, A)).toBe(false);
    const third = afterFailure(second, A, NOW);
    expect(third).toEqual({
      failedHash: A,
      failureCount: 3,
      nextRetryAt: null,
    });
    expect(failuresExhausted(third, A)).toBe(true);
    expect(failuresExhausted(third, B)).toBe(false);
    expect(afterFailure(third, A, NOW).failureCount).toBe(3);
    expect(afterFailure(third, B, NOW)).toMatchObject({
      failedHash: B,
      failureCount: 1,
    });
  });
});
