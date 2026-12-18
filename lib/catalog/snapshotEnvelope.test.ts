/**
 * FC 107 T1.2 evidence: the canonical hash of the catalog is the same for the same data in any
 * key order, the envelope carries it with its origin, and the stored hash is read without
 * trusting the rest of the file. T1.1 evidence (F2): the provenance of the head of catalog-data
 * (P) and the 16 rows of the envelope gate (P, V, H, C).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import { parseSnapshot } from './snapshot';
import {
  CATALOG_DATA_BRANCH,
  CATALOG_DATA_FILE,
  catalogSha256,
  decideCatalogProvenance,
  envelopeOf,
  storedCatalogSha256,
  verifySnapshotEnvelope,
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

/** The head of catalog-data as GitHub answers it for a commit the App wrote (measured in 1016_AN). */
const appCommit = {
  sha: 'c'.repeat(40),
  commit: {
    author: {
      email: '370452149+yekora-catalog-publisher[bot]@users.noreply.github.com',
    },
    verification: { verified: true, reason: 'valid' },
  },
  author: { login: 'yekora-catalog-publisher[bot]' },
  committer: { login: 'web-flow' },
};

describe('decideCatalogProvenance (T1.1 P)', () => {
  it('returns the SHA of a commit the App wrote through the API', () => {
    expect(decideCatalogProvenance(appCommit)).toBe('c'.repeat(40));
  });

  it.each([
    ['an unsigned commit', { commit: { verification: { verified: false } } }],
    [
      'a signature GitHub does not call valid',
      { commit: { verification: { verified: true, reason: 'unknown_key' } } },
    ],
    ['a push over SSH (the deploy key)', { committer: { login: 'octocat' } }],
    [
      'a commit with no GitHub committer',
      { committer: null as unknown as { login: string } },
    ],
    ['another author', { author: { login: 'octocat' } }],
    [
      'the App forged as --author under another signer',
      { commit: { author: { email: 'someone@example.com' } } },
    ],
    ['a SHA that is not 40 hex', { sha: 'HEAD' }],
  ])('refuses %s', (_case, change: Record<string, unknown>) => {
    const commit = {
      ...appCommit,
      ...change,
      commit: { ...appCommit.commit, ...(change.commit as object) },
    };
    expect(decideCatalogProvenance(commit)).toBeNull();
  });

  it('refuses what is not a commit', () => {
    expect(decideCatalogProvenance(null)).toBeNull();
    expect(decideCatalogProvenance('c'.repeat(40))).toBeNull();
  });
});

/** The fixture's catalog under real slugs: what C accepts. */
const real = parseSnapshot(
  JSON.parse(JSON.stringify(fixture).replaceAll('"e2e-', '"real-'))
);

/**
 * An envelope for one row of T1.1: V breaks it with a key the strict schema refuses, H with a
 * hash of other data, C with a fixture slug.
 */
function envelopeFor(v: boolean, h: boolean, c: boolean): unknown {
  const catalog = c ? real : snapshot;
  const envelope: Record<string, unknown> = {
    ...envelopeOf(catalog, new Date('2026-12-17T20:00:00Z'), 'a'.repeat(40)),
  };
  if (!h) envelope.catalogSha256 = 'f'.repeat(64);
  if (!v) envelope.extra = true;
  return envelope;
}

describe('verifySnapshotEnvelope (T1.1, 16 rows)', () => {
  it.each([
    [true, true, true, true, 'SNAPSHOT_ACCEPTED'],
    [true, true, true, false, 'SNAPSHOT_FICTITIOUS_SLUG'],
    [true, true, false, true, 'SNAPSHOT_HASH_MISMATCH'],
    [true, true, false, false, 'SNAPSHOT_HASH_MISMATCH'],
    [true, false, true, true, 'SNAPSHOT_SCHEMA_INVALID'],
    [true, false, true, false, 'SNAPSHOT_SCHEMA_INVALID'],
    [true, false, false, true, 'SNAPSHOT_SCHEMA_INVALID'],
    [true, false, false, false, 'SNAPSHOT_SCHEMA_INVALID'],
    [false, true, true, true, 'SNAPSHOT_UNVERIFIED_COMMIT'],
    [false, true, true, false, 'SNAPSHOT_UNVERIFIED_COMMIT'],
    [false, true, false, true, 'SNAPSHOT_UNVERIFIED_COMMIT'],
    [false, true, false, false, 'SNAPSHOT_UNVERIFIED_COMMIT'],
    [false, false, true, true, 'SNAPSHOT_UNVERIFIED_COMMIT'],
    [false, false, true, false, 'SNAPSHOT_UNVERIFIED_COMMIT'],
    [false, false, false, true, 'SNAPSHOT_UNVERIFIED_COMMIT'],
    [false, false, false, false, 'SNAPSHOT_UNVERIFIED_COMMIT'],
  ] as const)('P=%s V=%s H=%s C=%s → %s', (p, v, h, c, code) => {
    expect(verifySnapshotEnvelope(p, envelopeFor(v, h, c)).code).toBe(code);
  });

  it('hands over the catalog and its envelope when it accepts', () => {
    const verdict = verifySnapshotEnvelope(true, envelopeFor(true, true, true));
    expect(verdict).toMatchObject({
      code: 'SNAPSHOT_ACCEPTED',
      snapshot: real,
      envelope: {
        sourceCommitSha: 'a'.repeat(40),
        catalogSha256: catalogSha256(real),
      },
    });
  });

  it.each([
    ['another schema version', { schemaVersion: 2 }],
    ['a time that is not ISO-8601', { publishedAt: 'yesterday' }],
    ['an origin that is not a commit', { sourceCommitSha: 'main' }],
    ['a hash in capitals', { catalogSha256: 'F'.repeat(64) }],
    [
      'languages that disagree on the products',
      { products: { ...real.products, en: [] } },
    ],
    ['no catalog', { products: undefined }],
  ])('refuses %s as SNAPSHOT_SCHEMA_INVALID', (_case, change) => {
    const envelope = {
      ...(envelopeFor(true, true, true) as object),
      ...change,
    };
    expect(verifySnapshotEnvelope(true, envelope).code).toBe(
      'SNAPSHOT_SCHEMA_INVALID'
    );
  });

  it('accepts the origin dev of an API outside a release', () => {
    const envelope = envelopeOf(real, new Date(), 'dev');
    expect(verifySnapshotEnvelope(true, envelope).code).toBe(
      'SNAPSHOT_ACCEPTED'
    );
  });

  /** The real catalog with its first product under another slug, in both languages. */
  const withSlug = (slug: string) => ({
    exchangeRate: real.exchangeRate,
    products: {
      'es-MX': [
        { ...real.products['es-MX'][0], slug },
        ...real.products['es-MX'].slice(1),
      ],
      en: [{ ...real.products.en[0], slug }, ...real.products.en.slice(1)],
    },
  });

  it('refuses a slug of the local seed as SNAPSHOT_FICTITIOUS_SLUG', () => {
    const catalog = parseSnapshot(withSlug('dev-tienda'));
    expect(
      verifySnapshotEnvelope(true, envelopeOf(catalog, new Date(), 'dev')).code
    ).toBe('SNAPSHOT_FICTITIOUS_SLUG');
  });

  it('refuses the placeholder slug even before C: the contract allows only [a-z0-9-]', () => {
    const catalog = withSlug('__none__') as typeof real;
    expect(
      verifySnapshotEnvelope(true, envelopeOf(catalog, new Date(), 'dev')).code
    ).toBe('SNAPSHOT_SCHEMA_INVALID');
  });
});
