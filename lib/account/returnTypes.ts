/**
 * Contract of the returns (FC 071, K-80): what the buyer sends to ask for a return, what the
 * panel's board lists, and what an operator sends to prepare and confirm the refund. Zod only, so
 * the browser can share it (ADR 0008). No personal data travels here: a request names the order,
 * the SKUs and the units, and the board shows the order number, never the buyer.
 *
 * @module
 */
import { z } from 'zod';
import { cursorFields, cursorPage, searchFields } from './cursorPage';
import {
  locationField,
  locationQueryField,
  locationRowField,
  orderLocationField,
} from './locationTypes';
import { blockedAccessFields } from './retentionTypes';

/**
 * What the payment processor said when a refund call failed (FC 109 T0.1): only the HTTP status
 * and the processor's sanitized type, code and parameter, and the step of the refund that failed.
 * Never its message, a key or card data.
 */
export const processorErrorSchema = z.strictObject({
  /** HTTP status of the processor's answer; null when it did not answer. */
  httpStatus: z.number().int().nullable(),
  /** The processor's error type, such as `invalid_request_error`. */
  type: z.string().nullable(),
  /** The processor's error code, such as `resource_missing`. */
  code: z.string().nullable(),
  /** The parameter the processor objected to. */
  param: z.string().nullable(),
  /** Which call of the refund failed: reading what was refunded, or creating the refund. */
  step: z.enum(['fetch_refunded_total', 'create_refund']),
});

/** What the processor said about a failed refund call. */
export type ProcessorErrorBody = z.infer<typeof processorErrorSchema>;

/** Why the buyer returns what they bought. */
const RETURN_REASONS = ['DEFECT', 'NOT_AS_DESCRIBED', 'CHANGED_MIND'] as const;

/**
 * Every reason a request of the board may carry: the buyer's three, and `LATE_PAYMENT` (FC 086),
 * the refund an operator prepares for a payment that arrived after its order closed. The buyer
 * never chooses it.
 */
const BOARD_REASONS = [...RETURN_REASONS, 'LATE_PAYMENT'] as const;

/** The stages of a request: asked, prepared by an operator, being refunded, refunded. */
const RETURN_STATUSES = [
  'REQUESTED',
  'PREPARED',
  'REFUNDING',
  'REFUNDED',
] as const;

/** Where the order of a request was sold (FC 105 F3b): the online store or the counter. */
export const RETURN_CHANNELS = ['online', 'pos'] as const;

/** One channel of `RETURN_CHANNELS`. */
export type ReturnChannel = (typeof RETURN_CHANNELS)[number];

/** One line of a request: a SKU of the order and how many units come back. */
const returnLineSchema = z.strictObject({
  sku: z.string().min(1).max(64),
  quantity: z.number().int().min(1).max(99),
});

/** What the buyer sends to ask for a return (`POST /v1/account/orders/:order_number/returns`). */
export const returnRequestSchema = z.strictObject({
  items: z.array(returnLineSchema).min(1).max(50),
  reason: z.enum(RETURN_REASONS),
  comment: z.string().trim().max(500).optional(),
});

/** What the buyer sends to ask for a return, as a type. */
export type ReturnRequest = z.infer<typeof returnRequestSchema>;

/** One request of the board and the answer of every returns route. */
export const returnSchema = z.strictObject({
  id: z.number().int().positive(),
  orderNumber: z.string(),
  status: z.enum(RETURN_STATUSES),
  reason: z.enum(BOARD_REASONS),
  comment: z.string().nullable(),
  items: z.array(returnLineSchema),
  refundMxnCents: z.number().int().positive().nullable(),
  restock: z.boolean().nullable(),
  /**
   * FC 142 T1.2: true when a line was a final sale, so nothing of the request goes back to the
   * shelf by itself. Sent only when true, so a board opened before the change still reads the rest.
   */
  restockForbidden: z.boolean().optional(),
  createdAt: z.string(),
  preparedAt: z.string().nullable(),
  confirmedAt: z.string().nullable(),
  /** True for the return of a counter sale, paid back in cash or on the terminal (FC 076). */
  counter: z.boolean(),
  /**
   * FC 085 T2.8: what the units cost the buyer once the order's coupon is prorated, the amount
   * the board suggests; null for an order without a coupon.
   */
  suggestedNetMxnCents: z.number().int().nonnegative().nullable().optional(),
  /**
   * FC 109 T1.2: who took the order's money, so the confirmation asks for a reference made by hand
   * only where one exists (Mercado Pago, or the terminal of the counter).
   */
  processor: z.enum(['STRIPE', 'MERCADO_PAGO', 'LOCAL']).optional(),
  /** FC 126 D9: the only way this order may be paid back, derived from how it was paid. */
  expectedRefundMethod: z
    .enum(['CASH', 'TERMINAL', 'STRIPE', 'MERCADO_PAGO'])
    .optional(),
  /** FC 126 D10: true for a sale charged on the terminal, which only goes back whole. */
  fullOrderOnly: z.boolean().optional(),
  /** What the order paid in all, the fixed amount of a return that is only whole. */
  orderTotalMxnCents: z.number().int().nonnegative().optional(),
  /** FC 126 T1.3: true only while cash for a cancelled card is switched on and applies here. */
  cancelledCardExceptionAllowed: z.boolean().optional(),
  /** The store that received the merchandise, and the one that sold the order (FC 131). */
  ...locationRowField,
  ...orderLocationField,
});

