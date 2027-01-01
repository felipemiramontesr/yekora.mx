/**
 * The envelope of the catalog snapshot on the `catalog-data` branch (FC 107, T0.1, T1.2).
 *
 * The API writes it (C1) and the CI reads it, so neither the build nor the deploy has to reach
 * apiv1.yekora.mx. Besides the catalog it carries where it came from (`sourceCommitSha`, the
 * API commit that assembled it), when (`publishedAt`) and the SHA-256 of the catalog in a
 * canonical form (`catalogSha256`), which lets the API skip a write when nothing changed and
 * lets the reader prove the bytes it got are the catalog that was hashed.
 *
 * The reader's gate (T1.1, F2) is here too: {@link decideCatalogProvenance} proves the head of
 * `catalog-data` was written by the App through GitHub's API (P), and
 * {@link verifySnapshotEnvelope} checks the envelope's shape (V), its hash (H) and that no
 * fictitious product rides in it (C).
 *
 * @module
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseSnapshot, type CatalogSnapshot } from './snapshot';

/** Version of the envelope's shape; a reader refuses any other. */
const SNAPSHOT_ENVELOPE_VERSION = 1;

/** The branch that holds the snapshot, and nothing else. */
export const CATALOG_DATA_BRANCH = 'catalog-data';

/** The only file of {@link CATALOG_DATA_BRANCH}. */
export const CATALOG_DATA_FILE = 'snapshot.json';

/** The snapshot as `catalog-data` stores it. */
export interface SnapshotEnvelope extends CatalogSnapshot {
  /** {@link SNAPSHOT_ENVELOPE_VERSION}. */
  schemaVersion: typeof SNAPSHOT_ENVELOPE_VERSION;
  /** When the API assembled it, ISO-8601 in UTC. */
  publishedAt: string;
  /** Commit of the API that assembled it (40 hex), or `dev` outside a release. */
  sourceCommitSha: string;
  /** {@link catalogSha256} of the catalog. */
  catalogSha256: string;
}

/**
 * JSON with the keys of every object sorted, so the same data always gives the same text,
 * whatever order it was built in. Arrays keep their order (it is meaningful) and keys whose
 * value is `undefined` are left out, as `JSON.stringify` does.
 *
 * @param value - Plain data (objects, arrays, strings, numbers, booleans, null).
 * @returns The canonical text.
 */
function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/** A copy of plain data whose objects list their keys in sorted order. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value)
    .filter(([, inner]) => inner !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, inner]) => [key, sortKeys(inner)] as const);
  return Object.fromEntries(entries);
}

/**
 * The families of a catalog and their redirects (FC 148), only the ones it has: without any, the
 * catalog, and with it its hash, is the one of before they existed.
 */
function familiesOf<F, R>({
  families,
  redirects,
}: {
  families?: F;
  redirects?: R;
}): { families?: F; redirects?: R } {
  return {
    ...(families === undefined ? {} : { families }),
    ...(redirects === undefined ? {} : { redirects }),
  };
}

/**
 * SHA-256 of the catalog: its exchange rate, its products in both languages and, while it has any,
 * its families and their redirects, in canonical form, so equal catalogs hash equal regardless of
 * key order.
 *
 * @param snapshot - The catalog.
 * @returns 64 lowercase hex characters.
 */
export function catalogSha256(snapshot: CatalogSnapshot): string {
  return createHash('sha256')
    .update(
      canonicalJson({
        exchangeRate: snapshot.exchangeRate,
        products: snapshot.products,
        ...familiesOf(snapshot),
      })
    )
    .digest('hex');
}

/**
 * Wraps a catalog in its envelope.
 *
 * @param snapshot - The validated catalog.
 * @param publishedAt - When it was assembled.
 * @param sourceCommitSha - Commit of the API that assembled it.
 * @returns The envelope, with the hash of the catalog.
 */
export function envelopeOf(
  snapshot: CatalogSnapshot,
  publishedAt: Date,
  sourceCommitSha: string
): SnapshotEnvelope {
  return {
    schemaVersion: SNAPSHOT_ENVELOPE_VERSION,
    publishedAt: publishedAt.toISOString(),
    sourceCommitSha,
    catalogSha256: catalogSha256(snapshot),
    exchangeRate: snapshot.exchangeRate,
    products: snapshot.products,
    ...familiesOf(snapshot),
  };
}

/**
 * The hash a stored envelope claims, read without trusting the rest of it (T1.2 D): the API only
 * needs to know whether the catalog changed. The reader of F2 checks the whole envelope.
 *
 * @param text - Body of `snapshot.json` as stored, or null when the file does not exist yet.
 * @returns The claimed `catalogSha256`, or null when there is none (empty seed, missing file,
 *   not JSON, or no valid hash).
 */
