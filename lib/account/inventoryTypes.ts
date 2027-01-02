/**
 * Contract of the inventory (FC 084, T1.1 to T1.3), shared by the browser and the API (ADR 0008:
 * one set of Zod schemas for both ends): what `/v1/admin/inventory/*` accepts and answers. It
 * depends on Zod only, so the site bundle can import it.
 *
 * Stock is whole units of one product in one store (FC 127). The ledger is append-only: a mistake is corrected by a new
 * adjustment, never by editing a movement.
 *
 * @module
 */
import { z } from 'zod';
import { MAX_BATCH_RECEIVE_ROWS } from '../catalog/familyRules';
import { cursorFields, cursorPage, searchFields } from './cursorPage';
import {
  locationField,
  locationQueryField,
  locationRowField,
} from './locationTypes';

/** The movements a person may record by hand. */
export const MANUAL_MOVEMENT_TYPES = [
  'STOCK_IN',
  'SHRINKAGE',
  'MANUAL_ADJUSTMENT',
] as const;

/** One of the movements a person may record. */
export type ManualMovementType = (typeof MANUAL_MOVEMENT_TYPES)[number];

/** Every kind of movement, the manual ones and those the store writes on its own. */
export const MOVEMENT_TYPES = [
  'INITIAL_STOCK',
  ...MANUAL_MOVEMENT_TYPES,
  'ONLINE_SALE',
  'POS_SALE',
  'ORDER_REFUND_RESTOCK',
  'RETURN_RESTOCK',
  'TRANSFER_OUT',
  'TRANSFER_IN',
] as const;

/** One kind of movement. */
export type MovementType = (typeof MOVEMENT_TYPES)[number];

/** The most units of one product a store may hold (T1.2 U). */
export const MAX_STOCK = 1_000_000;

/** Below this many available units a product is low on stock. */
export const LOW_STOCK_BELOW = 5;

/** The shortest and longest reason of a manual movement. */
const REASON_MIN = 5;
/** The longest reason, the width of its column. */
export const REASON_MAX = 255;

/**
 * Whether a reason says what happened without naming anyone (T1.1 M): 5 to 255 characters once
 * trimmed, no address and no run of 7 digits, which could be a phone or a card.
 *
 * @param reason - What the person typed.
 * @returns True when it may be stored in the ledger.
 */
export function acceptableMovementReason(reason: string): boolean {
  const text = reason.trim();
  return (
    text.length >= REASON_MIN &&
    text.length <= REASON_MAX &&
    !text.includes('@') &&
    !/\d{7,}/.test(text)
  );
}

/**
 * Whether a quantity has the sign its movement needs (T1.1 V): a stock-in adds, shrinkage takes
 * away and an adjustment does either.
 *
 * @param type - The movement.
 * @param delta - The signed units.
 * @returns True when they agree.
 */
export function signFits(type: ManualMovementType, delta: number): boolean {
  if (type === 'STOCK_IN') return delta > 0;
  if (type === 'SHRINKAGE') return delta < 0;
  return delta !== 0;
}

/**
 * Body of `POST /v1/admin/inventory/movements`. The reason is judged apart (T1.1 M), so that it
 * has its own refusal.
 */
export const movementRequestSchema = z
  .strictObject({
    productId: z.number().int().positive(),
    movementType: z.enum(MANUAL_MOVEMENT_TYPES),
    quantityDelta: z.number().int().min(-MAX_STOCK).max(MAX_STOCK),
    reason: z.string(),
    ...locationField,
  })
  .refine((body) => signFits(body.movementType, body.quantityDelta));

/** A manual movement as it is sent. */
export type MovementRequest = z.infer<typeof movementRequestSchema>;

/** What a recorded manual movement left. */
export const movementRecordedSchema = z.object({
  id: z.number().int().positive(),
  productId: z.number().int().positive(),
  movementType: z.enum(MANUAL_MOVEMENT_TYPES),
  quantityDelta: z.number().int(),
  stockBefore: z.number().int().nonnegative(),
  stockAfter: z.number().int().nonnegative(),
});

/** The answer of a recorded manual movement. */
export type MovementRecorded = z.infer<typeof movementRecordedSchema>;

/**
 * Body of `POST /v1/admin/inventory/adjustments/batch` (FC 148 T1.5 N): the units of each product that
 * enter one store, all for the same reason. The reason is judged apart, as that of one movement.
 */
