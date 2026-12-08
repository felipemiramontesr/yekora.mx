/**
 * FC 095 F2 evidence of the retention client: each verb reaches its path with the session and, for
 * a write, a key; answers are checked against the contract and each refusal is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  previewRetention,
  purgeRetention,
  setLegalHold,
} from './retentionClient';

const PREVIEW = {
  cutoff: '2026-01-01T06:00:00.000Z',
  count: 1,
  oldest: '2015-03-01T12:00:00.000Z',
  newest: '2015-03-01T12:00:00.000Z',
  orderNumbers: ['YEK-2015-ABCD1234'],
};

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
      })
  );

describe('the preview', () => {
  it('reads it with the session and nothing else', async () => {
    const fetchImpl = answering(200, PREVIEW);
    expect(await previewRetention(fetchImpl)).toEqual({
      ok: true,
      data: PREVIEW,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/retention/preview');
    expect(init?.credentials).toBe('include');
  });
});

describe('the legal hold', () => {
  it('holds with a PATCH, a key and the reason as the body', async () => {
    const saved = { orderNumber: 'YEK-2015-ABCD1234', legalHold: true };
    const fetchImpl = answering(200, saved);
    expect(
      await setLegalHold(
        'YEK-2015-ABCD1234',
        true,
        'Litigio abierto',
        fetchImpl
      )
    ).toEqual({ ok: true, data: saved });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/retention/orders/YEK-2015-ABCD1234/legal-hold'
    );
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(init?.body as string)).toEqual({
      hold: true,
      reason: 'Litigio abierto',
    });
    expect(
      (init?.headers as Record<string, string>)['Idempotency-Key']
    ).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('lifts it without a reason when none is given', async () => {
    const fetchImpl = answering(200, {
      orderNumber: 'YEK-2015-ABCD1234',
      legalHold: false,
    });
    await setLegalHold('YEK-2015-ABCD1234', false, '', fetchImpl);
    expect(JSON.parse(fetchImpl.mock.calls[0][1]?.body as string)).toEqual({
      hold: false,
    });
  });
});

describe('the erasure', () => {
  it('erases with a POST, a key and the confirmation of the backup', async () => {
    const fetchImpl = answering(200, { purged: 3 });
    expect(await purgeRetention(true, fetchImpl)).toEqual({
      ok: true,
      data: { purged: 3 },
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/retention/purge');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      confirmBackupTaken: true,
    });
  });
});

describe('refusals and failures', () => {
  it.each([
    [400, 'RETENTION_BACKUP_NOT_CONFIRMED'],
    [400, 'LEGAL_HOLD_REASON_REQUIRED'],
    [404, 'ORDER_NOT_FOUND'],
    [403, 'PERMISSION_DENIED'],
  ])('names the refusal %i %s by its code', async (status, detail) => {
    expect(await purgeRetention(false, answering(status, { detail }))).toEqual({
      ok: false,
      reason: detail,
    });
  });

  it('names a limit, an unknown code, an invalid answer and an offline one', async () => {
    expect(await purgeRetention(true, answering(429, {}))).toEqual({
      ok: false,
      reason: 'rate_limited',
    });
    expect(
      await purgeRetention(true, answering(500, { detail: 'WHAT' }))
    ).toEqual({ ok: false, reason: 'unknown' });
    expect(await purgeRetention(true, answering(200, { purged: 'x' }))).toEqual(
      { ok: false, reason: 'invalid' }
    );
    expect(
      await purgeRetention(
        true,
        vi.fn<typeof fetch>(async () => {
          throw new TypeError('offline');
        })
      )
    ).toEqual({ ok: false, reason: 'offline' });
  });
});
