/**
 * FC 079 F2 evidence: each call of the security client goes to its route with the session cookie,
 * only the change of password carries an Idempotency-Key, and a refusal is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  changePassword,
  closeOtherSessions,
  closeSession,
  disableTotp,
  enableTotp,
  forgetAllDevices,
  forgetDevice,
  listDevices,
  listSessions,
  readTwoFactor,
  recoverCustomer2fa,
  regenerateBackupCodes,
  setupTotp,
} from './accountSecurityClient';

const answering = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

const sent = (mock: ReturnType<typeof answering>) => {
  const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
  return {
    path: url.replace(/^https?:\/\/[^/]+/, ''),
    method: init.method,
    credentials: init.credentials,
    headers: init.headers as Record<string, string>,
    body: init.body as string | undefined,
  };
};

const DONE = { success: true };
const LIST = { items: [] };
const CODES = { backupCodes: Array.from({ length: 8 }, () => '12345678') };
const PASSWORDS = {
  currentPassword: 'a',
  newPassword: 'b',
  confirmPassword: 'b',
};

type Call = (f: typeof fetch) => Promise<{ ok: boolean }>;

describe('the security client (FC 079 F2)', () => {
  it.each<[string, Call, unknown, string, string, object | null]>([
    [
      'changes the password',
      (f) => changePassword(PASSWORDS, f),
      DONE,
      'password',
      'POST',
      PASSWORDS,
    ],
    [
      'lists the sessions',
      (f) => listSessions(f),
      LIST,
      'sessions',
      'GET',
      null,
    ],
    [
      'closes one session',
      (f) => closeSession('abc', f),
      DONE,
      'sessions/abc',
      'DELETE',
      null,
    ],
    [
      'closes the others',
      (f) => closeOtherSessions(f),
      DONE,
      'sessions',
      'DELETE',
      null,
    ],
    ['lists the devices', (f) => listDevices(f), LIST, 'devices', 'GET', null],
    [
      'forgets one device',
      (f) => forgetDevice(7, f),
      DONE,
      'devices/7',
      'DELETE',
      null,
    ],
    [
      'forgets every device',
      (f) => forgetAllDevices(f),
      DONE,
      'devices',
      'DELETE',
      null,
    ],
    [
      'reads the second factor',
      (f) => readTwoFactor(f),
      { enabled: false, mandatory: false },
      '2fa',
      'GET',
      null,
    ],
    [
      'starts an enrolment',
      (f) => setupTotp(f),
      { secret: 'ABC234', otpauthUri: 'otpauth://totp/x' },
      '2fa/totp/setup',
      'POST',
      null,
    ],
    [
      'turns it on',
      (f) => enableTotp('123456', f),
      CODES,
      '2fa/totp/enable',
      'POST',
      { code: '123456' },
    ],
    [
      'turns it off',
      (f) => disableTotp({ password: 'a', code: '123456' }, f),
      DONE,
      '2fa/totp/disable',
      'POST',
      { password: 'a', code: '123456' },
    ],
    [
      'asks for new backup codes',
      (f) => regenerateBackupCodes('a', f),
      CODES,
      '2fa/backup-codes/regenerate',
      'POST',
      { password: 'a' },
    ],
  ])('%s', async (name, run, answer, path, method, body) => {
    const mock = answering(200, answer);
    expect((await run(mock)).ok).toBe(true);
    const request = sent(mock);
    expect(request.path).toBe(`/v1/account/${path}`);
    expect(request.method).toBe(method);
    expect(request.credentials).toBe('include');
    expect(request.body).toBe(body ? JSON.stringify(body) : undefined);
    expect('Content-Type' in request.headers).toBe(body !== null);
    expect('Idempotency-Key' in request.headers).toBe(
      name === 'changes the password'
    );
  });

  it.each([
    [400, { detail: 'PASSWORD_BREACHED' }, 'PASSWORD_BREACHED'],
    [400, { detail: 'PASSWORD_LENGTH' }, 'PASSWORD_LENGTH'],
    [429, {}, 'rate_limited'],
    [500, { detail: 'SOMETHING_NEW' }, 'unknown'],
  ])('names a %i refusal', async (status, body, reason) => {
    expect(await listSessions(answering(status, body))).toEqual({
      ok: false,
      reason,
    });
  });

  it('uses the browser’s own fetch when none is given', async () => {
    const mock = answering(200, DONE);
    vi.stubGlobal('fetch', mock);
    await Promise.all([
      changePassword(PASSWORDS),
      listSessions(),
      closeSession('a'),
      closeOtherSessions(),
      listDevices(),
      forgetDevice(1),
      forgetAllDevices(),
      readTwoFactor(),
      setupTotp(),
      enableTotp('123456'),
      disableTotp({ password: 'a', code: '123456' }),
      regenerateBackupCodes('a'),
    ]);
    expect(mock).toHaveBeenCalledTimes(12);
    vi.unstubAllGlobals();
  });
});

describe('the recovery of a second factor by the owner (FC 083)', () => {
  const BODY = {
    targetEmail: 'cliente@ejemplo.com',
    reason: 'Perdió el teléfono',
    ownerTotpCode: '123456',
  };
  const UUID_V4 =
    /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

  it('posts the body to the admin route with the key it is given (T2.4)', async () => {
    const mock = answering(200, DONE);
    const key = '0b6f6c1e-2d3a-4c55-9a43-6a4b3f3f7d10';
    expect((await recoverCustomer2fa(BODY, key, mock)).ok).toBe(true);
    const request = sent(mock);
    expect(request.path).toBe('/v1/admin/users/recover-2fa');
    expect(request.method).toBe('POST');
    expect(request.credentials).toBe('include');
    expect(request.headers['Idempotency-Key']).toBe(key);
    expect(JSON.parse(request.body ?? '')).toEqual(BODY);
  });

  it('makes a UUIDv4 and uses the fetch of the browser when none is given (T2.4)', async () => {
    const mock = answering(200, DONE);
    vi.stubGlobal('fetch', mock);
    await recoverCustomer2fa(BODY);
    expect(sent(mock).headers['Idempotency-Key']).toMatch(UUID_V4);
    vi.unstubAllGlobals();
  });

  it.each([
    'INVALID_OWNER_STEPUP_OR_REASON',
    'USER_NOT_FOUND',
    'STAFF_2FA_CANNOT_BE_RECOVERED',
    'TOTP_NOT_ENABLED',
  ])('names the refusal %s', async (detail) => {
    const mock = answering(422, { detail });
    expect(await recoverCustomer2fa(BODY, undefined, mock)).toMatchObject({
      ok: false,
      reason: detail,
    });
  });

  it.each([
    [429, '{}', 'rate_limited'],
    [500, 'not json', 'unknown'],
  ])(
    'names a %i answer like any other request does',
    async (status, body, reason) => {
      const mock = vi.fn(async () => new Response(body, { status }));
      expect(await recoverCustomer2fa(BODY, undefined, mock)).toMatchObject({
        ok: false,
        reason,
      });
    }
  );
});
