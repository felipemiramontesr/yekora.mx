/**
 * FC 107 T2.1 evidence: the reader of catalog-data proves the head first (T1.1 P) and downloads
 * nothing when it fails, reads snapshot.json raw and pinned to the commit it proved, judges the
 * envelope (V, H, C), retries only GitHub's silence or 5xx, and never carries the token.
 */
import { describe, expect, it, vi } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import { parseSnapshot } from '@/lib/catalog/snapshot';
import { envelopeOf } from '@/lib/catalog/snapshotEnvelope';
import {
  describeRead,
  fetchCatalogSnapshot,
  type SnapshotRead,
} from './fetchCatalogSnapshot';

const REPO = 'owner/repo';
const TOKEN = 'ghs_secret_token';
const HEAD = 'c'.repeat(40);

const real = parseSnapshot(
  JSON.parse(JSON.stringify(fixture).replaceAll('"e2e-', '"real-'))
);
const envelope = envelopeOf(
  real,
  new Date('2026-12-17T23:28:25.813Z'),
  'a'.repeat(40)
);

/** The head of catalog-data as GitHub answers it for a commit the App wrote. */
const appCommit = {
  sha: HEAD,
  commit: {
    author: {
      email: '370452149+yekora-catalog-publisher[bot]@users.noreply.github.com',
    },
    verification: { verified: true, reason: 'valid' },
  },
  author: { login: 'yekora-catalog-publisher[bot]' },
  committer: { login: 'web-flow' },
};