export const batchReceiveSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        productId: z.number().int().positive(),
        quantityDelta: z.number().int().min(1).max(MAX_STOCK),
      })
    )
    .min(1)
    .max(MAX_BATCH_RECEIVE_ROWS)
    .refine(
      (items) =>
        new Set(items.map((item) => item.productId)).size === items.length,
      'A product appears twice'
    ),
  reason: z.string(),
  ...locationField,
});

/** The merchandise of a grid as it is sent. */
export type BatchReceive = z.infer<typeof batchReceiveSchema>;

/** What the merchandise of a grid left of each product, in the order it was sent. */
export const batchReceivedSchema = z.object({
  items: z.array(
    z.object({
      productId: z.number().int().positive(),
      quantityDelta: z.number().int().positive(),
      stockBefore: z.number().int().nonnegative(),
      stockAfter: z.number().int().nonnegative(),
    })
  ),
});

/** The answer of a received grid. */
export type BatchReceived = z.infer<typeof batchReceivedSchema>;

/**
 * What tells a product apart inside its family (FC 148 F4): the family, its value of each axis in the
 * order of the axes, and its bar code. A loose product has neither family nor values. All optional:
 * the site and the API are published at once, and an older API does not send them.
 */
export const variantFields = {
  family: z
    .object({
      id: z.number().int().positive(),
      nameEs: z.string(),
      nameEn: z.string(),
    })
    .optional(),
  values: z
    .array(
      z.object({
        axisId: z.number().int().positive(),
        axisEs: z.string(),
        axisEn: z.string(),
        valueId: z.number().int().positive(),
        valueEs: z.string(),
        valueEn: z.string(),
        /** Its place among the values of the axis: S before M before L. */
        position: z.number().int(),
      })
    )
    .optional(),
  barcode: z.string().nullish(),
};

/** What tells a product apart inside its family. */
export type VariantFields = z.infer<z.ZodObject<typeof variantFields>>;

/** One product with its physical, reserved and available units. */
const stockRowSchema = z.object({
  productId: z.number().int().positive(),
  sku: z.string(),
  nameEs: z.string(),
  nameEn: z.string(),
  stock: z.number().int().nonnegative(),
  reservedStock: z.number().int().nonnegative(),
  isActive: z.boolean(),
  ...locationRowField,
  ...variantFields,
  /**
   * The whole family of the product in the stores of the list, whatever the page or its filters hold
   * of it: its active variants, its units and how many of those variants run low in a store.
   */
  familyStock: z
    .object({
      variants: z.number().int().nonnegative(),
      stock: z.number().int().nonnegative(),
      reservedStock: z.number().int().nonnegative(),
      low: z.number().int().nonnegative(),
    })
    .optional(),
});

/** One line of the stock list. */
export type StockRow = z.infer<typeof stockRowSchema>;

/** One movement of the ledger as the console shows it. */
const movementRowSchema = z.object({
  id: z.number().int().positive(),
  createdAt: z.string(),
  productId: z.number().int().positive(),
  sku: z.string(),
  nameEs: z.string(),
  nameEn: z.string(),
  movementType: z.enum(MOVEMENT_TYPES),
  quantityDelta: z.number().int(),
  stockBefore: z.number().int().nonnegative(),
  stockAfter: z.number().int().nonnegative(),
  reason: z.string().nullable(),
  orderNumber: z.string().nullable(),
  returnId: z.number().int().positive().nullable(),
  /**
   * The transfer between stores that moved the units (FC 139). The API always sends it; it may be
   * absent because the site and the API are published at once, and an API still on the version
   * before does not know it.
   */
  transferId: z.number().int().positive().nullish(),
  ...locationRowField,
});

/** One line of the ledger. */
export type MovementRow = z.infer<typeof movementRowSchema>;

/** One page of the stock list. */
export const stockPageSchema = cursorPage(stockRowSchema);

/** One page of the ledger. */
export const movementPageSchema = cursorPage(movementRowSchema);

/** Paging of both lists, as the contract documents it. */
const paging = cursorFields(100);

/** Query of `GET /v1/admin/inventory/summary`. */
export const stockQuerySchema = z.strictObject({
  ...paging,
  ...searchFields,
  lowStockOnly: z.enum(['true', 'false']).optional(),
  ...locationQueryField,
});

/** Query of `GET /v1/admin/inventory/movements`. */
export const movementQuerySchema = z.strictObject({
  ...paging,
  productId: z.coerce.number().int().positive().optional(),
  sku: z.string().max(64).optional(),
  movementType: z.enum(MOVEMENT_TYPES).optional(),
  ...searchFields,
  ...locationQueryField,
});
