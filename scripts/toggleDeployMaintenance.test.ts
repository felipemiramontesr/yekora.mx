import { describe, expect, it, vi } from 'vitest';
import {
  actionOf,
  reportOf,
  toggleDeployMaintenance,
} from './toggleDeployMaintenance';

const API = 'https://api.example.test';
const TOKEN = 'a'.repeat(40);

/** A fetch that answers once with this status and body, and records the call. */
function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(async () =>
    Response.json(body as object, { status })
  );
}

describe('toggleDeployMaintenance (FC 099 F2 · T1.3 · T2.6)', () => {
  it('opens the window with the bearer token, a POST and a bounded wait', async () => {
    const fetchImpl = answering(200, {
      code: 'DEPLOY_MAINT_APPLIED',
      endsAt: '2026-12-10T22:15:00.000Z',
    });
    const outcome = await toggleDeployMaintenance({
      action: 'start',
      token: TOKEN,
      apiUrl: API,
      fetchImpl,
    });
    expect(outcome).toEqual({
      ok: true,
      code: 'DEPLOY_MAINT_APPLIED',
      endsAt: '2026-12-10T22:15:00.000Z',
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${API}/v1/internal/maintenance/deploy-start`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/json',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('closes it on end, and passes on a manual window the API kept', async () => {
    const fetchImpl = answering(200, {
      code: 'MANUAL_MAINTENANCE_PRESERVED',
      endsAt: null,
    });
    const outcome = await toggleDeployMaintenance({
      action: 'end',
      token: TOKEN,
      apiUrl: API,
      fetchImpl,
    });
    expect(outcome).toEqual({
      ok: true,
      code: 'MANUAL_MAINTENANCE_PRESERVED',
      endsAt: null,
    });
    expect(fetchImpl.mock.calls[0][0]).toBe(
      `${API}/v1/internal/maintenance/deploy-end`
    );
  });

  it('refuses before any call when the token is missing or empty', async () => {
    const fetchImpl = answering(200, {});
    for (const token of [undefined, '']) {
      await expect(
        toggleDeployMaintenance({
          action: 'start',
          token,
          apiUrl: API,
          fetchImpl,
        })
      ).resolves.toEqual({
        ok: false,
        reason: 'MAINTENANCE_DEPLOY_TOKEN is not set',
      });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails on a refusal, the network or an answer outside the contract', async () => {
    const run = (fetchImpl: typeof fetch) =>
      toggleDeployMaintenance({
        action: 'start',
        token: TOKEN,
        apiUrl: API,
        fetchImpl,
      });
    await expect(
      run(answering(401, { detail: 'DEPLOY_TOKEN_INVALID' }))
    ).resolves.toEqual({ ok: false, reason: 'HTTP 401' });
    await expect(
      run(
        vi.fn<typeof fetch>(async () => {
          throw new DOMException('timed out', 'TimeoutError');
        })
      )
    ).resolves.toEqual({ ok: false, reason: 'network: TimeoutError' });
    await expect(
      run(
        vi.fn<typeof fetch>(async () => {
          throw 'offline';
        })
      )
    ).resolves.toEqual({ ok: false, reason: 'network: unknown' });
    await expect(run(answering(200, { code: 'OTHER' }))).resolves.toEqual({
      ok: false,
      reason: 'an answer outside the contract',
    });
    await expect(
      run(vi.fn<typeof fetch>(async () => new Response('not json')))
    ).resolves.toEqual({ ok: false, reason: 'an answer outside the contract' });
  });
});

describe('actionOf and reportOf', () => {
  it('accepts only start and end', () => {
    expect(actionOf(['start'])).toBe('start');
    expect(actionOf(['end', 'extra'])).toBe('end');
    expect(actionOf(['stop'])).toBeNull();
    expect(actionOf([])).toBeNull();
  });

  it('prints the code and the end of the window, never the token', () => {
    expect(
      reportOf('start', {
        ok: true,
        code: 'DEPLOY_MAINT_APPLIED',
        endsAt: '2026-12-10T22:15:00.000Z',
      })
    ).toBe(
      '[DEPLOY_MAINT_APPLIED] deploy maintenance start until 2026-12-10T22:15:00.000Z'
    );
    expect(
      reportOf('end', {
        ok: true,
        code: 'MANUAL_MAINTENANCE_PRESERVED',
        endsAt: null,
      })
    ).toBe('[MANUAL_MAINTENANCE_PRESERVED] deploy maintenance end');
    expect(reportOf('end', { ok: false, reason: 'HTTP 401' })).toBe(
      'FATAL: deploy maintenance end failed: HTTP 401'
    );
  });
});
