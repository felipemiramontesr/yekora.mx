import type { Messages } from '@/app/i18n';
import {
  GOVERNANCE_PERMISSIONS,
  type RoleView,
  withinAuthority,
} from '@/lib/account/staffTypes';
import type { StaffFailure } from '@/lib/api/staffClient';

/** `account.users` texts. */
export type UsersTexts = Messages['account']['users'];

/** What a tab says after an action: a confirmation or the refusal. */
export type Note = { kind: 'ok' | 'error'; text: string } | null;

/** A text field, like the checkout's. */
export const FIELD =
  'min-h-11 rounded-md border border-petroleo/30 bg-white px-3';

/**
 * The message of a refusal: the panel names each code; anything else is generic.
 *
 * @param texts - `account.users` texts.
 * @param reason - Why the request failed.
 * @returns The text to show.
 */
export function failureText(texts: UsersTexts, reason: StaffFailure): string {
  return reason in texts.errors
    ? texts.errors[reason as keyof UsersTexts['errors']]
    : texts.errors.unknown;
}

/**
 * Where the session stands in the hierarchy Dueño › Administrador › the rest (FC 089): the owner
 * edits every role, an administrator with `users:manage` and `sellers:manage` the roles of support
 * below it, with permissions it holds itself. The console only draws the line; the API decides.
 */
export interface Reach {
  /** The session is the owner's. */
  owner: boolean;
  /** The session may create and edit roles of support: the owner, or such an administrator. */
  support: boolean;
  /** The permissions of the session. */
  held: readonly string[];
}

/**
 * The reach of a session from its roles and permissions.
 *
 * @param roles - The roles of the session.
 * @param permissions - The permissions of the session.
 * @returns Where it stands.
 */
export function reachOf(
  roles: readonly string[],
  permissions: readonly string[]
): Reach {
  const owner = roles.includes('owner');
  const admin =
    roles.includes('admin') &&
    permissions.includes('users:manage') &&
    permissions.includes('sellers:manage');
  return { owner, support: owner || admin, held: permissions };
}

/**
 * Whether the session may give a permission to a role of support: the owner any, an
 * administrator one it holds that is not of government (FC 089 T1.1 E).
 *
 * @param reach - Where the session stands.
 * @param permission - The permission.
 * @returns True when it may.
 */
export function givable(reach: Reach, permission: string): boolean {
  return (
    reach.owner ||
    (reach.held.includes(permission) && !GOVERNANCE_PERMISSIONS.has(permission))
  );
}

/**
 * Whether the session may edit a role (FC 089 T1.2): never one of the system; for an
 * administrator only a role of support it may give, other than `admin`, whose permissions are all
 * within its own.
 *
 * @param reach - Where the session stands.
 * @param role - The role.
 * @returns True when the role is within reach.
 */
export function roleInReach(reach: Reach, role: RoleView): boolean {
  if (role.isSystem || !reach.support) return false;
  return (
    reach.owner ||
    (role.id !== 'admin' &&
      role.assignableByAdmin &&
      withinAuthority(reach.held, role.permissions))
  );
}
