/**
 * The pure rules of the maintenance window (FC 099 F1, K-100): the three truth tables, the closed
 * list of the writes it lets through or stops, and the window judged against the clock. No I/O;
 * services/maintenance.ts and routes/maintenance.ts apply them.
 *
 * @module
 */

/** The verdicts of T1.1. */
export type ToggleCode =
  | 'MAINT_TOGGLE_ALLOWED'
  | 'MAINT_WINDOW_INVALID'
  | 'MAINT_TOTP_FAILED'
  | 'PERMISSION_DENIED';

/**
 * T1.1 · MaintenanceToggleGate: the panel turns the window on or off only with the permission,
 * a fresh code of the authenticator and a valid window, judged in that order.
 *
 * @param input - R (users:manage with the second factor), T (the code) and W (the window).
 * @returns The row of the table.
 */
export function decideMaintenanceToggle(input: {
  permission: boolean;
  totp: boolean;
  window: boolean;
}): ToggleCode {
  if (!input.permission) return 'PERMISSION_DENIED';
  if (!input.totp) return 'MAINT_TOTP_FAILED';
  return input.window ? 'MAINT_TOGGLE_ALLOWED' : 'MAINT_WINDOW_INVALID';
}

/**
 * T1.2 · MaintenanceRequestGate: a request goes on unless the window counts, it writes, and its
 * route is outside the closed list.
 *
 * @param input - M (the window counts), W (it writes) and E (its route is exempt).
 * @returns The row of the table.
 */
export function decideMaintenanceRequest(input: {
  active: boolean;
  mutating: boolean;
  exempt: boolean;
}): 'REQUEST_ALLOWED' | 'STORE_MAINTENANCE' {
  return input.active && input.mutating && !input.exempt
    ? 'STORE_MAINTENANCE'
    : 'REQUEST_ALLOWED';
}

/**
 * T1.3 · DeployMaintenanceGate: the deploy's token first, and then a window of the panel is never
 * overwritten nor closed by a deploy.
 *
 * @param input - K (the token is configured and matches) and O (no window of the panel is in the way).
 * @returns The row of the table.
 */
export function decideDeployMaintenance(input: {
  token: boolean;
  notManual: boolean;
}):
  | 'DEPLOY_MAINT_APPLIED'
  | 'MANUAL_MAINTENANCE_PRESERVED'
  | 'DEPLOY_TOKEN_INVALID' {
  if (!input.token) return 'DEPLOY_TOKEN_INVALID';
  return input.notManual
    ? 'DEPLOY_MAINT_APPLIED'
    : 'MANUAL_MAINTENANCE_PRESERVED';
}

/**
 * The writes outside the panel that keep working during a window (T1.2 E): the webhooks, which
 * are the only close of a payment already started; the sign-in, its second factor, its recovery and
 * the sign-out; the deploy's own window; and the writes that sell nothing.
 */
export const EXEMPT_MUTATIONS: ReadonlySet<string> = new Set([
  'POST /v1/webhooks/stripe',
  'POST /v1/webhooks/mercadopago',
  'POST /v1/auth/login',
  'POST /v1/auth/verify',
  'POST /v1/auth/totp/enroll',
  'POST /v1/auth/totp/confirm',
  'POST /v1/auth/forgot-password',
  'POST /v1/auth/reset-password',
  'POST /v1/auth/reset-password/check',
  'POST /v1/account/logout',
  'POST /v1/internal/maintenance/deploy-start',
  'POST /v1/internal/maintenance/deploy-end',
  'POST /v1/cart/quote',
  'POST /v1/campaigns/unsubscribe',
  'POST /v1/stock-alerts/unsubscribe',
  'POST /v1/account/payment-methods/settle',
  'POST /v1/account/orders/:order_number/cancel',
]);

/** The writes of the panel that stop during a window: they move stock (Ω, FC 099 Enmienda 1). */
export const BLOCKED_ADMIN_MUTATIONS: ReadonlySet<string> = new Set([
  'POST /v1/admin/pos/checkout',
  'POST /v1/admin/returns/pos',
]);

/** The row as the API holds it. */
export interface MaintenanceRecord {
  active: boolean;
  reason: string;
  publicMessageEs: string;
  publicMessageEn: string;
  startedAt: Date | null;
  endsAt: Date | null;
  source: 'panel' | 'deploy';
  updatedBy: string | null;
  updatedAt: Date | null;
}

/**
 * Whether the window counts now: on, with its end still ahead (T0.2).
 *
 * @param record - The window.
 * @param now - Current time.
 * @returns M of T1.2.
 */
export function isEffectivelyActive(
  record: MaintenanceRecord,
  now: Date
): boolean {
  return (
    record.active &&
    record.endsAt !== null &&
    record.endsAt.getTime() > now.getTime()
  );
}