/** One request of the board, as a type. */
export type ReturnView = z.infer<typeof returnSchema>;

/** The board: every request, newest first, one page at a time, continued by cursor (FC 084). */
export const returnListSchema = cursorPage(returnSchema);

/** The filter of the board, and its paging: 50 a page by default, 100 at most. */
export const returnListQuery = z.strictObject({
  status: z.enum(RETURN_STATUSES).optional(),
  channel: z.enum(RETURN_CHANNELS).optional(),
  ...blockedAccessFields,
  ...cursorFields(100),
  ...searchFields,
  ...locationQueryField,
});

/**
 * One request as its buyer reads it (FC 134 T1.1): nine fields and none of the staff's. The
 * comment is only the buyer's own words, and the amount only appears once a second person
 * confirmed it (REFUNDING, REFUNDED), so nobody reads a figure that may still change.
 */
const buyerReturnSchema = z.strictObject({
  id: z.number().int().positive(),
  orderNumber: z.string(),
  status: z.enum(RETURN_STATUSES),
  reason: z.enum(BOARD_REASONS),
  comment: z.string().nullable(),
  /** Empty for the refund of a late payment, which gives back money and no merchandise. */
  items: z.array(returnLineSchema),
  refundMxnCents: z.number().int().positive().nullable(),
  createdAt: z.string(),
  confirmedAt: z.string().nullable(),
});

/** One request as its buyer reads it, as a type. */
export type BuyerReturnView = z.infer<typeof buyerReturnSchema>;

/** The buyer's own requests, newest first, one page at a time (`GET /v1/account/returns`). */
export const buyerReturnListSchema = cursorPage(buyerReturnSchema);

/** The filter of the buyer's list, and its paging: 20 a page by default, 50 at most. */
export const buyerReturnListQuery = z.strictObject({
  status: z.enum(RETURN_STATUSES).optional(),
  ...cursorFields(50),
});

/** What an operator sets when preparing: the amount to refund and whether the units go back. */
export const returnPrepareRequestSchema = z.strictObject({
  refundMxnCents: z.number().int().min(1).max(100_000_000),
  restock: z.boolean(),
});

/** What the confirmer sends; a refund made by hand at Mercado Pago names its reference. */
export const returnConfirmRequestSchema = z.strictObject({
  manualReference: z.string().trim().min(1).max(128).optional(),
  /** How a counter sale is paid back (FC 076): cash from the drawer or the terminal. */
  refundMethod: z.enum(['CASH', 'TERMINAL']).optional(),
  /** FC 126 T1.3: asks for cash because the card of a terminal sale was cancelled. */
  cancelledCardException: z.boolean().optional(),
  /** The reference of the refund the terminal refused first. */
  terminalRejectionRef: z.string().trim().max(128).optional(),
  /** Why the exception is made. */
  exceptionReason: z.string().trim().max(300).optional(),
  /** The folio of the paper receipt the client signed. */
  signedReceiptFolio: z.string().trim().max(64).optional(),
});

/** Path parameter of one request. */
export const returnParams = z.strictObject({
  id: z.coerce.number().int().positive(),
});

/** The public number of an order, as the receipt prints it. */
export const orderNumberSchema = z.string().regex(/^YEK-\d{4}-[0-9A-Z]{8}$/);

/**
 * An order as the counter looks it up to receive its return (FC 145): only what decides whether
 * each line may come back. Nothing of the buyer, of the payment or of what anyone wrote, so whoever
 * only prepares returns learns nothing else from an order of another store.
 */
export const counterReturnOrderSchema = z.strictObject({
  orderNumber: z.string(),
  channel: z.enum(RETURN_CHANNELS),
  /** From the status of the order, as the request itself is judged. */
  delivered: z.boolean(),
  deliveredAt: z.string().nullable(),
  /** The 30 natural days since the delivery are not over. */
  withinWindow: z.boolean(),
  /** The five business days of an online purchase are not over (FC 142). */
  withinRevocation: z.boolean(),
  /** A terminal sale, which only goes back whole (FC 126 D10). */
  fullOrderOnly: z.boolean(),
  /** How a counter sale is paid back; null for an online order. */
  expectedRefundMethod: z.enum(['CASH', 'TERMINAL']).nullable(),
  orderLocationId: z.number().int().positive().nullable(),
  lines: z.array(
    z.strictObject({
      sku: z.string(),
      nameEs: z.string(),
      nameEn: z.string(),
      quantity: z.number().int().positive(),
      /** Units given back or asked for by any request. */
      returnedQuantity: z.number().int().nonnegative(),
      remainingQuantity: z.number().int().nonnegative(),
      allowsReturn: z.boolean(),
      unitPriceMxnCents: z.number().int().nonnegative(),
    })
  ),
  /** The requests nobody prepared yet, which may move to the store that has the merchandise. */
  openRequests: z.array(
    z.strictObject({
      id: z.number().int().positive(),
      locationId: z.number().int().positive(),
      reason: z.enum(RETURN_REASONS),
      items: z.array(returnLineSchema),
    })
  ),
});

/** An order as the counter looks it up, as a type. */
export type CounterReturnOrder = z.infer<typeof counterReturnOrderSchema>;

/**
 * What the staff sends to receive a return at the counter, of an order of any store or of the online
 * one (FC 076 F3, FC 131).
 */
export const posReturnRequestSchema = returnRequestSchema.extend({
  orderNumber: orderNumberSchema,
  /** The store that has the merchandise, whichever store sold it. */
  ...locationField,
});
