/**
 * FC 099 F0 evidence of the operations client: each read and write reaches its path with the
 * session and, for a write, a key; answers are checked against the contract and each refusal of the
 * switch is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  confirmModeChange,
  disableMaintenance,
  enableMaintenance,
  prepareModeChange,
  readMaintenance,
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

describe('the maintenance window (FC 099 F1)', () => {
  const STATE = {
    active: true,
    reason: 'Precios',
    publicMessageEs: 'Volvemos pronto.',
    publicMessageEn: 'Back soon.',
    startedAt: '2026-12-10T18:00:00.000Z',
    endsAt: '2026-12-10T18:30:00.000Z',
    source: 'panel',
    updatedBy: 'Ana Admin',
    updatedAt: '2026-12-10T18:00:00.000Z',
  };
  const WINDOW = {
    reason: 'Precios',
    publicMessageEs: 'Volvemos pronto.',
    publicMessageEn: 'Back soon.',
    durationMinutes: 30,
    totpCode: '123456',
  };

  it('reads the window with the session', async () => {
    const fetchImpl = answering(200, STATE);
    expect(await readMaintenance(fetchImpl)).toEqual({ ok: true, data: STATE });
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/maintenance'
    );
  });

  it('opens and closes it with the given key, the window and the code', async () => {
    const opening = answering(200, STATE);
    expect(await enableMaintenance(WINDOW, 'key-1', opening)).toEqual({
      ok: true,
      data: STATE,
    });
    const [url, init] = opening.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/maintenance/enable');
    expect(JSON.parse(init?.body as string)).toEqual(WINDOW);
    expect((init?.headers as Record<string, string>)['Idempotency-Key']).toBe(
      'key-1'
    );
    const closing = answering(200, { ...STATE, active: false });
    await disableMaintenance('654321', 'key-2', closing);
    const [closeUrl, closeInit] = closing.mock.calls[0];
    expect(closeUrl).toBe(
      'https://apiv1.yekora.mx/v1/admin/maintenance/disable'
    );
    expect(JSON.parse(closeInit?.body as string)).toEqual({
      totpCode: '654321',
    });
  });

  it.each([
    [403, 'MAINT_TOTP_FAILED'],
    [400, 'MAINT_WINDOW_INVALID'],
    [409, 'IDEMP_PAYLOAD_MISMATCH'],
  ])('names the refusal %i %s by its code', async (status, detail) => {
    expect(
      await disableMaintenance('000000', 'k', answering(status, { detail }))
    ).toEqual({ ok: false, reason: detail });
  });
});
