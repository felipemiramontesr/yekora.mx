/**
 * FC 029 T2.5 and FC 107 T2.2 · T2.3 evidence: the deploy dispatch, the snapshot on catalog-data
 * (T1.2, 4 rows) and the commit status `yekora/api-release` (T1.3, 8 rows), every path built from
 * the repository it is given.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  envelopeOf,
  type SnapshotEnvelope,
} from '../../../../lib/catalog/snapshotEnvelope';
import {
  dispatchDeploy,
  emitApiReleaseStatus,
  publishCatalog,
  pushCatalogSnapshot,
} from './publish';
import {
  API_RELEASE_CONTEXT,
  decideReleaseStatusEmit,
  decideSnapshotPush,
  type ReleaseStatusInput,
} from './publishGates';

const REPO = 'owner/repo';
const SHA = 'a'.repeat(40);
const envelope: SnapshotEnvelope = envelopeOf(
  { exchangeRate: null, products: { 'es-MX': [], en: [] } },
  new Date('2026-12-17T20:00:00Z'),
  SHA
);
const token = async () => 'ghs_token';

/** A fetch that answers each call with the next response, and records the calls. */
const answers = (...responses: Response[]) => {
  const fetchImpl = vi.fn<typeof fetch>();
  for (const response of responses) fetchImpl.mockResolvedValueOnce(response);
  return fetchImpl;
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const callOf = (fetchImpl: ReturnType<typeof answers>, index: number) => {
  const [url, init] = fetchImpl.mock.calls[index];
  return {
    url: String(url),
    method: init?.method,
    headers: init?.headers as Record<string, string>,
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  };
};

describe('dispatchDeploy (FC 029 T2.5, FC 107)', () => {
  it('asks GitHub to run deploy.yml on main of the given repository', async () => {
    const fetchImpl = answers(new Response(null, { status: 204 }));
    await expect(dispatchDeploy('ghs_x', REPO, fetchImpl)).resolves.toBe(
      'CAT_PUBLISH_REQUESTED'
    );
    const call = callOf(fetchImpl, 0);
    expect(call.url).toBe(
      'https://api.github.com/repos/owner/repo/actions/workflows/deploy.yml/dispatches'
    );
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ ref: 'main' });
    expect(call.headers).toMatchObject({
      Authorization: 'Bearer ghs_x',
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    });
    expect(fetchImpl.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('says that only the catalog changed when asked to (FC 116 T1.1)', async () => {
    const fetchImpl = answers(new Response(null, { status: 204 }));
    await dispatchDeploy('ghs_x', REPO, fetchImpl, { catalogOnly: true });
    expect(callOf(fetchImpl, 0).body).toEqual({
      ref: 'main',
      inputs: { catalog_only: 'true' },
    });
  });

  it.each([401, 403, 404, 422, 500])(
    'names a %i answer CAT_PUBLISH_FAILED',
    async (status) => {
      await expect(
        dispatchDeploy(
          'ghs_x',
          REPO,
          async () => new Response('{}', { status })
        )
      ).resolves.toBe('CAT_PUBLISH_FAILED');
    }
  );

  it('names a network error or a timeout CAT_PUBLISH_FAILED', async () => {
    await expect(
      dispatchDeploy('ghs_x', REPO, async () => {
        throw new TypeError('fetch failed');
      })
    ).resolves.toBe('CAT_PUBLISH_FAILED');
  });

  it('uses the real fetch by default', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    await expect(dispatchDeploy('ghs_x', REPO)).resolves.toBe(
      'CAT_PUBLISH_REQUESTED'
    );
    spy.mockRestore();
  });
});

describe('T1.2 · decideSnapshotPush(A, D)', () => {
  it.each([
    [true, true, 'SNAPSHOT_PUSH_EXECUTE'],
    [true, false, 'SNAPSHOT_UNCHANGED'],
    [false, true, 'SNAPSHOT_PUSH_UNAVAILABLE'],
    [false, false, 'SNAPSHOT_PUSH_UNAVAILABLE'],
  ] as const)('A=%s D=%s → %s', (configured, changed, effect) => {
    expect(decideSnapshotPush(configured, changed)).toBe(effect);
  });
});

describe('pushCatalogSnapshot (FC 107 C1)', () => {
  const stored = (catalogSha256: string) =>
    new Response(JSON.stringify({ ...envelope, catalogSha256 }), {
      status: 200,
    });

  it('is SNAPSHOT_PUSH_UNAVAILABLE without the App, and asks GitHub nothing', async () => {
    const fetchImpl = answers();
    await expect(
      pushCatalogSnapshot(null, REPO, envelope, fetchImpl)
    ).resolves.toBe('SNAPSHOT_PUSH_UNAVAILABLE');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads the stored file raw (over 1 MB too) and writes nothing when the hash matches', async () => {
    const fetchImpl = answers(stored(envelope.catalogSha256));
    await expect(
      pushCatalogSnapshot(token, REPO, envelope, fetchImpl)
    ).resolves.toBe('SNAPSHOT_UNCHANGED');
    expect(fetchImpl).toHaveBeenCalledOnce();
    const read = callOf(fetchImpl, 0);
    expect(read.url).toBe(
      'https://api.github.com/repos/owner/repo/contents/snapshot.json?ref=catalog-data'
    );
    expect(read.headers).toMatchObject({
      Accept: 'application/vnd.github.raw+json',
      Authorization: 'Bearer ghs_token',
    });
  });

  it('updates the file on catalog-data with its blob SHA when the hash differs', async () => {
    const fetchImpl = answers(
      stored('f'.repeat(64)),
      json({ sha: 'blob1' }),
      json({}, 200)
    );
    await expect(
      pushCatalogSnapshot(token, REPO, envelope, fetchImpl)
    ).resolves.toBe('SNAPSHOT_PUSHED');
    expect(callOf(fetchImpl, 1).headers).toMatchObject({
      Accept: 'application/vnd.github.object+json',
    });
    const write = callOf(fetchImpl, 2);
    expect(write.url).toBe(
      'https://api.github.com/repos/owner/repo/contents/snapshot.json'
    );
    expect(write.method).toBe('PUT');
    expect(write.body).toMatchObject({ branch: 'catalog-data', sha: 'blob1' });
    expect(write.body.message).toBe(
      `Catalog ${envelope.catalogSha256.slice(0, 12)} from API ${SHA}`
    );
    expect(
      JSON.parse(Buffer.from(write.body.content, 'base64').toString())
    ).toEqual(envelope);
  });

  it('creates the file when it does not exist yet (404), without a blob SHA', async () => {
    const fetchImpl = answers(
      new Response('', { status: 404 }),
      new Response('', { status: 404 }),
      json({}, 201)
    );
    await expect(
      pushCatalogSnapshot(token, REPO, envelope, fetchImpl)
    ).resolves.toBe('SNAPSHOT_PUSHED');
    expect(callOf(fetchImpl, 2).body).not.toHaveProperty('sha');
  });

  it('pushes over the empty seed `{}`, which claims no hash', async () => {
    const fetchImpl = answers(
      new Response('{}\n', { status: 200 }),
      json({ sha: 'seed' }),
      json({}, 200)
    );
    await expect(
      pushCatalogSnapshot(token, REPO, envelope, fetchImpl)
    ).resolves.toBe('SNAPSHOT_PUSHED');
  });

  it('tries once more on a 409, with the blob read again', async () => {
    const fetchImpl = answers(
      stored('f'.repeat(64)),
      json({ sha: 'old' }),
      json({}, 409),
      json({ sha: 'new' }),
      json({}, 200)
    );
    await expect(
      pushCatalogSnapshot(token, REPO, envelope, fetchImpl)
    ).resolves.toBe('SNAPSHOT_PUSHED');
    expect(callOf(fetchImpl, 4).body).toMatchObject({ sha: 'new' });
  });

  it('gives up after a second 409', async () => {
    const fetchImpl = answers(
      stored('f'.repeat(64)),
      json({ sha: 'old' }),
      json({}, 409),
      json({ sha: 'new' }),
      json({}, 409)
    );
    await expect(
      pushCatalogSnapshot(token, REPO, envelope, fetchImpl)
    ).resolves.toBe('SNAPSHOT_PUSH_FAILED');
  });

  it.each([
    ['the read is refused', [new Response('', { status: 403 })]],
    [
      'the blob SHA is refused',
      [stored('f'.repeat(64)), new Response('', { status: 500 })],
    ],
    [
      'the blob SHA is missing',
      [stored('f'.repeat(64)), new Response('oops', { status: 200 })],
    ],
    [
      'the write is refused (a ruleset says 409 twice or 422)',
      [stored('f'.repeat(64)), json({ sha: 'b' }), json({}, 422)],
    ],
  ])('is SNAPSHOT_PUSH_FAILED when %s', async (_case, responses) => {
    await expect(
      pushCatalogSnapshot(token, REPO, envelope, answers(...responses))
    ).resolves.toBe('SNAPSHOT_PUSH_FAILED');
  });

  it('is SNAPSHOT_PUSH_FAILED when no token could be had', async () => {
    const fetchImpl = answers();
    await expect(
      pushCatalogSnapshot(
        async () => {
          throw new Error('GITHUB_APP_TOKEN_FAILED: GitHub answered 401');
        },
        REPO,
        envelope,
        fetchImpl
      )
    ).resolves.toBe('SNAPSHOT_PUSH_FAILED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('uses the real fetch by default', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(stored(envelope.catalogSha256));
    await expect(pushCatalogSnapshot(token, REPO, envelope)).resolves.toBe(
      'SNAPSHOT_UNCHANGED'
    );
    spy.mockRestore();
  });
});

describe('T1.3 · decideReleaseStatusEmit(S, B, X)', () => {
  const input = (
    validSha: boolean,
    ready: boolean,
    context = API_RELEASE_CONTEXT
  ): ReleaseStatusInput => ({
    gitSha: validSha ? SHA : 'dev',
    dbConnected: ready,
    snapshotSynced: ready,
    context,
  });

  it.each([
    [true, true, true, 'STATUS_POST_SUCCESS'],
    [true, true, false, 'STATUS_CONTEXT_OR_TOKEN_FORBIDDEN'],
    [true, false, true, 'STATUS_PREREQ_NOT_READY'],
    [true, false, false, 'STATUS_PREREQ_NOT_READY'],
    [false, true, true, 'STATUS_INVALID_SHA'],
    [false, true, false, 'STATUS_INVALID_SHA'],
    [false, false, true, 'STATUS_INVALID_SHA'],
    [false, false, false, 'STATUS_INVALID_SHA'],
  ] as const)('S=%s B=%s X=%s → %s', (s, b, x, effect) => {
    expect(decideReleaseStatusEmit(input(s, b), x)).toBe(effect);
  });

  it('B needs both the database and C1', () => {
    const ready = input(true, true);
    expect(
      decideReleaseStatusEmit({ ...ready, snapshotSynced: false }, true)
    ).toBe('STATUS_PREREQ_NOT_READY');
    expect(
      decideReleaseStatusEmit({ ...ready, dbConnected: false }, true)
    ).toBe('STATUS_PREREQ_NOT_READY');
  });

  it('X refuses any other context, the certification check above all', () => {
    expect(
      decideReleaseStatusEmit(
        input(true, true, '🔱 Yekora Global Certification'),
        true
      )
    ).toBe('STATUS_CONTEXT_OR_TOKEN_FORBIDDEN');
  });
});

describe('emitApiReleaseStatus (FC 107 C2)', () => {
  const ready: ReleaseStatusInput = {
    gitSha: SHA,
    dbConnected: true,
    snapshotSynced: true,
    context: API_RELEASE_CONTEXT,
  };

  it('sets yekora/api-release to success on the served commit', async () => {
    const fetchImpl = answers(json({}, 201));
    await expect(
      emitApiReleaseStatus(token, REPO, ready, 'x'.repeat(200), fetchImpl)
    ).resolves.toBe('STATUS_POST_SUCCESS');
    const call = callOf(fetchImpl, 0);
    expect(call.url).toBe(
      `https://api.github.com/repos/owner/repo/statuses/${SHA}`
    );
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({
      state: 'success',
      context: 'yekora/api-release',
      description: 'x'.repeat(140),
    });
  });

  it('asks GitHub nothing when T1.3 refuses', async () => {
    const fetchImpl = answers();
    await expect(
      emitApiReleaseStatus(
        token,
        REPO,
        { ...ready, snapshotSynced: false },
        'd',
        fetchImpl
      )
    ).resolves.toBe('STATUS_PREREQ_NOT_READY');
    await expect(
      emitApiReleaseStatus(null, REPO, ready, 'd', fetchImpl)
    ).resolves.toBe('STATUS_CONTEXT_OR_TOKEN_FORBIDDEN');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is STATUS_POST_FAILED on a refusal or a network error', async () => {
    await expect(
      emitApiReleaseStatus(token, REPO, ready, 'd', answers(json({}, 403)))
    ).resolves.toBe('STATUS_POST_FAILED');
    await expect(
      emitApiReleaseStatus(token, REPO, ready, 'd', async () => {
        throw new TypeError('fetch failed');
      })
    ).resolves.toBe('STATUS_POST_FAILED');
  });

  it('uses the real fetch by default', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({}, 201));
    await expect(emitApiReleaseStatus(token, REPO, ready, 'd')).resolves.toBe(
      'STATUS_POST_SUCCESS'
    );
    spy.mockRestore();
  });
});

