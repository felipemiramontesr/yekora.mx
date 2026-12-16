/**
 * CRM contract (FC 087, K-49 part A) shared by the API (`/v1/admin/crm/*`), its client and the
 * console `{area}clientes/`: the customer directory, the 360° card of one customer, the staff's
 * notes and the tags that segment customers.
 *
 * A customer of the CRM is an account whose only role is `customer`: the staff also hold that
 * role, and stay out (T0.1). Every amount is integer MXN cents with VAT included. The metrics are
 * computed by the server and never sent by the client (T2.1).
 *
 * @module
 */
import { z } from 'zod';
import {
  FULFILLMENT_CODES,
  ORDER_STATUS_CODES,
} from '../checkout/checkoutTypes';
import { cursorFields, cursorPage, searchFields } from './cursorPage';

/** The four segments, from the most valuable down (T0.1). */
export const CRM_SEGMENTS = ['VIP', 'REPEAT', 'NEW', 'PROSPECT'] as const;

/** One segment. */
type CrmSegment = (typeof CRM_SEGMENTS)[number];

/** A VIP has spent at least this, net of refunds: $10,000.00 MXN. */
export const VIP_LTV_MXN_CENTS = 1_000_000;

/** A VIP has at least this many paid orders. */
export const VIP_ORDER_COUNT = 5;

/**
 * The segment of a customer, by the exact cut of T0.1: VIP from $10,000.00 or five orders, then
 * repeat from two orders, new with one, prospect with none.
 *
 * @param ltvMxnCents - What the customer spent, net of refunds.
 * @param orderCount - Their paid orders.
 * @returns The segment.
 */
export function segmentOf(ltvMxnCents: number, orderCount: number): CrmSegment {
  if (ltvMxnCents >= VIP_LTV_MXN_CENTS || orderCount >= VIP_ORDER_COUNT) {
    return 'VIP';
  }
  if (orderCount >= 2) return 'REPEAT';
  return orderCount === 1 ? 'NEW' : 'PROSPECT';
}

/** A tag slug: lower case letters, digits and dashes, 2 to 48 characters. */
export const CRM_TAG_SLUG_PATTERN = /^[a-z0-9-]{2,48}$/;

/** One tag as the console shows it. */
export const crmTagSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

/** One tag. */
export type CrmTag = z.infer<typeof crmTagSchema>;

/** One page of tags, by name. */
export const crmTagPageSchema = cursorPage(crmTagSchema);

/** Query of `GET /v1/admin/crm/tags`. */
export const crmTagQuerySchema = z.strictObject({
  ...cursorFields(100),
  ...searchFields,
  activeOnly: z.enum(['true', 'false']).optional(),
});

/** The name of a tag, trimmed: 2 to 64 characters. */
const tagName = z.string().trim().min(2).max(64);

/** The description of a tag, trimmed: up to 240 characters, or none. */
const tagDescription = z.string().trim().max(240).nullable();

/** Body of `POST /v1/admin/crm/tags` (T1.1 V). */
export const crmTagCreateSchema = z.strictObject({
  slug: z.string().regex(CRM_TAG_SLUG_PATTERN),
  name: tagName,
  description: tagDescription.optional(),
});

/** A new tag as it is sent. */
export type CrmTagCreate = z.infer<typeof crmTagCreateSchema>;

/**
 * Body of `PATCH /v1/admin/crm/tags/:id` (T1.4 V): the name, the description or whether it is
 * active, at least one of them. The slug never changes, so a body that names it is refused.
 */
export const crmTagPatchSchema = z
  .strictObject({
    name: tagName.optional(),
    description: tagDescription.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0);

/** A change of a tag as it is sent. */
export type CrmTagPatch = z.infer<typeof crmTagPatchSchema>;

/** A tag as a customer carries it. */
const assignedTagSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string(),
  name: z.string(),
  isActive: z.boolean(),
});

/** One tag a customer carries. */
export type AssignedTag = z.infer<typeof assignedTagSchema>;

/** What the customer is worth, computed by the server (T2.1). */
const metricsSchema = z.object({
  orderCount: z.number().int().nonnegative(),
  ltvMxnCents: z.number().int().nonnegative(),
  avgTicketMxnCents: z.number().int().nonnegative(),
  lastOrderAt: z.string().nullable(),
  segment: z.enum(CRM_SEGMENTS),
});

/** The metrics of one customer. */
export type CrmMetrics = z.infer<typeof metricsSchema>;

/** One customer in the directory. */
const crmCustomerSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  createdAt: z.string(),
  /** Read only: only the customer changes it, from their privacy page (FC 080). */
  marketingOptIn: z.boolean(),
  metrics: metricsSchema,
  tags: z.array(assignedTagSchema),
});

/** One customer of the directory. */
export type CrmCustomer = z.infer<typeof crmCustomerSchema>;

/** One page of the directory, newest account first. */
export const crmCustomerPageSchema = cursorPage(crmCustomerSchema);

/** The most paid orders a range of the directory may name (FC 105 F3b, T1.5). */
export const CRM_RANGE_MAX_ORDERS = 100_000;

/** The most LTV, in MXN cents, a range of the directory may name: $100,000,000.00 (T1.5). */
export const CRM_RANGE_MAX_LTV_MXN_CENTS = 10_000_000_000;

/** The bounds of the directory by its metrics; an end left out does not bound. */
export interface CrmMetricRanges {
  minOrders?: number;
  maxOrders?: number;
  minLtvMxnCents?: number;
  maxLtvMxnCents?: number;
}

