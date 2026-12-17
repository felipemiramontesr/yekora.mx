/**
 * The envelope of the catalog snapshot on the `catalog-data` branch (FC 107, T0.1, T1.2).
 *
 * The API writes it (C1) and the CI reads it, so neither the build nor the deploy has to reach
 * apiv1.yekora.mx. Besides the catalog it carries where it came from (`sourceCommitSha`, the
 * API commit that assembled it), when (`publishedAt`) and the SHA-256 of the catalog in a
 * canonical form (`catalogSha256`), which lets the API skip a write when nothing changed and
 * lets the reader prove the bytes it got are the catalog that was hashed.
 *
 * @module
 */
import { createHash } from 'node:crypto';
import type { CatalogSnapshot } from './snapshot';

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
  /** {@link catalogSha256} of `exchangeRate` and `products`. */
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
 * SHA-256 of the catalog: its exchange rate and its products in both languages, in canonical
 * form, so equal catalogs hash equal regardless of key order.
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
