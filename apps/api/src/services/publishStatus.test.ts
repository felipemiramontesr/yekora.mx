/**
 * FC 116 T2.2 · T2.3 · T2.4 evidence: the state of the publication from `audit_log` and GitHub,
 * over an emulated GitHub with the answers of its REST API. The SQL itself is proved on MariaDB in
 * db.integration.test.ts; here the double keeps the moment each count starts from.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from './db';
import { createPublishStatus } from './publishStatus';

const DEPLOY = '🚀 Deployment to Hostinger';
const RELEASE = '📦 API release (apiv1.yekora.mx)';
const CHECK = '🔍 Lighthouse after a catalog publication';
/** Two commits of catalog-data; the first has parts that start with zero. */
const C1 = '00000000deadbeef0000000100a0b0c0ffffffff';
const C2 = '2'.repeat(40);
const at = (time: string) => `2026-12-20T${time}Z`;

interface Job {
  name: string;
  conclusion: string | null;
}

/** A run of deploy.yml with its jobs; a deployed one by default. */
function run(id: number, created: string, change: object = {}) {
  return {
    id,
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    created_at: at(created),
    run_started_at: at(created),
    updated_at: at(created),
    jobs: [{ name: DEPLOY, conclusion: 'success' }] as Job[],
    ...change,
  };
}
type Run = ReturnType<typeof run>;

let clock: Date;
let runs: Run[];
let retries: object[];
/** The commits of catalog-data: when each was written and when its catalog was read. */
let commits: { sha: string; date: string; publishedAt?: string }[];
let down: boolean;
let request: { requested: string; captured: string | null } | null;
let auditCut: string | null;
let pending: number;
let counted: Date[];
let auditAsked: unknown[];

const github = vi.fn<typeof fetch>(async (input) => {
  if (down) return new Response('{}', { status: 502 });
  const url = new URL(String(input));
  const path = url.pathname.replace('/repos/owner/repo', '');
  if (path === '/actions/workflows/deploy.yml/runs')
    return Response.json({ workflow_runs: runs });
  if (path === '/actions/workflows/deploy-retry.yml/runs')
    return Response.json({ workflow_runs: retries });
  const jobs = /^\/actions\/runs\/(\d+)\/jobs$/.exec(path);
  if (jobs) {
    const found = runs.find(({ id }) => id === Number(jobs[1]));
    return Response.json({
      jobs: found?.jobs.map((job) => ({
        ...job,
        completed_at: found.updated_at,
      })),
    });
  }
  if (path === '/commits') {
    const until = url.searchParams.get('until') as string;
    return Response.json(
      commits
        .filter(({ date }) => date <= until)
        .slice(0, 1)
        .map(({ sha, date }) => ({ sha, commit: { committer: { date } } }))
    );
  }
  const commit = commits.find(({ sha }) => sha === url.searchParams.get('ref'));
  return Response.json({ publishedAt: commit?.publishedAt });
});

const db: Pick<Db, 'query'> = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    if (text.startsWith('SELECT COUNT(*)')) {
      counted.push(params[0] as Date);
      return [
        {
          pending_count: String(pending),
          oldest_pending_at: pending > 0 ? at('10:30:00') : null,
        },
      ] as Row[];
    }
    if (text.startsWith('SELECT MAX(captured)')) {
      auditAsked.push(params[0]);
      return (auditCut === null ? [] : [{ captured: auditCut }]) as Row[];
    }
    return (request === null ? [] : [request]) as Row[];
  },
};

const reader = () =>
  createPublishStatus({
    db,
    port: {
      token: async () => 'ghs_token',
      repository: 'owner/repo',
      syncSnapshot: null,
    },
    now: () => clock,
  });
const read = () => reader().read();
const since = () => counted.map((date) => date.toISOString());

