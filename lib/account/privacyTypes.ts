/**
 * Privacy of the account (FC 080, K-64d, LFPDPPP): the preferences of marketing mail, the
 * download of one's own data and the cancellation of the account. One set of Zod schemas for the
 * browser and the API (ADR 0008).
 *
 * @module
 */
import { z } from 'zod';
import { ownReviewSchema } from './reviewTypes';

/** The words a person types to cancel the account. */
export const CANCELLATION_PHRASE = 'ELIMINAR MI CUENTA';

/** Answer of `GET /v1/account/privacy/preferences`: no consent unless the person gave it. */
export const privacyPreferencesSchema = z.object({
  marketingOptIn: z.boolean(),
  consentedAt: z.string().nullable(),
});

/** The preferences of marketing mail of an account. */
export type PrivacyPreferences = z.infer<typeof privacyPreferencesSchema>;

/** Body of `PATCH /v1/account/privacy/preferences`. */
export const preferencesUpdateSchema = z.strictObject({
  marketingOptIn: z.boolean(),
});

/** Answer of a stored preference. */
export const preferencesSavedSchema = privacyPreferencesSchema.extend({
  success: z.literal(true),
});

const row = z.record(z.string(), z.unknown());

/** Answer of `GET /v1/account/privacy/export`: everything the store keeps of its holder. */
export const privacyExportSchema = z.object({
  generatedAt: z.string(),
  profile: row,
  addresses: z.array(row),
  preferences: privacyPreferencesSchema,
  fiscal: row.nullable(),
  orders: z.array(row),
  returns: z.array(row),
  invoices: z.array(row),
  /** What the staff wrote about the person, without who wrote it (FC 087 T2.3). */
  crmNotes: z.array(z.object({ body: z.string(), createdAt: z.string() })),
  /** The products the person saved and the ones they wait for (FC 093), by slug. */
  wishlist: z.array(z.object({ slug: z.string(), addedAt: z.string() })),
  stockAlerts: z.array(z.object({ slug: z.string(), addedAt: z.string() })),
  /** The reviews the person wrote, in any state (FC 094). */
  reviews: z.array(ownReviewSchema),
  security: z.object({
    twoFactorEnabled: z.boolean(),
    openSessions: z.number().int(),
    rememberedDevices: z.number().int(),
  }),
});

/** The download of one's own data. */
export type PrivacyExport = z.infer<typeof privacyExportSchema>;

/** Body of `POST /v1/account/privacy/cancel-account`. */
export const cancelAccountRequestSchema = z.strictObject({
  currentPassword: z.string().min(1).max(200),
  totpCode: z
    .string()
    .regex(/^(?:\d{6}|\d{8})$/)
    .optional(),
  confirmationPhrase: z.string().max(40),
});

/** Answer of a cancelled account. */
export const accountCancelledSchema = z.object({
  success: z.literal(true),
  message: z.literal('ACCOUNT_CANCELLED_SUCCESSFULLY'),
});

/** What is still open and keeps an account from being cancelled. */
export const pendingOperationsSchema = z.object({
  hasActiveOrders: z.boolean(),
  hasOpenReturns: z.boolean(),
  hasPendingInvoices: z.boolean(),
});

/** What is still open of an account. */
export type PendingOperations = z.infer<typeof pendingOperationsSchema>;