/** A fetch that answers the head, then the file, from the given answers in order. */
function github(...answers: (Response | Error)[]) {
  const fetchImpl = vi.fn<typeof fetch>();
  for (const answer of answers) {
    if (answer instanceof Error) fetchImpl.mockRejectedValueOnce(answer);
    else fetchImpl.mockResolvedValueOnce(answer);
  }
  return fetchImpl;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const raw = (text: string, status = 200) => new Response(text, { status });

/** Reads with no real pause between attempts. */
function read(fetchImpl: typeof fetch, repository = REPO) {
  const sleep = vi.fn(async () => undefined);
  return {
    sleep,
    result: fetchCatalogSnapshot(repository, TOKEN, { fetchImpl, sleep }),
  };
}

describe('fetchCatalogSnapshot (FC 107 T1.1 · T2.1)', () => {
  it('proves the head, then reads snapshot.json raw at that very commit', async () => {
    const fetchImpl = github(json(appCommit), raw(JSON.stringify(envelope)));
    const outcome = await read(fetchImpl).result;

    expect(outcome).toMatchObject({
      code: 'SNAPSHOT_ACCEPTED',
      commitSha: HEAD,
      snapshot: real,
    });
    const [[headUrl, headInit], [fileUrl, fileInit]] = fetchImpl.mock.calls;
    expect(headUrl).toBe(
      'https://api.github.com/repos/owner/repo/commits/catalog-data'
    );
    expect(fileUrl).toBe(
      `https://api.github.com/repos/owner/repo/contents/snapshot.json?ref=${HEAD}`
    );
    const headers = (init?: RequestInit) =>
      init?.headers as Record<string, string>;
    expect(headers(headInit).Accept).toBe('application/vnd.github+json');
    expect(headers(fileInit).Accept).toBe('application/vnd.github.raw+json');
    expect(headers(fileInit).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(fileInit?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['a push with the deploy key', { committer: { login: 'octocat' } }],
    [
      'an unverified commit',
      {
        commit: {
          ...appCommit.commit,
          verification: { verified: false, reason: 'unsigned' },
        },
      },
    ],
    ['another author', { author: { login: 'octocat' } }],
  ])(
    'refuses %s as SNAPSHOT_UNVERIFIED_COMMIT and downloads nothing',
    async (_case, change) => {
      const fetchImpl = github(json({ ...appCommit, ...change }));
      const outcome = await read(fetchImpl).result;
      expect(outcome).toEqual({
        code: 'SNAPSHOT_UNVERIFIED_COMMIT',
        commitSha: null,
      });
      expect(fetchImpl).toHaveBeenCalledOnce();
    }
  );

  it.each([
    ['a body that is not JSON', 'oops', 'SNAPSHOT_SCHEMA_INVALID'],
    [
      'a hash of other data',
      JSON.stringify({ ...envelope, catalogSha256: 'f'.repeat(64) }),
      'SNAPSHOT_HASH_MISMATCH',
    ],
    [
      'the E2E fixture',
      JSON.stringify(
        envelopeOf(parseSnapshot(fixture), new Date(), 'a'.repeat(40))
      ),
      'SNAPSHOT_FICTITIOUS_SLUG',
    ],
  ])('judges %s by the envelope gate', async (_case, text, code) => {
    const outcome = await read(github(json(appCommit), raw(text))).result;
    expect(outcome).toEqual({ code, commitSha: HEAD });
  });

  it('retries GitHub silence and 5xx, then reads', async () => {
    const fetchImpl = github(
      new TypeError('fetch failed'),
      json({}, 502),
      json(appCommit),
      raw(JSON.stringify(envelope))
    );
    const { result, sleep } = read(fetchImpl);
    expect((await result).code).toBe('SNAPSHOT_ACCEPTED');
    expect(sleep.mock.calls).toEqual([[2_000], [4_000]]);
  });

  it.each([
    [
      'three silences',
      [new TypeError('a'), new TypeError('b'), new TypeError('c')],
      'network (TypeError) after 3 attempts',
    ],
    ['a refused head', [json({ message: 'Not Found' }, 404)], 'HTTP 404'],
    [
      'a missing file',
      [json(appCommit), json({ message: 'Not Found' }, 404)],
      `snapshot.json at ${HEAD} → HTTP 404`,
    ],
  ])(
    'is CATALOG_DATA_UNREADABLE on %s, without the token',
    async (_case, answers, detail) => {
      const outcome = await read(github(...answers)).result;
      expect(outcome.code).toBe('CATALOG_DATA_UNREADABLE');
      expect(JSON.stringify(outcome)).toContain(detail);
      expect(JSON.stringify(outcome)).not.toContain(TOKEN);
    }
  );

  it('asks nothing for a repository that is not owner/name', async () => {
    const fetchImpl = github();
    const outcome = await read(fetchImpl, '../other').result;
    expect(outcome).toEqual({
      code: 'CATALOG_DATA_UNREADABLE',
      detail: 'GITHUB_REPOSITORY is not owner/name',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('describeRead', () => {
  it('names the commit, the products, the hash and the origin of an accepted read', async () => {
    const outcome = await read(
      github(json(appCommit), raw(JSON.stringify(envelope)))
    ).result;
    expect(describeRead(outcome)).toBe(
      `[OK] catalog-data cccccccccccc · 3 product(s) · catalog ${envelope.catalogSha256.slice(0, 12)} · published 2026-12-17T23:28:25.813Z by API aaaaaaaaaaaa`
    );
  });

  it.each<[SnapshotRead, string]>([
    [
      { code: 'CATALOG_DATA_UNREADABLE', detail: 'HTTP 404' },
      '[FAIL] CATALOG_DATA_UNREADABLE: HTTP 404',
    ],
    [
      { code: 'SNAPSHOT_UNVERIFIED_COMMIT', commitSha: null },
      '[FAIL] SNAPSHOT_UNVERIFIED_COMMIT (catalog-data head not proven)',
    ],
    [
      { code: 'SNAPSHOT_HASH_MISMATCH', commitSha: HEAD },
      '[FAIL] SNAPSHOT_HASH_MISMATCH (catalog-data cccccccccccc)',
    ],
  ])('says why a read failed: %j', (outcome, line) => {
    expect(describeRead(outcome)).toBe(line);
  });
});