beforeEach(() => {
  clock = new Date(at('12:00:00'));
  runs = [run(1, '10:00:00')];
  retries = [];
  commits = [{ sha: C1, date: at('09:59:58'), publishedAt: at('09:59:56') }];
  down = false;
  request = null;
  auditCut = null;
  pending = 0;
  counted = [];
  auditAsked = [];
  github.mockClear();
  vi.stubGlobal('fetch', github);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('what is online (T2.3)', () => {
  it('is clean when nothing was saved since the published catalog was read', async () => {
    await expect(read()).resolves.toEqual({
      state: 'clean',
      pendingCount: 0,
      oldestPendingAt: null,
      staleReminder: false,
      lastPublishedAt: at('10:00:00'),
      activeStartedAt: null,
      lastFailureAt: null,
      failureReason: null,
      postPublishWarning: false,
    });
    expect(since()).toEqual([at('09:59:56').replace('Z', '.000Z')]);
    expect(auditAsked).toEqual([at('10:00:00')]);
  });

  it('counts what waits, from the later of the snapshot and the requested publication', async () => {
    pending = 2;
    auditCut = at('09:59:57.900');
    await expect(read()).resolves.toMatchObject({
      state: 'pending',
      pendingCount: 2,
      oldestPendingAt: at('10:30:00'),
    });
    auditCut = at('09:00:00');
    await read();
    // The moment is cut to its second: a change saved in that second stays pending.
    expect(since()).toEqual([
      at('09:59:57').replace('Z', '.000Z'),
      at('09:59:56').replace('Z', '.000Z'),
    ]);
  });

  it.each([
    ['says nothing', undefined],
    ['claims a later moment', at('11:00:00')],
  ])(
    'takes the time of the commit when the snapshot %s',
    async (_c, publishedAt) => {
      commits = [{ sha: C1, date: at('09:59:58'), publishedAt }];
      await read();
      expect(since()).toEqual([at('09:59:58').replace('Z', '.000Z')]);
    }
  );

  it('looks back for the run that put the site online, past skipped deploys and other events', async () => {
    runs = [
      run(5, '11:40:00', { event: 'schedule' }),
      run(4, '11:30:00', {
        conclusion: 'failure',
        run_attempt: 6,
        jobs: [{ name: DEPLOY, conclusion: 'failure' }],
      }),
      run(3, '11:00:00', { jobs: [{ name: DEPLOY, conclusion: 'skipped' }] }),
      run(1, '10:00:00'),
    ];
    pending = 1;
    await expect(read()).resolves.toMatchObject({
      state: 'failed',
      lastPublishedAt: at('10:00:00'),
      lastFailureAt: at('11:30:00'),
      failureReason: 'PUBLISH_FAILURE_RETRIES_EXHAUSTED',
    });
    expect(auditAsked).toEqual([at('10:00:00')]);
  });

  it('never counts a run whose deploy was skipped as published', async () => {
    runs = [
      run(2, '11:00:00', { jobs: [{ name: DEPLOY, conclusion: 'skipped' }] }),
      run(1, '10:00:00'),
    ];
    await expect(read()).resolves.toMatchObject({
      state: 'failed',
      failureReason: 'PUBLISH_FAILURE_FINAL_SCOPE',
      lastPublishedAt: at('10:00:00'),
    });
  });

  it('is published while the check after the deploy runs, and warns when it failed', async () => {
    const jobs = (conclusion: string | null) => [
      { name: DEPLOY, conclusion: 'success' },
      { name: CHECK, conclusion },
    ];
    runs = [
      run(1, '10:00:00', {
        status: 'in_progress',
        conclusion: null,
        jobs: jobs(null),
      }),
    ];
    await expect(read()).resolves.toMatchObject({
      state: 'clean',
      postPublishWarning: false,
    });
    runs = [
      run(1, '10:00:00', { conclusion: 'failure', jobs: jobs('failure') }),
    ];
    await expect(read()).resolves.toMatchObject({
      state: 'clean',
      postPublishWarning: true,
    });
  });
});

describe('while it publishes (T2.3)', () => {
  const ACTIVE = {
    status: 'in_progress',
    conclusion: null,
    jobs: [{ name: DEPLOY, conclusion: null }],
  };

  it('counts only what the publication under way does not carry', async () => {
    runs = [run(2, '11:58:00', ACTIVE), run(1, '10:00:00')];
    commits.unshift({
      sha: C2,
      date: at('11:57:58'),
      publishedAt: at('11:57:56'),
    });
    pending = 1;
    await expect(read()).resolves.toMatchObject({
      state: 'publishing',
      pendingCount: 1,
      activeStartedAt: at('11:58:00'),
      lastPublishedAt: at('10:00:00'),
    });
    expect(since()).toEqual([at('11:57:56').replace('Z', '.000Z')]);
    expect(auditAsked).toEqual([at('11:58:00')]);
  });

  it.each([
    ['its snapshot', at('11:59:28.500'), at('11:59:28')],
    ['its request, without a snapshot', null, at('11:59:30')],
  ])(
    'is under way from the request, before GitHub lists the run, counting from %s',
    async (_case, captured, cut) => {
      request = { requested: at('11:59:30.250'), captured };
      await expect(read()).resolves.toMatchObject({
        state: 'publishing',
        activeStartedAt: at('11:59:30.250'),
      });
      expect(since()).toEqual([cut.replace('Z', '.000Z')]);
    }
  );

  it('stops waiting for a run GitHub never listed', async () => {
    request = { requested: at('11:58:30'), captured: at('11:58:28') };
    pending = 1;
    await expect(read()).resolves.toMatchObject({ state: 'pending' });
  });

  it('knows its run when GitHub lists it, also in the second of the snapshot', async () => {
    request = { requested: at('11:59:30'), captured: at('11:59:28.500') };
    runs = [run(2, '11:59:28'), run(1, '10:00:00')];
    await expect(read()).resolves.toMatchObject({ state: 'clean' });
  });
});

describe('when a run fails (T1.2, T2.4)', () => {
  /** A run that failed at 11:59:50 in these jobs. */
  const failed = (change: object = {}, jobs: string[] = [DEPLOY]) => [
    run(2, '11:50:00', {
      conclusion: 'failure',
      updated_at: at('11:59:50'),
      jobs: jobs.map((name) => ({ name, conclusion: 'failure' })),
      ...change,
    }),
    run(1, '10:00:00'),
  ];
  const retry = (change: object) => ({
    status: 'completed',
    created_at: at('11:59:51'),
    updated_at: at('11:59:52'),
    ...change,
  });

  it('is still publishing while GitHub may retry the network by itself', async () => {
    runs = failed();
    await expect(read()).resolves.toMatchObject({
      state: 'publishing',
      failureReason: null,
    });
    runs = failed({}, [RELEASE, DEPLOY]);
    retries = [retry({ status: 'in_progress' })];
    clock = new Date(at('12:05:00'));
    await expect(read()).resolves.toMatchObject({ state: 'publishing' });
  });

  it('is still publishing at the third attempt while deploy-retry.yml decides (FC 119)', async () => {
    runs = failed({ run_attempt: 3 });
    retries = [retry({ status: 'in_progress' })];
    await expect(read()).resolves.toMatchObject({ state: 'publishing' });
  });

  it('gives GitHub a moment to list the run it just started again', async () => {
    runs = failed();
    retries = [retry({ updated_at: at('11:59:55') })];
    await expect(read()).resolves.toMatchObject({ state: 'publishing' });
  });

  it.each([
    [
      'the retry was declined',
      () => {
        runs = failed();
        retries = [retry({ updated_at: at('11:59:50') })];
      },
      'PUBLISH_FAILURE_RETRY_DECLINED',
    ],
    [
      'no retry appeared in a minute, only one of an older run',
      () => {
        runs = failed({ updated_at: at('11:58:50') });
        retries = [retry({ created_at: at('11:40:00') })];
      },
      'PUBLISH_FAILURE_RETRY_DECLINED',
    ],
    [
      'it was the sixth attempt (FC 119)',
      () => {
        runs = failed({ run_attempt: 6 });
      },
      'PUBLISH_FAILURE_RETRIES_EXHAUSTED',
    ],
    [
      // FC 119: off AWS deploy-retry.yml declines the third attempt; the API reads no logs.
      'deploy-retry.yml declined the third attempt',
      () => {
        runs = failed({ run_attempt: 3 });
        retries = [retry({ updated_at: at('11:59:50') })];
      },
      'PUBLISH_FAILURE_RETRY_DECLINED',
    ],
    [
      'a job failed for another reason',
      () => {
        runs = failed({}, [DEPLOY, '🔍 SonarQube Quality Gate']);
      },
      'PUBLISH_FAILURE_NON_NETWORK',
    ],
    [
      'no job says why',
      () => {
        runs = failed({ jobs: [{ name: DEPLOY, conclusion: null }] });
      },
      'PUBLISH_FAILURE_NON_NETWORK',
    ],
    [
      'it was cancelled',
      () => {
        runs = failed({ conclusion: 'cancelled' });
      },
      'PUBLISH_FAILURE_FINAL_SCOPE',
    ],
  ])('has failed for good when %s', async (_case, arrange, failureReason) => {
    arrange();
    await expect(read()).resolves.toMatchObject({
      state: 'failed',
      failureReason,
      lastPublishedAt: at('10:00:00'),
    });
  });

  it('keeps every change since the store last went online', async () => {
    runs = failed({ run_attempt: 6 });
    pending = 4;
    await expect(read()).resolves.toMatchObject({ pendingCount: 4 });
    expect(since()).toEqual([at('09:59:56').replace('Z', '.000Z')]);
  });
});

describe('without GitHub (T2.2)', () => {
  it.each([
    ['its snapshot', { requested: at('09:00:02'), captured: at('09:00:00') }],
    ['its request', { requested: at('09:00:00'), captured: null }],
  ])(
    'counts from the last publication requested here, by %s',
    async (_c, asked) => {
      down = true;
      request = asked;
      pending = 3;
      await expect(read()).resolves.toMatchObject({
        state: 'unavailable',
        pendingCount: 3,
        failureReason: 'github_unreachable',
      });
      expect(since()).toEqual([at('09:00:00').replace('Z', '.000Z')]);
    }
  );

  it('counts everything when none was ever requested', async () => {
    down = true;
    await read();
    expect(since()).toEqual(['1970-01-01T00:00:00.000Z']);
  });

  it.each([
    ['GitHub lists no run', []],
    [
      'no recent run put the site online',
      [run(1, '10:00:00', { jobs: [{ name: DEPLOY, conclusion: 'failure' }] })],
    ],
  ])('is unavailable when %s', async (_case, listed) => {
    runs = listed;
    await expect(read()).resolves.toMatchObject({ state: 'unavailable' });
  });

  it('says it is not configured without a way to GitHub, and asks nothing', async () => {
    const status = await createPublishStatus({
      db,
      port: null,
      now: () => clock,
    }).read();
    expect(status).toMatchObject({ state: 'unavailable', failureReason: null });
    expect(github).not.toHaveBeenCalled();
  });
});

describe('the latest run, for the automatic publication (FC 130 O4)', () => {
  it('says how it stands, when it was created and what started it', async () => {
    await expect(reader().latestRun()).resolves.toEqual({
      state: 'published',
      createdAt: at('10:00:00'),
      event: 'workflow_dispatch',
    });
    runs = [
      run(2, '11:00:00', {
        event: 'push',
        conclusion: 'cancelled',
        jobs: [{ name: DEPLOY, conclusion: 'cancelled' }],
      }),
      run(1, '10:00:00'),
    ];
    await expect(reader().latestRun()).resolves.toEqual({
      state: 'failed',
      createdAt: at('11:00:00'),
      event: 'push',
    });
  });

  it('is publishing from the request, before GitHub lists the run', async () => {
    request = { requested: at('11:59:30'), captured: at('11:59:28') };
    await expect(reader().latestRun()).resolves.toMatchObject({
      state: 'publishing',
    });
  });

  it('is unavailable when GitHub cannot be asked, or there is no way to it', async () => {
    const unknown = { state: 'unavailable', createdAt: null, event: null };
    down = true;
    await expect(reader().latestRun()).resolves.toEqual(unknown);
    const closed = createPublishStatus({ db, port: null, now: () => clock });
    await expect(closed.latestRun()).resolves.toEqual(unknown);
  });
});

describe('what it asks GitHub', () => {
  it.each([
    [
      'a commit id that is a path',
      () => {
        commits[0].sha = '../../evil?x=1#';
      },
    ],
    [
      'a run without a date',
      () => {
        runs[0].created_at = 'x&sha=main';
      },
    ],
  ])(
    'goes no further with %s, and is unavailable (A10)',
    async (_case, arrange) => {
      arrange();
      await expect(read()).resolves.toMatchObject({ state: 'unavailable' });
      const asked = github.mock.calls.map(([url]) => String(url)).join(' ');
      expect(asked).not.toContain('evil');
      expect(asked).not.toContain('x&sha');
      expect(asked).not.toContain('/contents/');
    }
  );

  it('asks for the snapshot of the very commit GitHub named, zeros and all', async () => {
    await read();
    const asked = new URL(String(github.mock.calls.at(-1)?.[0]));
    expect(asked.pathname).toBe('/repos/owner/repo/contents/snapshot.json');
    expect(asked.searchParams.get('ref')).toBe(C1);
  });

  it('reuses the answer for ten seconds, reads each snapshot once and forgets on request', async () => {
    const status = reader();
    await status.read();
    const first = github.mock.calls.length;
    clock = new Date(at('12:00:09'));
    await status.read();
    expect(github).toHaveBeenCalledTimes(first);
    clock = new Date(at('12:00:10'));
    await status.read();
    // The snapshot of a commit never changes: it is not read again.
    expect(github).toHaveBeenCalledTimes(first + first - 1);
    status.forget();
    await status.read();
    expect(github).toHaveBeenCalledTimes(first + 2 * (first - 1));
  });
});
