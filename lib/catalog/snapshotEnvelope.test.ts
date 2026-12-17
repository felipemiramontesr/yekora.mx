/**
 * FC 107 T1.2 evidence: the canonical hash of the catalog is the same for the same data in any
 * key order, the envelope carries it with its origin, and the stored hash is read without
 * trusting the rest of the file.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import { parseSnapshot } from './snapshot';
import {
  CATALOG_DATA_BRANCH,
  CATALOG_DATA_FILE,
  catalogSha256,
  envelopeOf,
  storedCatalogSha256,
} from './snapshotEnvelope';

const snapshot = parseSnapshot(fixture);

describe('catalogSha256', () => {
  it('is the SHA-256 of the exchange rate and products with sorted keys, arrays in order and no undefined', () => {
    const catalog = {
      products: {
        en: [{ b: 1, a: [{ d: null, c: 'ñ' }, 2], e: undefined }],
        'es-MX': [],
      },
      exchangeRate: null,
      ignored: 'not hashed',
    } as unknown as typeof snapshot;
    const canonical =
      '{"exchangeRate":null,"products":{"en":[{"a":[{"c":"ñ","d":null},2],"b":1}],"es-MX":[]}}';
    expect(catalogSha256(catalog)).toBe(
      createHash('sha256').update(canonical).digest('hex')
    );
    expect(catalogSha256(snapshot)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('does not depend on the order of the keys', () => {
    /** The same data with the keys of every object in reverse order. */
    const reversed = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reversed);
      if (value === null || typeof value !== 'object') return value;
      return Object.fromEntries(
        Object.entries(value)
          .reverse()
          .map(([key, inner]) => [key, reversed(inner)])
      );
    };
    const shuffled = reversed(snapshot) as typeof snapshot;
    expect(JSON.stringify(shuffled)).not.toBe(JSON.stringify(snapshot));
    expect(catalogSha256(shuffled)).toBe(catalogSha256(snapshot));
  });

  it('changes when a price changes', () => {
    const [first, ...rest] = snapshot.products.en;
    const cheaper = {
      ...snapshot,
      products: {
        ...snapshot.products,
        en: [{ ...first, priceMxnCents: first.priceMxnCents - 1 }, ...rest],
      },
    };
    expect(catalogSha256(cheaper)).not.toBe(catalogSha256(snapshot));
  });
});

describe('envelopeOf', () => {
  it('wraps the catalog with its version, time, origin and hash', () => {
    const at = new Date('2026-12-17T20:00:00Z');
    expect(envelopeOf(snapshot, at, 'a'.repeat(40))).toEqual({
      schemaVersion: 1,
      publishedAt: '2026-12-17T20:00:00.000Z',
      sourceCommitSha: 'a'.repeat(40),
      catalogSha256: catalogSha256(snapshot),
      exchangeRate: snapshot.exchangeRate,
      products: snapshot.products,
    });
    expect([CATALOG_DATA_BRANCH, CATALOG_DATA_FILE]).toEqual([
      'catalog-data',
      'snapshot.json',
    ]);
  });
});

describe('storedCatalogSha256', () => {
  const hash = 'b'.repeat(64);

  it('reads the hash a stored envelope claims', () => {
    expect(storedCatalogSha256(JSON.stringify({ catalogSha256: hash }))).toBe(
      hash
    );
  });

  it.each([
    ['a missing file', null],
    ['the empty seed', '{}\n'],
    ['text that is not JSON', 'oops'],
    ['JSON null', 'null'],
    [
      'a hash that is not 64 hex',
      JSON.stringify({ catalogSha256: 'B'.repeat(64) }),
    ],
    ['a hash that is not text', JSON.stringify({ catalogSha256: 7 })],
  ])('is null for %s', (_case, text) => {
    expect(storedCatalogSha256(text)).toBeNull();
  });
});
