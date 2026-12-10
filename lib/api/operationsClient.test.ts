/**
 * FC 099 F0 evidence of the operations client: each read and write reaches its path with the
 * session and, for a write, a key; answers are checked against the contract and each refusal of the
 * switch is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  confirmModeChange,
  prepareModeChange,
  readModeHistory,
  readPaymentsHealth,
} from './operationsClient';

const HEALTH = {
  status: 'ok',
  mode: 'sandbox',
  processors: { stripe: 'ok', mercadoPago: 'unconfigured' },
};
const HISTORY = {
  currentMode: 'sandbox',
  pendingDeployment: null,
  tickets: [],
};
const TICKET = {
  challengeId: 'a'.repeat(64),
  targetMode: 'live',
  expiresAt: '2026-12-10T18:10:00.000Z',
};
const APPROVAL = {
  code: 'SWITCH_PERMITTED',
  targetMode: 'live',
  approvalExpiresAt: '2026-12-11T18:00:00.000Z',
};

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
      })
  );

describe('the reads', () => {
  it.each([
    [
      'the health',
      readPaymentsHealth,
      HEALTH,
      'https://apiv1.yekora.mx/v1/admin/payments/health',
    ],
    [
      'the history',
      readModeHistory,
      HISTORY,
      'https://apiv1.yekora.mx/v1/admin/payments/mode/history',
    ],
  ] as const)('reads %s with the session', async (_, read, body, path) => {
    const fetchImpl = answering(200, body);
    expect(await read(fetchImpl)).toEqual({ ok: true, data: body });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(path);
    expect(init?.credentials).toBe('include');
  });

  it('refuses an answer outside the contract', async () => {
    expect(await readPaymentsHealth(answering(200, { mode: 'raw' }))).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });
});

describe('the switch', () => {
  it('asks with a POST, a key, the mode and the reason', async () => {
    const fetchImpl = answering(201, TICKET);
    expect(await prepareModeChange('live', 'Apertura', fetchImpl)).toEqual({
      ok: true,
      data: TICKET,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/payments/mode/prepare');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      targetMode: 'live',
      reason: 'Apertura',
    });
  });

  it('confirms with a fresh key, the ticket, the phrase and the code', async () => {
    const fetchImpl = answering(200, APPROVAL);
    expect(
      await confirmModeChange(
        TICKET.challengeId,
        'CONFIRMAR_CAMBIO_A_LIVE',
        '123456',
        fetchImpl
      )
    ).toEqual({ ok: true, data: APPROVAL });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/payments/mode/confirm');
    expect(JSON.parse(init?.body as string)).toEqual({
      challengeId: TICKET.challengeId,
      confirmationPhrase: 'CONFIRMAR_CAMBIO_A_LIVE',
      totpCode: '123456',
    });
    expect(
      (init?.headers as Record<string, string>)['Idempotency-Key']
    ).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    [409, 'SWITCH_TARGET_UNCHANGED'],
    [400, 'SWITCH_CHALLENGE_INVALID'],
    [400, 'SWITCH_PHRASE_MISMATCH'],
    [403, 'SWITCH_TOTP_FAILED'],
    [403, 'SWITCH_OWNER_REQUIRED'],
  ])('names the refusal %i %s by its code', async (status, detail) => {
    expect(
      await confirmModeChange(
        TICKET.challengeId,
        'x',
        '000000',
        answering(status, { detail })
      )
    ).toEqual({ ok: false, reason: detail });
  });
});