describe('publishCatalog (FC 107 T2.3, FC 116 T2.3)', () => {
  const HASH = 'a'.repeat(64);
  const CAPTURED = new Date('2026-12-20T18:26:44.848Z');
  const dispatched = () => answers(new Response(null, { status: 204 }));

  it('publishes the snapshot first, then dispatches the run', async () => {
    const order: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      order.push('dispatch');
      return new Response(null, { status: 204 });
    });
    await expect(
      publishCatalog(
        {
          token,
          repository: REPO,
          syncSnapshot: async () => {
            order.push('snapshot');
            return {
              outcome: 'SNAPSHOT_PUSHED',
              capturedAt: CAPTURED,
              catalogSha256: HASH,
            };
          },
        },
        fetchImpl
      )
    ).resolves.toEqual({
      outcome: 'CAT_PUBLISH_REQUESTED',
      snapshotCapturedAt: CAPTURED,
      catalogSha256: HASH,
    });
    expect(order).toEqual(['snapshot', 'dispatch']);
  });

  it('dispatches when the snapshot was already in place', async () => {
    await expect(
      publishCatalog(
        {
          token,
          repository: REPO,
          syncSnapshot: async () => ({
            outcome: 'SNAPSHOT_UNCHANGED',
            capturedAt: CAPTURED,
            catalogSha256: HASH,
          }),
        },
        dispatched()
      )
    ).resolves.toEqual({
      outcome: 'CAT_PUBLISH_REQUESTED',
      snapshotCapturedAt: CAPTURED,
      catalogSha256: HASH,
    });
  });

  it('dispatches with the legacy token, which has no snapshot to publish', async () => {
    const fetchImpl = dispatched();
    await expect(
      publishCatalog(
        {
          token: async () => 'github_pat_x',
          repository: REPO,
          syncSnapshot: null,
        },
        fetchImpl
      )
    ).resolves.toEqual({
      outcome: 'CAT_PUBLISH_REQUESTED',
      snapshotCapturedAt: null,
      catalogSha256: null,
    });
    expect(callOf(fetchImpl, 0).headers.Authorization).toBe(
      'Bearer github_pat_x'
    );
  });

  it('does not dispatch when GitHub did not take the snapshot', async () => {
    const fetchImpl = dispatched();
    await expect(
      publishCatalog(
        {
          token,
          repository: REPO,
          syncSnapshot: async () => ({
            outcome: 'SNAPSHOT_PUSH_FAILED',
            capturedAt: CAPTURED,
            catalogSha256: HASH,
          }),
        },
        fetchImpl
      )
    ).resolves.toMatchObject({ outcome: 'CAT_PUBLISH_FAILED' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails when no token could be had', async () => {
    await expect(
      publishCatalog(
        {
          token: async () => {
            throw new Error('GITHUB_APP_TOKEN_FAILED: GitHub answered 500');
          },
          repository: REPO,
          syncSnapshot: null,
        },
        dispatched()
      )
    ).resolves.toMatchObject({ outcome: 'CAT_PUBLISH_FAILED' });
  });

  it('uses the real fetch by default', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    await expect(
      publishCatalog({ token, repository: REPO, syncSnapshot: null })
    ).resolves.toEqual({
      outcome: 'CAT_PUBLISH_REQUESTED',
      snapshotCapturedAt: null,
      catalogSha256: null,
    });
    spy.mockRestore();
  });
});
