/**
 * Contract of the transfers between stores (FC 131, K-136), shared by the browser and the API
 * (ADR 0008): what `/v1/admin/inventory/transfers` accepts and answers. It depends on Zod only, so
 * the site bundle can import it.
 *
 * A transfer is asked for, sent by someone who works at the origin and received by someone else at
 * the destination. The units leave one store when it is sent and enter the other when it is
 * received; what is lost on the way stays written in the transfer and is never taken off again.
 *
 * @module
 */
import { z } from 'zod';
import { cursorFields, cursorPage } from './cursorPage';
import { MAX_STOCK } from './inventoryTypes';
import { locationQueryField } from './locationTypes';

/** The stages of a transfer; the last three are final. */
export const TRANSFER_STATUSES = [
  'REQUESTED',
  'IN_TRANSIT',
  'RECEIVED',
  'DISCREPANCY',
  'CANCELLED',
] as const;

/** One stage of a transfer. */
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

/** The most products of one transfer. */
const MAX_LINES = 100;

const id = z.number().int().positive();

/** Whether every line names another product. */
const namesEachOnce = (lines: readonly { productId: number }[]) =>
  new Set(lines.map((line) => line.productId)).size === lines.length;

/**
 * Body of `POST /v1/admin/inventory/transfers`. The reason is judged apart, with the rule of the
 * ledger, so that it has its own refusal.
 */
export const transferCreateSchema = z
  .strictObject({
    fromLocationId: id,
    toLocationId: id,
    reason: z.string(),
    items: z
      .array(
        z.strictObject({
          productId: id,
          quantity: z.number().int().min(1).max(MAX_STOCK),
        })
      )
      .min(1)
      .max(MAX_LINES)
      .refine(namesEachOnce),
  })
  .refine((body) => body.fromLocationId !== body.toLocationId);

/** What a person asks to move, as a type. */
export type TransferCreate = z.infer<typeof transferCreateSchema>;

/**
 * Body of `POST /v1/admin/inventory/transfers/:id/receive`: the units that arrived of every product,
 * and why some are missing when they are.
 */
export const transferReceiveSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        productId: id,
        quantityReceived: z.number().int().min(0).max(MAX_STOCK),
      })
    )
    .min(1)
    .max(MAX_LINES)
    .refine(namesEachOnce),
  discrepancyNote: z.string().optional(),
});

/** What a person counted on receiving, as a type. */
export type TransferReceive = z.infer<typeof transferReceiveSchema>;

/** One transfer, as the panel shows it. */
export const transferSchema = z.strictObject({
  id,
  fromLocationId: id,
  /** The name of each store travels with it: a person sees the transfers of a store they do not work in. */
  fromLocationName: z.string(),
  toLocationId: id,
  toLocationName: z.string(),
  status: z.enum(TRANSFER_STATUSES),
  reason: z.string(),
  discrepancyNote: z.string().nullable(),
  createdAt: z.string(),
  dispatchedAt: z.string().nullable(),
  receivedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  /** Whether the reader sent it, and so cannot be the one who receives it (four eyes). */
  dispatchedByYou: z.boolean(),
  items: z.array(
    z.strictObject({
      productId: id,
      sku: z.string(),
      nameEs: z.string(),
      nameEn: z.string(),
      quantityRequested: z.number().int().positive(),
      quantityReceived: z.number().int().nonnegative().nullable(),
    })
  ),
});

/** One transfer, as a type. */
export type TransferView = z.infer<typeof transferSchema>;

/** One page of the transfers, newest first. */
export const transferPageSchema = cursorPage(transferSchema);

/** Query of `GET /v1/admin/inventory/transfers`: a store is matched at either end. */
export const transferQuerySchema = z.strictObject({
  ...cursorFields(100),
  status: z.enum(TRANSFER_STATUSES).optional(),
  ...locationQueryField,
});
