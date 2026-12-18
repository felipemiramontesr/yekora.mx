/**
 * FC 107 T2.4 evidence: only `yekora/api-release`, `success`, set by the App proves the release
 * (T1.4, 8 rows); the wait reads the commit's statuses from api.github.com with the backoff of
 * apiHealthPoll.ts, treats GitHub's silence as pending and never leaves the apiv1 marker.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  acceptApiReleaseStatus,
  API_RELEASE_CONTEXT,
  CATALOG_PUBLISHER,
  type CommitStatus,
  waitForReleaseStatus,
} from './apiStatusPoll';

const SHA = 'a'.repeat(40);
const TOKEN = 'ghs_run_token';

/** A status for one row: C the context, T the state, A the creator. */
const status = (c: boolean, t: boolean, a: boolean): CommitStatus => ({
  context: c ? API_RELEASE_CONTEXT : '🔱 Yekora Global Certification',
  state: t ? 'success' : 'pending',
  creator: { login: a ? CATALOG_PUBLISHER : 'felipemiramontesr' },
});

describe('acceptApiReleaseStatus (T1.4, 8 rows)', () => {
  it.each([
    [true, true, true, 'API_RELEASE_STATUS_VERIFIED'],
    [true, true, false, 'STATUS_UNTRUSTED_CREATOR'],
    [true, false, true, 'STATUS_NOT_SUCCESS'],
    [true, false, false, 'STATUS_NOT_SUCCESS'],
    [false, true, true, 'STATUS_WRONG_CONTEXT'],
    [false, true, false, 'STATUS_WRONG_CONTEXT'],
    [false, false, true, 'STATUS_WRONG_CONTEXT'],
    [false, false, false, 'STATUS_WRONG_CONTEXT'],
  ] as const)('C=%s T=%s A=%s → %s', (c, t, a, code) => {
    expect(acceptApiReleaseStatus(status(c, t, a))).toBe(code);
  });

  it('refuses a status with no creator', () => {
    expect(
      acceptApiReleaseStatus({ ...status(true, true, true), creator: null })
    ).toBe('STATUS_UNTRUSTED_CREATOR');
  });
});

/** A wait whose clock moves by each pause, with the given answers in order. */
function harness(...answers: (Response | Error)[]) {
  let now = 0;
  const fetchImpl = vi.fn<typeof fetch>();
  for (const answer of answers) {
    if (answer instanceof Error) fetchImpl.mockRejectedValueOnce(answer);
    else fetchImpl.mockResolvedValueOnce(answer);
  }
  const lines: string[] = [];
  const deps = {
    fetchImpl,
    token: TOKEN,
    sleep: vi.fn(async (ms: number) => {
      now += ms;
    }),
    now: () => now,
    log: (line: string) => lines.push(line),
  };
  return { deps, lines, fetchImpl };
}

const list = (...statuses: CommitStatus[]) => Response.json(statuses);

describe('waitForReleaseStatus (FC 107 T2.4)', () => {
  it('reads the statuses of the commit with the token and ends on the App’s success', async () => {
    const { deps, lines, fetchImpl } = harness(
      list(status(true, false, true)),
      list(status(true, true, true), status(false, true, true))
    );
    const outcome = await waitForReleaseStatus(
      { repository: 'owner/repo', expectedSha: SHA },
      deps
    );
    expect(outcome).toEqual({ ok: true, seconds: 3 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      `https://api.github.com/repos/owner/repo/commits/${SHA}/statuses?per_page=30`
    );
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(lines).toEqual([
      '[WAIT_STATUS_RETRY] request 1: 1 status(es), none accepted (STATUS_NOT_SUCCESS); next in 3 s',
      `[WAIT_STATUS] OK yekora/api-release success by yekora-catalog-publisher[bot] on ${SHA} after 3 s (2 request(s))`,
    ]);
  });

  it('keeps waiting through silence, refusals and statuses of others', async () => {
    const { deps, lines } = harness(
      new TypeError('fetch failed'),
      Response.json({ message: 'Server Error' }, { status: 502 }),
      new Response('oops', { status: 200 }),
      list(),
      list(status(true, true, false)),
      list(status(true, true, true))
    );
    const outcome = await waitForReleaseStatus(
      { repository: 'owner/repo', expectedSha: SHA },
      deps
    );
    expect(outcome.ok).toBe(true);
    expect(lines.slice(0, 5)).toEqual([
      '[WAIT_STATUS_RETRY] request 1: network (TypeError); next in 3 s',
      '[WAIT_STATUS_RETRY] request 2: HTTP 502; next in 6 s',
      '[WAIT_STATUS_RETRY] request 3: HTTP 200; next in 12 s',
      '[WAIT_STATUS_RETRY] request 4: 0 status(es), none accepted; next in 15 s',
      '[WAIT_STATUS_RETRY] request 5: 1 status(es), none accepted (STATUS_UNTRUSTED_CREATOR); next in 15 s',
    ]);
  });

  it('gives up when the budget runs out, saying the last answer and leaving no marker', async () => {
    const { deps, lines } = harness(list(), list(), list());
    const outcome = await waitForReleaseStatus(
      { repository: 'owner/repo', expectedSha: SHA, budgetMs: 8_000 },
      deps
    );
    expect(outcome).toEqual({ ok: false });
    expect(lines.at(-1)).toBe(
      `FATAL: no yekora/api-release from yekora-catalog-publisher[bot] on ${SHA} after 8 s; last answer: 0 status(es), none accepted`
    );
    expect(lines.join('\n')).not.toContain(TOKEN);
  });
});
