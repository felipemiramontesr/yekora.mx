/**
 * Client of the security section of the account (FC 079 F2): the change of password, the open
 * sessions, the remembered devices and the second factor. The API decides every rule; this client
 * only carries the request and names a refusal by its machine code (the problem's `detail`).
 *
 * Like the other clients it never throws. The change of password carries a fresh `Idempotency-Key`.
 * The secret of an authenticator and the backup codes are returned to the caller and kept nowhere.
 *
 * @module
 */
import type { z } from 'zod';
import {
  confirmResponseSchema,
  enrollResponseSchema,
} from '@/lib/account/authTypes';
import { PASSWORD_PROBLEMS } from '@/lib/account/passwordPolicy';
import {
  deviceListSchema,
  type passwordChangeRequestSchema,
  securityDoneSchema,
  sessionListSchema,
  twoFactorStateSchema,
} from '@/lib/account/securityTypes';
import { sessionRequest, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep before the Argon2id work (FC 028). */
const TIMEOUT_MS = 25_000;

/** Refusals the section explains by name. */
const CODES = [
  ...Object.values(PASSWORD_PROBLEMS),
  'PASSWORD_BREACHED',
  'INVALID_CURRENT_PASSWORD',
  'PASSWORD_CONFIRMATION_MISMATCH',
  'PASSWORD_IDENTICAL_TO_CURRENT',
  'SESSION_NOT_FOUND',
  'SESSION_FORBIDDEN',
  'CANNOT_REVOKE_CURRENT_SESSION',
  'DEVICE_NOT_FOUND',
  'DEVICE_FORBIDDEN',
  'TOTP_ALREADY_ENABLED',
  'TOTP_NOT_ENROLLED',
  'TOTP_NOT_ENABLED',
  'INVALID_TOTP_CODE',
  'INVALID_2FA_CODE',
  'STAFF_TOTP_MANDATORY_REJECT',
  'INVALID_REQUEST',
  'AUTH_UNAVAILABLE',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request gave no usable answer. */
export type SecurityFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** The refusal of an answer, by its machine code or its status. */
function refusal(status: number, body: unknown): SecurityFailure {
  if (status === 429) return 'rate_limited';
  const detail = (body as { detail?: unknown } | undefined)?.detail;
  return CODES.find((code) => code === detail) ?? 'unknown';
}

/** One request with the session cookie. */
function request<T>(
  path: string,
  schema: z.ZodType<T>,
  fetchImpl: typeof fetch,
  write: {
    method: 'POST' | 'DELETE';
    body?: object;
    /** True when the route runs once per key. */
    once?: boolean;
  } | null = null
) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (write?.body) headers['Content-Type'] = 'application/json';
  if (write?.once) headers['Idempotency-Key'] = crypto.randomUUID();
  return sessionRequest(
    fetchImpl,
    `/v1/account/${path}`,
    { method: write?.method ?? 'GET', headers, body: write?.body },
    TIMEOUT_MS,
    schema,
    refusal
  );
}

/**
 * Changes the password from the session; the other sessions and the remembered devices end.
 *
 * @param body - The current password, the new one and its confirmation.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether it changed, or why not.
 */
export function changePassword(
  body: z.input<typeof passwordChangeRequestSchema>,
  fetchImpl: typeof fetch = fetch
) {
  return request('password', securityDoneSchema, fetchImpl, {
    method: 'POST',
    body,
    once: true,
  });
}

/**
 * Reads the open sessions, newest first.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The sessions, or why not.
 */
export function listSessions(fetchImpl: typeof fetch = fetch) {
  return request('sessions', sessionListSchema, fetchImpl);
}

/**
 * Closes another session of the account.
 *
 * @param id - The id of the session, as listed.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether it closed, or why not.
 */
export function closeSession(id: string, fetchImpl: typeof fetch = fetch) {
  return request(`sessions/${id}`, securityDoneSchema, fetchImpl, {
    method: 'DELETE',
  });
}

/**
 * Closes every session but this one.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether they closed, or why not.
 */
export function closeOtherSessions(fetchImpl: typeof fetch = fetch) {
  return request('sessions', securityDoneSchema, fetchImpl, {
    method: 'DELETE',
  });
}

/**
 * Reads the remembered devices.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The devices, or why not.
 */
export function listDevices(fetchImpl: typeof fetch = fetch) {
  return request('devices', deviceListSchema, fetchImpl);
}

/**
 * Forgets one remembered device.
 *
 * @param id - The id of the device, as listed.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether it was forgotten, or why not.
 */
export function forgetDevice(id: number, fetchImpl: typeof fetch = fetch) {
  return request(`devices/${id}`, securityDoneSchema, fetchImpl, {
    method: 'DELETE',
  });
}

/**
 * Forgets every remembered device.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether they were forgotten, or why not.
 */
export function forgetAllDevices(fetchImpl: typeof fetch = fetch) {
  return request('devices', securityDoneSchema, fetchImpl, {
    method: 'DELETE',
  });
}

/**
 * Whether the second factor is on, and whether the account must keep it.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The state, or why not.
 */
export function readTwoFactor(fetchImpl: typeof fetch = fetch) {
  return request('2fa', twoFactorStateSchema, fetchImpl);
}

/**
 * Starts the enrolment of an authenticator.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The secret and its `otpauth://` address, or why not.
 */
export function setupTotp(fetchImpl: typeof fetch = fetch) {
  return request('2fa/totp/setup', enrollResponseSchema, fetchImpl, {
    method: 'POST',
  });
}

/**
 * Turns the second factor on with the first code of the authenticator.
 *
 * @param code - Six digits.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The backup codes, shown this once, or why not.
 */
export function enableTotp(code: string, fetchImpl: typeof fetch = fetch) {
  return request('2fa/totp/enable', confirmResponseSchema, fetchImpl, {
    method: 'POST',
    body: { code },
  });
}

/**
 * Turns the second factor off.
 *
 * @param body - The password, and a code of the authenticator or a backup code.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether it was turned off, or why not.
 */
export function disableTotp(
  body: { password: string; code: string },
  fetchImpl: typeof fetch = fetch
) {
  return request('2fa/totp/disable', securityDoneSchema, fetchImpl, {
    method: 'POST',
    body,
  });
}

/**
 * Replaces the backup codes.
 *
 * @param password - The current password.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The eight new codes, shown this once, or why not.
 */
export function regenerateBackupCodes(
  password: string,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '2fa/backup-codes/regenerate',
    confirmResponseSchema,
    fetchImpl,
    { method: 'POST', body: { password } }
  );
}

