/**
 * Client of the panel «Usuarios, roles y permisos» (FC 072 F2): what `/cuenta/usuarios` asks
 * `/v1/admin/users` and `/v1/admin/roles`. The owner's and the administrator's sessions get an
 * answer; the API decides by the hierarchy, this client only carries the request.
 *
 * Every request carries credentials (the session cookie), and every write an `Idempotency-Key`,
 * so a double click or a retried request never applies twice (ADR 0014). A write of a role takes
 * the key from the console, which keeps it to repeat a request that got no answer and draws a new
 * one for a new intent (FC 089 T0.3).
 * Answers are checked against the same schemas the API uses (lib/account/adminUserTypes.ts and
 * lib/account/staffTypes.ts). Like the other clients it never throws: offline, a timeout, an
 * answer outside the contract or a refusal become a typed reason, the refusal by its machine code
 * (the problem's `detail`).
 *
 * @module
 */
import type { z } from 'zod';
import {
  adminUserListSchema,
  adminUserSchema,
} from '@/lib/account/adminUserTypes';
import {
  type roleCreateRequestSchema,
  roleListSchema,
  type rolePatchRequestSchema,
  roleSchema,
  type staffCreateRequestSchema,
  type staffUpdateRequestSchema,
} from '@/lib/account/staffTypes';
import { sessionRequest, type TransportFailure } from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the panel explains by name. */
const CODES = [
  'ACTOR_UNAUTHORIZED',
  'TARGET_ROLE_FORBIDDEN',
  'ADMIN_CANNOT_ELEVATE_ADMIN',
  'OWNER_IMMUTABLE',
  'VALIDATION_OR_2FA_FAILED',
  'USER_NOT_FOUND',
  'ROLE_NOT_FOUND',
  'STAFF_ALREADY_EXISTS',
  'STAFF_NOT_ELIGIBLE',
  'STAFF_INACTIVE',
  'STAFF_ALREADY_ONBOARDED',
  'OWNER_ONLY_FORBIDDEN',
  'SYSTEM_ROLE_PROTECTED',
  'ADMIN_SCOPE_FORBIDDEN',
  'PERMISSION_ESCALATION_FORBIDDEN',
  'ROLE_ALREADY_EXISTS',
  'ROLE_ID_RESERVED',
  'MATRIX_INVARIANT_VIOLATED',
  'ROLE_INVARIANT_VIOLATED',
  'LOCATION_REQUIRED',
  'LOCATION_NOT_FOUND',
  'INVALID_REQUEST',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request gave no usable answer. */
export type StaffFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** The refusal of an answer, by its machine code or its status. */
function refusal(status: number, body: unknown): StaffFailure {
  if (status === 429) return 'rate_limited';
  const detail = (body as { detail?: unknown } | undefined)?.detail;
  return CODES.find((code) => code === detail) ?? 'unknown';
}

/** One request with the session cookie; a write carries its Idempotency-Key, a new one unless given. */
function request<T>(
  path: string,
  schema: z.ZodType<T>,
  method: 'GET' | 'POST' | 'PATCH',
  body: object | undefined,
  fetchImpl: typeof fetch,
  idempotencyKey: string = crypto.randomUUID()
) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body) {
    headers['Idempotency-Key'] = idempotencyKey;
    headers['Content-Type'] = 'application/json';
  }
  return sessionRequest(
    fetchImpl,
    path,
    { method, headers, body },
    TIMEOUT_MS,
    schema,
    refusal
  );
}

/**
 * The staff the session may see: all of it for the owner, the sellers and support roles for an
 * administrator.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The accounts, or why there are none.
 */
export function listStaffUsers(fetchImpl: typeof fetch = fetch) {
  return request(
    '/v1/admin/users',
    adminUserListSchema,
    'GET',
    undefined,
    fetchImpl
  );
}

/**
 * The roles with their permissions, which the panel names and offers when it gives roles.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The roles and the catalog of permissions, or why there are none.
 */
export function listStaffRoles(fetchImpl: typeof fetch = fetch) {
  return request(
    '/v1/admin/roles',
    roleListSchema,
    'GET',
    undefined,
    fetchImpl
  );
}

/**
 * Brings a person into the staff: the API creates or promotes the account and mails it its own
 * invitation, a 24-hour link to choose a password. No password is sent or shown (FC 072 T2.4,
 * FC 100 T0.1).
 *
 * @param input - E-mail, name, roles and the stores where the person works (FC 131).
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The account, or why it was refused.
 */
export function inviteStaffUser(
  input: z.input<typeof staffCreateRequestSchema>,
  fetchImpl: typeof fetch = fetch
) {
  return request('/v1/admin/users', adminUserSchema, 'POST', input, fetchImpl);
}

/**
 * Switches an account of the staff on or off, or replaces its roles or its stores.
 *
 * @param id - The account.
 * @param change - What to change.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The account after the change, or why it was refused.
 */
export function updateStaffUser(
  id: string,
  change: z.input<typeof staffUpdateRequestSchema>,
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/users/${id}`,
    adminUserSchema,
    'PATCH',
    change,
    fetchImpl
  );
}

/**
 * Sends a new invitation to an account of the staff that has not finished joining; the API spends
 * the earlier links (FC 100 O1, T1.4). The write sends an empty object and a fresh
 * Idempotency-Key.
 *
 * @param id - The account.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The account, or why nothing was sent.
 */
export function resendStaffInvite(id: string, fetchImpl: typeof fetch = fetch) {
  return request(
    `/v1/admin/users/${id}/resend-invite`,
    adminUserSchema,
    'POST',
    {},
    fetchImpl
  );
}

/**
 * Creates a role of support with its matrix: the owner any, an administrator one below it with
 * permissions it holds (FC 072 T1.2, FC 089 T1.1).
 *
 * @param input - Identifier, name, description, permissions and whether administrators may give it.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The role, or why it was refused.
 */
export function createStaffRole(
  input: z.input<typeof roleCreateRequestSchema>,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return request(
    '/v1/admin/roles',
    roleSchema,
    'POST',
    input,
    fetchImpl,
    idempotencyKey
  );
}

/**
 * Edits a role and its matrix, never a role of the system: the owner any other, an administrator
 * only a role of support within its reach (FC 072 T1.2, FC 089 T1.2).
 *
 * @param id - The role.
 * @param change - What to change.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The role after the change, or why it was refused.
 */
export function updateStaffRole(
  id: string,
  change: z.input<typeof rolePatchRequestSchema>,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return request(
    `/v1/admin/roles/${id}`,
    roleSchema,
    'PATCH',
    change,
    fetchImpl,
    idempotencyKey
  );
}
