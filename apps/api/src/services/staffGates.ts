/**
 * The gates of the panel «Usuarios, roles y permisos» (FC 072 K-78, FC 089 K-58): whether the
 * actor may change an account of the staff (072 T1.1) and whether it may create or edit a role and
 * its matrix (089 T1.1, T1.2). The hierarchy is Dueño › Administrador › the rest: an administrator
 * only acts downwards, with permissions it holds itself. Each gate answers with the first thing
 * that fails, in the order of its table.
 *
 * @module
 */

/** The rows of T1.1 as the machine names them. */
export type StaffMutationCode =
  | 'MUTATION_PERMITTED_200'
  | 'ACTOR_UNAUTHORIZED_403'
  | 'TARGET_ROLE_FORBIDDEN_403'
  | 'VALIDATION_OR_2FA_FAILED_400';

/**
 * T1.1 · StaffUserMutationGate(P, T, V): whether the actor may change an account of the staff.
 *
 * @param inputs - P: the actor holds `owner` or `admin`; T: every role asked is within the
 *   authority of the actor; V: the request is valid and the session has its second factor.
 * @returns The row of the table that applies.
 */
export function decideStaffMutation(inputs: {
  privileged: boolean;
  rolePermitted: boolean;
  valid: boolean;
}): StaffMutationCode {
  if (!inputs.privileged) return 'ACTOR_UNAUTHORIZED_403';
  if (!inputs.rolePermitted) return 'TARGET_ROLE_FORBIDDEN_403';
  return inputs.valid
    ? 'MUTATION_PERMITTED_200'
    : 'VALIDATION_OR_2FA_FAILED_400';
}

/** The rows of FC 089 T1.1 and T1.2 as the machine names them. */
export type RoleMutationCode =
  | 'ROLE_MUTATION_PERMITTED_200'
  | 'OWNER_ONLY_FORBIDDEN_403'
  | 'SYSTEM_ROLE_PROTECTED_403'
  | 'ADMIN_SCOPE_FORBIDDEN_403'
  | 'PERMISSION_ESCALATION_FORBIDDEN_403';

/**
 * FC 089 T1.1 · SupportRoleCreateGate(A, F, E) and T1.2 · SupportRolePatchGate(A, S, D, E):
 * whether the actor may create or edit a role. A creation has no target, so S holds for it.
 *
 * @param inputs - A: the actor is the owner with `roles:manage`, or an administrator with
 *   `users:manage` and `sellers:manage`, and the session has its second factor; S: the target is
 *   not a role of the system; D (F on a creation): an administrator stays within the roles it may
 *   give; E: an administrator only names permissions it holds, none of them of government.
 * @returns The row of the table that applies.
 */
export function decideRoleMutation(inputs: {
  authorized: boolean;
  notSystem: boolean;
  inScope: boolean;
  withinActor: boolean;
}): RoleMutationCode {
  if (!inputs.authorized) return 'OWNER_ONLY_FORBIDDEN_403';
  if (!inputs.notSystem) return 'SYSTEM_ROLE_PROTECTED_403';
  if (!inputs.inScope) return 'ADMIN_SCOPE_FORBIDDEN_403';
  return inputs.withinActor
    ? 'ROLE_MUTATION_PERMITTED_200'
    : 'PERMISSION_ESCALATION_FORBIDDEN_403';
}

/**
 * The permissions of government (FC 089): who edits the roles, who manages the administrators and
 * who manages the sellers. No administrator gives any of them to a role of support.
 */
const GOVERNANCE_PERMISSIONS: ReadonlySet<string> = new Set([
  'roles:manage',
  'users:manage',
  'sellers:manage',
]);

/**
 * Whether an administrator may hand out every permission named (FC 089 T1.1 E, T1.2 E, T1.3 P):
 * each one is its own and none is of government.
 *
 * @param held - The permissions of the administrator.
 * @param named - The permissions it would give.
 * @returns True when all of them are within its authority.
 */
export function withinAuthority(
  held: readonly string[],
  named: readonly string[]
): boolean {
  return named.every(
    (permission) =>
      held.includes(permission) && !GOVERNANCE_PERMISSIONS.has(permission)
  );
}
