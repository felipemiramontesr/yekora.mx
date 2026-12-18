/**
 * FC 107 T2.4 evidence: the hourly freshness check reads the catalog from catalog-data (T1.1,
 * never apiv1.yekora.mx), compares it with the fingerprint of the live site, dispatches the
 * deploy only on drift, and fails closed when either side cannot be read.
 */
import { describe, expect, it, vi } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import { parseSnapshot } from '@/lib/catalog/snapshot';
import { envelopeOf } from '@/lib/catalog/snapshotEnvelope';
import { catalogFingerprint } from '@/lib/seo/catalogFreshness';
import {
  checkCatalogFreshness,
  type FreshnessDeps,
} from './checkCatalogFreshness';
import type { SnapshotRead } from './fetchCatalogSnapshot';

const SITE = 'https://yekora.mx';
const snapshot = parseSnapshot(fixture);
const accepted: SnapshotRead = {
  code: 'SNAPSHOT_ACCEPTED',
  snapshot,
  envelope: envelopeOf(snapshot, new Date(), 'a'.repeat(40)),
  commitSha: 'c'.repeat(40),
};
const fingerprint = catalogFingerprint(snapshot.products['es-MX']);
const [first, ...rest] = snapshot.products['es-MX'];
const older = catalogFingerprint([
  { ...first, priceMxnCents: first.priceMxnCents + 100 },
  ...rest,
]);

/** A check whose sides answer as given. */
function harness(
  reads: SnapshotRead[],
  site: (Response | Error)[],
  dispatch: FreshnessDeps['dispatch'] = vi.fn(
    async () => 'CAT_PUBLISH_REQUESTED'
  )
) {
  const readCatalog = vi.fn<FreshnessDeps['readCatalog']>();
  for (const read of reads) readCatalog.mockResolvedValueOnce(read);
  const fetchImpl = vi.fn<typeof fetch>();
  for (const answer of site) {
    if (answer instanceof Error) fetchImpl.mockRejectedValueOnce(answer);
    else fetchImpl.mockResolvedValueOnce(answer);
  }
  const lines: string[] = [];
  const deps: FreshnessDeps = {
    readCatalog,
    fetchImpl,
    site: SITE,
    dispatch,
    sleep: vi.fn(async () => undefined),
    log: (line) => lines.push(line),
  };
  return { deps, lines, readCatalog, fetchImpl };
}

describe('checkCatalogFreshness (FC 091 T1.3 over FC 107 T2.4)', () => {
  it('is fresh when catalog-data and the live site agree, and dispatches nothing', async () => {
    const dispatch = vi.fn(async () => 'CAT_PUBLISH_REQUESTED');
    const { deps, lines, fetchImpl } = harness(
      [accepted],
      [Response.json(fingerprint)],
      dispatch
    );
    await expect(checkCatalogFreshness(deps)).resolves.toEqual({
      handled: true,
      code: 'CATALOG_FRESH',
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(String(fetchImpl.mock.calls[0][0])).toMatch(
      /^https:\/\/yekora\.mx\/catalog-hash\.json\?at=\d+$/
    );
    expect(lines[0]).toMatch(/^ {2}\[OK\] catalog-data cccccccccccc/);
  });

  it('dispatches the deploy when the live site is behind, naming the SKUs', async () => {
    const dispatch = vi.fn(async () => 'CAT_PUBLISH_REQUESTED');
    const { deps, lines } = harness(
      [accepted],
      [Response.json(older)],
      dispatch
    );
    await expect(checkCatalogFreshness(deps)).resolves.toEqual({
      handled: true,
      code: 'CATALOG_REBUILD_DISPATCHED',
    });
    expect(dispatch).toHaveBeenCalledOnce();
    expect(lines.some((line) => line.startsWith('[T1.3] drifted SKUs: '))).toBe(
      true
    );
  });

  it('is not handled on drift when the dispatch fails or is not allowed', async () => {
    const failed = harness(
      [accepted],
      [Response.json(older)],
      vi.fn(async () => 'CAT_PUBLISH_FAILED')
    );
    expect((await checkCatalogFreshness(failed.deps)).handled).toBe(false);
    const dryRun = harness([accepted], [Response.json(older)], null);
    expect((await checkCatalogFreshness(dryRun.deps)).handled).toBe(false);
  });

  it('retries a side that cannot be read, then reads it', async () => {
    const { deps, readCatalog } = harness(
      [{ code: 'CATALOG_DATA_UNREADABLE', detail: 'HTTP 502' }, accepted],
      [new TypeError('fetch failed'), Response.json(fingerprint)]
    );
    expect((await checkCatalogFreshness(deps)).code).toBe('CATALOG_FRESH');
    expect(readCatalog).toHaveBeenCalledTimes(2);
    expect(deps.sleep).toHaveBeenCalledTimes(2);
  });

  it.each<[string, string, SnapshotRead[], Response[]]>([
    [
      'catalog-data that fails T1.1',
      'catalog-data',
      Array.from({ length: 3 }, () => ({
        code: 'SNAPSHOT_UNVERIFIED_COMMIT' as const,
        commitSha: null,
      })),
      [Response.json(fingerprint)],
    ],
    [
      'a site without its fingerprint',
      'published fingerprint',
      [accepted],
      Array.from({ length: 3 }, () => new Response('', { status: 404 })),
    ],
  ])(
    'fails closed as CATALOG_UNREADABLE on %s',
    async (_case, side, reads, site) => {
      const { deps, lines } = harness(reads, site);
      await expect(checkCatalogFreshness(deps)).resolves.toEqual({
        handled: false,
        code: 'CATALOG_UNREADABLE',
      });
      expect(lines).toContain(`  ${side}: attempt 3/3 unreadable`);
    }
  );
});
