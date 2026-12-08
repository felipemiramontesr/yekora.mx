/**
 * The legal retention of orders (FC 095, K-96): the shapes of `GET /v1/admin/retention/preview`,
 * `PATCH /v1/admin/retention/orders/:order_number/legal-hold` and `POST /v1/admin/retention/purge`,
 * shared by the API and the browser (ADR 0008). Only the owner holds `orders:retention`.
 *
 * An order is kept at least 10 years; then the owner previews what is due, may hold an order back
 * for a legal reason, and erases a batch for real after confirming that a backup was taken.
 *
 * @module
 */
import { z } from 'zod';

/** The most orders a preview or a purge takes at once. */
const RETENTION_BATCH_MAX = 100;

/** The public number of an order. */
export const orderNumberSchema = z.string().regex(/^YEK-\d{4}-[0-9A-Z]{8}$/);

/** Path of the legal hold of one order. */
export const legalHoldParams = z.object({ order_number: orderNumberSchema });

/** Query of the preview: how many orders at most. */
export const retentionPreviewQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(RETENTION_BATCH_MAX).optional(),
});

/** What the owner sees before erasing: a batch, never the data of the orders. */
export const retentionPreviewSchema = z.object({
  /** Orders created before this instant have finished their term. */
  cutoff: z.string(),
  count: z.number().int().nonnegative(),
  oldest: z.string().nullable(),
  newest: z.string().nullable(),
  orderNumbers: z.array(orderNumberSchema),
});

/** Body of the legal hold: put it (with a reason of a few words) or lift it. */
export const legalHoldRequestSchema = z.strictObject({
  hold: z.boolean(),
  reason: z.string().max(240).optional(),
});

/** Answer of the legal hold. */
export const legalHoldSavedSchema = z.object({
  orderNumber: orderNumberSchema,
  legalHold: z.boolean(),
});

/** Body of the purge: the owner says a backup was taken, and may ask for a smaller batch. */
export const retentionPurgeRequestSchema = z.strictObject({
  confirmBackupTaken: z.boolean(),
  maxBatch: z.number().int().min(1).max(RETENTION_BATCH_MAX).optional(),
});

/** Answer of the purge: how many orders were erased. */
export const retentionPurgedSchema = z.object({
  purged: z.number().int().nonnegative(),
});

/** What the API asks to read a blocked order: explicitly, and with a legal reason. */
export const blockedAccessFields = {
  includeBlocked: z.literal('1').optional(),
  accessReason: z.string().max(240).optional(),
};