/** The refusals of a recovery that the panel of the owner words by name (FC 083). */
const RECOVERY_CODES = [
  'INVALID_OWNER_STEPUP_OR_REASON',
  'USER_NOT_FOUND',
  'STAFF_2FA_CANNOT_BE_RECOVERED',
  'TOTP_NOT_ENABLED',
] as const;

/** The refusal of a recovery: one of its four codes, or what any other request would say. */
function recoveryRefusal(status: number, body: unknown) {
  const detail = (body as { detail?: unknown } | undefined)?.detail;
  return (
    RECOVERY_CODES.find((code) => code === detail) ?? refusal(status, body)
  );
}

/**
 * Turns off the second factor of a customer who lost it (FC 083, K-94); only the owner may, with
 * the code of its own authenticator, and every session of that customer ends.
 *
 * The key is the caller's to keep: sent again with the same body after a request that got no
 * answer, a recovery already applied answers its success again.
 *
 * @param body - The customer's e-mail, the reason that is audited and the owner's code.
 * @param idempotencyKey - A UUIDv4; a new one when none is given.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether it was turned off, or why not.
 */
export function recoverCustomer2fa(
  body: { targetEmail: string; reason: string; ownerTotpCode: string },
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return sessionRequest(
    fetchImpl,
    '/v1/admin/users/recover-2fa',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body,
    },
    TIMEOUT_MS,
    securityDoneSchema,
    recoveryRefusal
  );
}