/** What `CrmMetricRangeGate` decides (T1.5). */
type CrmRangeVerdict =
  | 'APPLY_CRM_METRIC_RANGES'
  | 'REFUSE_INVALID_ORDER_RANGE'
  | 'REFUSE_INVALID_LTV_RANGE';

/** One end of a range: absent, or a whole number from 0 to its cap. */
const endFits = (end: number | undefined, cap: number) =>
  end === undefined || (Number.isInteger(end) && end >= 0 && end <= cap);

/** Both ends of a range fit and, when both are given, the low one does not pass the high one. */
const rangeHolds = (
  low: number | undefined,
  high: number | undefined,
  cap: number
) =>
  endFits(low, cap) &&
  endFits(high, cap) &&
  (low === undefined || high === undefined || low <= high);

/**
 * `T1.5 · CrmMetricRangeGate(O, L)` (FC 105 F3b): the range of paid orders is judged first (O),
 * then the range of LTV (L). Each end given is a whole number from 0 to its cap
 * ({@link CRM_RANGE_MAX_ORDERS}, {@link CRM_RANGE_MAX_LTV_MXN_CENTS}); an end left out is valid;
 * with both ends, the minimum does not pass the maximum. The API answers any refusal with
 * `400 INVALID_QUERY_PARAMS`; the console checks the same before it asks.
 *
 * @param ranges - The ends asked.
 * @returns Whether the ranges apply, or which of them is refused.
 */
export function judgeCrmRanges(ranges: CrmMetricRanges): CrmRangeVerdict {
  if (!rangeHolds(ranges.minOrders, ranges.maxOrders, CRM_RANGE_MAX_ORDERS)) {
    return 'REFUSE_INVALID_ORDER_RANGE';
  }
  return rangeHolds(
    ranges.minLtvMxnCents,
    ranges.maxLtvMxnCents,
    CRM_RANGE_MAX_LTV_MXN_CENTS
  )
    ? 'APPLY_CRM_METRIC_RANGES'
    : 'REFUSE_INVALID_LTV_RANGE';
}

/** One end of a range in the query string: a whole number from 0 to its cap. */
const rangeEnd = (cap: number) =>
  z.coerce.number().int().min(0).max(cap).optional();

/**
 * Query of `GET /v1/admin/crm/customers`. Since FC 105 F3b it also bounds the directory by paid
 * orders and LTV (T1.5), refused as a whole when {@link judgeCrmRanges} does not apply them.
 */
export const crmCustomerQuerySchema = z
  .strictObject({
    ...cursorFields(100),
    tagSlug: z.string().regex(CRM_TAG_SLUG_PATTERN).optional(),
    marketingOptIn: z.enum(['true', 'false']).optional(),
    /** The start of the e-mail or the name (T2.1: a prefix, so the index still serves). */
    search: z.string().trim().min(1).max(100).optional(),
    ...searchFields,
    minOrders: rangeEnd(CRM_RANGE_MAX_ORDERS),
    maxOrders: rangeEnd(CRM_RANGE_MAX_ORDERS),
    minLtvMxnCents: rangeEnd(CRM_RANGE_MAX_LTV_MXN_CENTS),
    maxLtvMxnCents: rangeEnd(CRM_RANGE_MAX_LTV_MXN_CENTS),
  })
  .refine((query) => judgeCrmRanges(query) === 'APPLY_CRM_METRIC_RANGES');

/** One note of the staff about a customer. */
export const crmNoteSchema = z.object({
  id: z.number().int().positive(),
  body: z.string(),
  authorName: z.string(),
  createdAt: z.string(),
});

/** One note. */
export type CrmNote = z.infer<typeof crmNoteSchema>;

/** Query of `GET /v1/admin/crm/customers/:id`: the page of its notes. */
export const crmCustomerDetailQuerySchema = z.strictObject(cursorFields(50));

/**
 * One recent order on the card. Like every order of the API (FC 068, ADR 0014), one being
 * prepared, shipped or delivered keeps `status` PAID and says its step in `fulfillment`.
 */
const recentOrderSchema = z.object({
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUS_CODES),
  fulfillment: z.enum(FULFILLMENT_CODES).nullable(),
  totalMxnCents: z.number().int().nonnegative(),
  isTest: z.boolean(),
  createdAt: z.string(),
});

/** The 360° card of one customer. */
export const crmCustomerDetailSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  preferredLocale: z.string(),
  createdAt: z.string(),
  marketingOptIn: z.boolean(),
  metrics: metricsSchema,
  tags: z.array(assignedTagSchema),
  /** The last 20 orders, newest first, tests included and marked. */
  recentOrders: z.array(recentOrderSchema),
  /** The notes, newest first, continued by cursor. */
  notes: cursorPage(crmNoteSchema),
});

/** The card of one customer. */
export type CrmCustomerDetail = z.infer<typeof crmCustomerDetailSchema>;

/** Body of `POST /v1/admin/crm/customers/:id/notes` (T1.3 V): 3 to 1000 characters, trimmed. */
export const crmNoteCreateSchema = z.strictObject({
  body: z.string().trim().min(3).max(1000),
});

/** Body of `POST /v1/admin/crm/customers/:id/tags`. */
export const crmTagAssignSchema = z.strictObject({
  tagId: z.number().int().positive(),
});

/** Answer of assigning or removing a tag: the tags the customer carries now. */
export const crmCustomerTagsSchema = z.object({
  customerId: z.string(),
  tags: z.array(assignedTagSchema),
});

/** The tags of a customer after a change. */
export type CrmCustomerTags = z.infer<typeof crmCustomerTagsSchema>;