export function storedCatalogSha256(text: string | null): string | null {
  if (text === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const claimed = (data as { catalogSha256?: unknown } | null)?.catalogSha256;
  return typeof claimed === 'string' && /^[0-9a-f]{64}$/.test(claimed)
    ? claimed
    : null;
}

/** The App that writes catalog-data, as GitHub names the author of its commits (T1.1 P). */
const PUBLISHER_LOGIN = 'yekora-catalog-publisher[bot]';

/** The App's noreply address: its user id (370452149) before its login. */
const PUBLISHER_EMAIL =
  '370452149+yekora-catalog-publisher[bot]@users.noreply.github.com';

/**
 * GitHub's own committer, which signs what an App writes through the API. A push over SSH (the
 * deploy key) or from a workstation is committed by someone else, so it never passes.
 */
const PLATFORM_COMMITTER = 'web-flow';

/** The head of catalog-data as `GET /repos/{repo}/commits/catalog-data` answers, as far as P reads it. */
const provenanceSchema = z.object({
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  commit: z.object({
    author: z.object({ email: z.literal(PUBLISHER_EMAIL) }),
    verification: z.object({
      verified: z.literal(true),
      reason: z.literal('valid'),
    }),
  }),
  author: z.object({ login: z.literal(PUBLISHER_LOGIN) }),
  committer: z.object({ login: z.literal(PLATFORM_COMMITTER) }),
});

/**
 * T1.1 P: whether the head of catalog-data was written by the App through GitHub's API. GitHub
 * signs such a commit itself (`verified`, reason `valid`, committer `web-flow`), and the author
 * must be the App by login and by address, so neither the deploy key, nor another signer, nor a
 * forged `--author` passes.
 *
 * @param commit - The JSON of `GET /repos/{repo}/commits/catalog-data`.
 * @returns The commit's 40-hex SHA, to read the snapshot pinned to it, or null when P fails.
 */
export function decideCatalogProvenance(commit: unknown): string | null {
  const proven = provenanceSchema.safeParse(commit);
  return proven.success ? proven.data.sha : null;
}

/** T1.1 V: the envelope's own fields; the catalog inside is checked by the site's contract. */
const envelopeSchema = z.strictObject({
  schemaVersion: z.literal(SNAPSHOT_ENVELOPE_VERSION),
  publishedAt: z.iso.datetime(),
  sourceCommitSha: z.string().regex(/^(?:[0-9a-f]{40}|dev)$/),
  catalogSha256: z.string().regex(/^[0-9a-f]{64}$/),
  exchangeRate: z.unknown(),
  products: z.unknown(),
  // FC 148: an envelope from before families has neither.
  families: z.unknown().optional(),
  redirects: z.unknown().optional(),
});

/** T1.1 C: the slugs of the E2E fixture, of the local seed and of the empty catalog's page. */
const FICTITIOUS_SLUG = /(?:^(?:e2e-|dev-))|(?:__none__)/;

/** How T1.1 ends. */
export type EnvelopeVerdict =
  | {
      code: 'SNAPSHOT_ACCEPTED';
      /** The catalog, validated, for `.catalog/snapshot.json`. */
      snapshot: CatalogSnapshot;
      /** The envelope it came in. */
      envelope: SnapshotEnvelope;
    }
  | {
      code:
        | 'SNAPSHOT_FICTITIOUS_SLUG'
        | 'SNAPSHOT_HASH_MISMATCH'
        | 'SNAPSHOT_SCHEMA_INVALID'
        | 'SNAPSHOT_UNVERIFIED_COMMIT';
    };

/** The catalog inside an envelope, or null when it breaks the site's contract. */
function catalogOf(envelope: {
  exchangeRate: unknown;
  products: unknown;
  families?: unknown;
  redirects?: unknown;
}): CatalogSnapshot | null {
  try {
    return parseSnapshot({
      exchangeRate: envelope.exchangeRate,
      products: envelope.products,
      ...familiesOf(envelope),
    });
  } catch {
    return null;
  }
}

/** Every address a catalog publishes: of its products, of its families and of their redirects. */
function slugsOf({ products, families, redirects }: CatalogSnapshot): string[] {
  return [
    ...products['es-MX'],
    ...products.en,
    ...(families?.['es-MX'] ?? []),
    ...(families?.en ?? []),
  ]
    .map(({ slug }) => slug)
    .concat((redirects ?? []).flatMap(({ from, to }) => [from, to]));
}

/**
 * T1.1 · CatalogSnapshotEnvelopeGate(P, V, H, C), judged in that order: the commit's provenance,
 * the envelope's shape (strict: no extra key), the SHA-256 recomputed over its catalog, and no
 * fictitious slug in either language.
 *
 * @param proven - P, from {@link decideCatalogProvenance}.
 * @param raw - The parsed `snapshot.json`, read at the proven commit.
 * @returns SNAPSHOT_ACCEPTED with the catalog, or the first condition that failed.
 */
export function verifySnapshotEnvelope(
  proven: boolean,
  raw: unknown
): EnvelopeVerdict {
  if (!proven) return { code: 'SNAPSHOT_UNVERIFIED_COMMIT' };
  const shape = envelopeSchema.safeParse(raw);
  const snapshot = shape.success ? catalogOf(shape.data) : null;
  if (!shape.success || snapshot === null) {
    return { code: 'SNAPSHOT_SCHEMA_INVALID' };
  }
  if (catalogSha256(snapshot) !== shape.data.catalogSha256) {
    return { code: 'SNAPSHOT_HASH_MISMATCH' };
  }
  if (slugsOf(snapshot).some((slug) => FICTITIOUS_SLUG.test(slug))) {
    return { code: 'SNAPSHOT_FICTITIOUS_SLUG' };
  }
  return {
    code: 'SNAPSHOT_ACCEPTED',
    snapshot,
    envelope: {
      schemaVersion: shape.data.schemaVersion,
      publishedAt: shape.data.publishedAt,
      sourceCommitSha: shape.data.sourceCommitSha,
      catalogSha256: shape.data.catalogSha256,
      ...snapshot,
    },
  };
}
