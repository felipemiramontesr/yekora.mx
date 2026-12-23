/**
 * The RBAC permission catalog (FC 028, 143_AN B1): the permissions migration 004 seeds, plus
 * `shipping:manage` of migration 014 (FC 061) and `orders:manage` of migration 016 (FC 068), the three `returns:*` of migration 017 (FC 071) and
 * `roles:manage` and `sellers:manage` of migration 018 (FC 072) and the three `pos:*` of migration
 * 020 (FC 076) and the three `invoices:*` of migration 021 (FC 077) and the two `inventory:*` of
 * migration 023 (FC 084) and the two `pricing:*` of migration 025 (FC 085) and the two `crm:*` of migration 027 (FC 087) and the two `campaigns:*` of migration 028 (FC 088) and `reviews:moderate` of migration 030 (FC 094) and `orders:retention` of migration 031 (FC 095, the owner's alone) and `mail:templates` of migration 033 (FC 102) and `returns:override_cancelled_card` of migration 038 (FC 126) and `locations:manage` of migration 039 (FC 127), as the API names them. Routes declare one of these in apps/api/src/contract.ts, and a test reads
 * migration 004 to prove this list and the database never drift apart.
 *
 * @module
 */

/** Every permission a route may require, besides `public`. */
export const PERMISSIONS = [
  'account:self',
  'orders:read',
  'catalog:write',
  'users:manage',
  'audit:read',
  'shipping:manage',
  'orders:manage',
  'returns:view',
  'returns:prepare',
  'returns:confirm',
  'returns:override_cancelled_card',
  'roles:manage',
  'sellers:manage',
  'pos:sell',
  'pos:shift',
  'pos:supervisor',
  'invoices:read',
  'invoices:upload',
  'invoices:request',
  'inventory:read',
  'inventory:write',
  'pricing:read',
  'pricing:write',
  'crm:read',
  'crm:write',
  'campaigns:read',
  'campaigns:write',
  'reviews:moderate',
  'orders:retention',
  'mail:templates',
  'locations:manage',
] as const;

/** One permission of the catalog. */
export type Permission = (typeof PERMISSIONS)[number];

/** Roles whose users must hold TOTP (143_AN B2): every role but `customer`. */
export function isPrivileged(roles: readonly string[]): boolean {
  return roles.some((role) => role !== 'customer');
}
