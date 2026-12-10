/**
 * Contract of the maintenance mode of the store (FC 099 F1, K-100). The owner or an administrator
 * turns it on from the operations console with a reason, a public message in both languages, a
 * window of 5 to 240 minutes and the code of the authenticator; it turns itself off at the end of
 * the window. A deploy can open a window of 15 minutes of its own. Zod only, so the browser can
 * share it (ADR 0008).
 *
 * @module
 */
import { z } from 'zod';

/** The shortest and the longest window the panel opens, in minutes (FC 099 T1.1 W). */
export const MAINTENANCE_MINUTES = { min: 5, max: 240 } as const;

const totpCode = z.string().regex(/^\d{6}$/);
const text = z.string().trim().min(1).max(300);

/** `POST /v1/admin/maintenance/enable`: why, what the buyers read, how long, and the code. */
export const maintenanceEnableSchema = z.strictObject({
  reason: text,
  publicMessageEs: text,
  publicMessageEn: text,
  durationMinutes: z
    .number()
    .int()
    .min(MAINTENANCE_MINUTES.min)
    .max(MAINTENANCE_MINUTES.max),
  totpCode,
});

/** `POST /v1/admin/maintenance/disable`: the code of the authenticator alone. */
export const maintenanceDisableSchema = z.strictObject({ totpCode });

/**
 * The window as the operations console reads it (`GET /v1/admin/maintenance`). `active` is the
 * effective state: on, and its end still ahead. Who changed it is a name, never contact data;
 * null for a deploy or an account that is gone. The moments are ISO 8601.
 */
export const maintenanceStateSchema = z.strictObject({
  active: z.boolean(),
  reason: z.string(),
  publicMessageEs: z.string(),
  publicMessageEn: z.string(),
  startedAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  source: z.enum(['panel', 'deploy']),
  updatedBy: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

/** The state the console reads. */
export type MaintenanceState = z.infer<typeof maintenanceStateSchema>;

/**
 * `GET /v1/status`: what any visitor may know, without a session. No reason, no name and no
 * payments mode (FC 099 T2.4).
 */
export const publicStatusSchema = z.strictObject({
  maintenance: z.strictObject({
    active: z.boolean(),
    endsAt: z.string().nullable(),
    message: z.strictObject({ es: z.string(), en: z.string() }),
  }),
});

/** The public status the site reads. */
export type PublicStatus = z.infer<typeof publicStatusSchema>;

/** The answer of the deploy's window (FC 099 T1.3): applied, or a window of the panel kept. */
export const deployMaintenanceSchema = z.strictObject({
  code: z.enum(['DEPLOY_MAINT_APPLIED', 'MANUAL_MAINTENANCE_PRESERVED']),
  endsAt: z.string().nullable(),
});
