/**
 * The API contract (FC 027 Q03, ADR 0014): one entry per route Fastify serves, with the
 * permission that guards it, the Zod schemas of its request and the schema of every answer.
 *
 * The request schemas are the very ones the routes parse (imported, not copied), and the
 * answers reuse the schemas the site already validates against. scripts/checkApiContract.ts turns
 * this registry into apps/api/openapi.json (OpenAPI 3.1) and refuses breaking changes;
 * app.ts refuses to register a route missing here, and scripts/lib/contractValidation.test.ts
 * proves both sets are equal.
 *
 * FC 028 adds the permission catalog for `/v1/account/*` and `/v1/admin/*` (T2.6): a route
 * under those prefixes is never public, except the 405 refusals of writes on orders (T2.6a),
 * which answer nothing else.
 *
 * @module
 */
import { z } from 'zod';
import {
  adminFamilyPageSchema,
  adminFamilySchema,
  adminProductPageSchema,
  adminProductSchema,
  brandCreate,
  brandPatch,
  brandSchema,
  facetGroupCreate,
  facetGroupPatch,
  facetGroupSchema,
  facetValueCreate,
  facetValuePatch,
  facetValueSchema,
  galleryPatch,
  mediaUploadedSchema,
  productCreate,
  productListQuery,
  familyCreate,
  familyListQuery,
  familyMerge,
  familyPatch,
  familyVariantsCreate,
  mergedFamilySchema,
  productPatch,
  productTypeCreate,
  productTypePatch,
  productTypeSchema,
  publishRequestedSchema,
  publishStatusSchema,
  SAFE_IMAGE_TYPES,
} from '../../../lib/catalog/adminTypes';
import {
  supplierMediaFetchSchema,
  supplierPhotosRequestSchema,
  supplierPhotosResponseSchema,
} from '../../../lib/catalog/supplierMediaTypes';
import { liveCatalogSchema } from '../../../lib/catalog/liveCatalog';
import {
  exchangeRateSchema,
  productSchema,
} from '../../../lib/api/catalogClient';
import {
  engagementListSchema,
  engagementParams,
  engagementSavedSchema,
  stockAlertsUnsubscribedSchema,
} from '../../../lib/account/engagementTypes';
import {
  accountReviewsSchema,
  adminReviewsPageSchema,
  adminReviewsQuery,
  bulkApproveReviewsResponseSchema,
  bulkApproveReviewsSchema,
  moderateReviewSchema,
  productReviewsPageSchema,
  productReviewsParams,
  productReviewsQuery,
  reviewCreateSchema,
  reviewEditSchema,
  reviewIdParams,
  reviewSavedSchema,
} from '../../../lib/account/reviewTypes';
import {
  legalHoldParams,
  legalHoldRequestSchema,
  legalHoldSavedSchema,
  retentionPreviewQuery,
  retentionPreviewSchema,
  retentionPurgedSchema,
  retentionPurgeRequestSchema,
} from '../../../lib/account/retentionTypes';
import {
  fiscalProfileRequestSchema,
  fiscalProfileSavedSchema,
  fiscalProfileSchema,
} from '../../../lib/account/fiscalTypes';
import {
  backupCodesRequestSchema,
  recover2faRequestSchema,
  totpDisableRequestSchema,
  totpEnableRequestSchema,
  twoFactorStateSchema,
  deviceListSchema,
  deviceParams,
  passwordChangeRequestSchema,
  securityDoneSchema,
  sessionListSchema,
  sessionParams,
} from '../../../lib/account/securityTypes';
import {
  accountCancelledSchema,
  cancelAccountRequestSchema,
  pendingOperationsSchema,
  preferencesSavedSchema,
  preferencesUpdateSchema,
  privacyExportSchema,
  privacyPreferencesSchema,
} from '../../../lib/account/privacyTypes';
import {
  batchReceivedSchema,
  batchReceiveSchema,
  movementPageSchema,
  movementQuerySchema,
  movementRecordedSchema,
  movementRequestSchema,
  stockPageSchema,
  stockQuerySchema,
} from '../../../lib/account/inventoryTypes';
import {
  couponCreateSchema,
  couponPageSchema,
  couponPatchSchema,
  couponQuerySchema,
  couponSchema,
  promotionCreateSchema,
  promotionPageSchema,
  promotionPatchSchema,
  promotionQuerySchema,
  promotionSchema,
} from '../../../lib/account/pricingTypes';
import {
  crmCustomerDetailQuerySchema,
  crmCustomerDetailSchema,
  crmCustomerPageSchema,
  crmCustomerQuerySchema,
  crmCustomerTagsSchema,
  crmNoteCreateSchema,
  crmNoteSchema,
  crmTagAssignSchema,
  crmTagCreateSchema,
  crmTagPageSchema,
  crmTagPatchSchema,
  crmTagQuerySchema,
  crmTagSchema,
} from '../../../lib/account/crmTypes';
/** The caps of the CRM directory's ranges (FC 105 F3b, T1.5), part of the API's contract. */
export {
  CRM_RANGE_MAX_LTV_MXN_CENTS,
  CRM_RANGE_MAX_ORDERS,
} from '../../../lib/account/crmTypes';
import {
  audiencePreviewResultSchema,
  audiencePreviewSchema,
  campaignCreateSchema,
  campaignPageSchema,
  campaignQuerySchema,
  campaignSchema,
  deliverabilitySchema,
  unsubscribeResultSchema,
} from '../../../lib/account/campaignTypes';
import {
  invoiceClosedSchema,
  invoiceCloseRequestSchema,
  invoiceParams,
  invoiceUploadedSchema,
  invoiceUploadRequestSchema,
  invoiceQueueQuery,
  invoiceQueueSchema,
  invoiceRequestedSchema,
  invoiceRequestSchema,
  orderInvoiceStateSchema,
  staffInvoiceRequestSchema,
} from '../../../lib/account/invoiceTypes';
import {
  paymentModeApprovalSchema,
  paymentModeConfirmSchema,
  paymentModeHistorySchema,
  paymentModePrepareSchema,
  paymentModeTicketSchema,
} from '../../../lib/account/paymentsBunkerTypes';
import {
  deployMaintenanceSchema,
  maintenanceDisableSchema,
  maintenanceEnableSchema,
  maintenanceStateSchema,
  publicStatusSchema,
} from '../../../lib/account/maintenanceTypes';
import {
  mailTemplateDraftSchema,
  mailTemplateListSchema,
  mailTemplateParams,
  mailTemplatePreviewSchema,
  mailTemplateSavedSchema,
  testMailQueuedSchema,
} from '../../../lib/account/mailTemplateTypes';
import {
  cashMovementResultSchema,
  cashMovementSchema,
  closedShiftSchema,
  closeShiftSchema,
  currentShiftQuery,
  currentShiftSchema,
  openShiftSchema,
  posProductsQuery,
  posProductsSchema,
  posSaleResultSchema,
  posSaleSchema,
  posShiftSchema,
  receiptQuery,
  receiptSchema,
  shiftParams,
} from '../../../lib/account/posTypes';
import { paymentsHealthSchema } from '../../../lib/account/paymentsHealthTypes';
import { cartQuoteSchema } from '../../../lib/cart/cartTypes';
import {
  checkoutRequestSchema,
  checkoutSessionSchema,
  orderViewSchema,
} from '../../../lib/checkout/checkoutTypes';
import {
  addressListSchema,
  addressParams,
  addressPatchRequestSchema,
  addressSavedSchema,
  addressUpsertRequestSchema,
  profileUpdatedSchema,
  profileUpdateRequestSchema,
} from '../../../lib/account/addressTypes';
import {
  challengeRequestSchema,
  codeRequestSchema,
  confirmResponseSchema,
  enrollResponseSchema,
  loginRequestSchema,
  loginResponseSchema,
  forgotPasswordRequestSchema,
  forgotPasswordResponseSchema,
  meResponseSchema,
  registeredSchema,
  registerRequestSchema,
  resetCheckRequestSchema,
  resetCheckResponseSchema,
  resetPasswordRequestSchema,
  resetPasswordResponseSchema,
  signedInSchema,
  verifyRequestSchema,
  botChallengeSchema,
} from '../../../lib/account/authTypes';
import {
  accountOrdersQuery,
  adminOrderQuery,
  adminOrdersQuery,
  orderDetailSchema,
  orderPageSchema,
} from '../../../lib/account/orderTypes';
import {
  paymentMethodDetachResponseSchema,
  paymentMethodListResponseSchema,
  paymentMethodParams,
  paymentMethodSettleResponseSchema,
  paymentMethodSetupResponseSchema,
} from '../../../lib/account/paymentMethodTypes';
import { languageQuery } from './lib/language';
import {
  adminUserListSchema,
  adminUserParams,
  adminUserSchema,
} from '../../../lib/account/adminUserTypes';
import {
  fulfillmentResultSchema,
  orderCancelResultSchema,
  resolveReviewRequestSchema,
  resolveReviewResultSchema,
  shipRequestSchema,
} from '../../../lib/account/fulfillmentTypes';
import {
  roleCreateRequestSchema,
  roleListSchema,
  roleParams,
  rolePatchRequestSchema,
  roleSchema,
  staffCreateRequestSchema,
  staffUpdateRequestSchema,
} from '../../../lib/account/staffTypes';
import {
  buyerReturnListQuery,
  buyerReturnListSchema,
  counterReturnOrderSchema,
  posReturnRequestSchema,
  returnConfirmRequestSchema,
  returnListQuery,
  returnListSchema,
  returnParams,
  returnPrepareRequestSchema,
  returnRequestSchema,
  returnSchema,
} from '../../../lib/account/returnTypes';
import {
  shippingAdminViewSchema,
  shippingConfigRequestSchema,
  shippingRulesRequestSchema,
  shippingWeightRulesRequestSchema,
} from '../../../lib/account/shippingAdminTypes';
import {
  locationCreateRequestSchema,
  locationDirectorySchema,
  locationListSchema,
  locationSchema,
  locationUpdateRequestSchema,
} from '../../../lib/account/locationTypes';
import {
  transferCreateSchema,
  transferPageSchema,
  transferQuerySchema,
  transferReceiveSchema,
  transferSchema,
} from '../../../lib/account/transferTypes';
import type { Permission } from './lib/permissions';
import {
  countedProblemSchema,
  familyProblemSchema,
  problemSchema,
  refundProblemSchema,
} from './lib/problem';
import { cartQuoteRequestSchema } from './routes/cart';
import {
  catalogItemParams,
  catalogListQuery,
  catalogLiveQuery,
} from './routes/catalog';
import { idParams, mutationHeaders } from './routes/catalogMutation';
import { mediaParams } from './routes/media';
import {
  BEARER,
  ORDER_NUMBER,
  ORDER_PATHS,
  WRITE_METHODS,
} from './routes/orders';

/** Who may call a route: anyone, or the holders of one permission of the RBAC catalog. */
type Access = 'public' | Permission;

/** What one route accepts. */
interface RequestContract {
  /** Path parameters. */
  params?: z.ZodType;
  /** Query parameters. */
  query?: z.ZodType;
  /** Headers the route reads. */
  headers?: z.ZodType;
  /** JSON body. */
  body?: z.ZodType;
  /** True when the body is read as raw bytes (signed webhooks). */
  rawBody?: true;
}

/** One route of the API. */
interface RouteContract {
  /** HTTP method. */
  method: 'GET' | 'POST' | (typeof WRITE_METHODS)[number];
  /** Path in Fastify syntax (`:param`). */
  path: string;
  /** One-line purpose. */
  summary: string;
  /** Permission that guards the route (app.ts runs the session guard for all but public). */
  permission: Access;
  /** What the route accepts. */
  request: RequestContract;
  /** Schema of each answer by status; {@link problemSchema} marks an RFC 7807 error. */
  responses: Readonly<Record<number, z.ZodType>>;
  /**
   * Media types of a 200 that is not JSON: bytes of an image or invoice ({@link binarySchema}),
   * or plain text (robots.txt).
   */
  binary?: readonly string[];
}

/** A 200 that is raw bytes, not JSON (FC 029 F1: an image served by digest). */
const binarySchema = z.custom<Buffer>((value) => Buffer.isBuffer(value));

const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  sha: z.string(),
  db: z.enum(['connected', 'unreachable']),
});

const catalogItemSchema = productSchema.omit({ images: true });

const catalogPageSchema = z.object({
  items: z.array(catalogItemSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  exchangeRate: exchangeRateSchema.nullable(),
});

const catalogProductSchema = productSchema.extend({
  exchangeRate: exchangeRateSchema.nullable(),
});

const webhookAckSchema = z.object({ code: z.string() });

/** What the session guard answers instead of the route (lib/guard.ts). */
const SIGNED_IN_REFUSALS = {
  401: problemSchema,
  403: problemSchema,
  503: problemSchema,
} as const;

/** Why a supplier's link gives nothing (FC 115). */
const SUPPLIER_REFUSALS = {
  ...SIGNED_IN_REFUSALS,
  400: problemSchema,
  413: problemSchema,
  415: problemSchema,
  429: problemSchema,
  502: problemSchema,
} as const;

/** The 422 of a write that names other rows (FC 029 F2b2: an unknown or retired reference). */
const UNPROCESSABLE: Readonly<Record<number, z.ZodType>> = {
  422: problemSchema,
};

/** The 409 and the 422 of a write that touches a family or its variants (FC 148). */
const OF_FAMILY: Readonly<Record<number, z.ZodType>> = {
  409: familyProblemSchema,
  422: familyProblemSchema,
};

/** A backoffice list (FC 029 F2b): needs catalog:write, answers every row. */
const catalogRead = (
  path: string,
  summary: string,
  item: z.ZodType
): RouteContract => ({
  method: 'GET',
  path,
  summary,
  permission: 'catalog:write',
  request: {},
  responses: { 200: z.array(item), ...SIGNED_IN_REFUSALS },
});

/**
 * A backoffice write (FC 029 F2b, routes/catalogMutation.ts): Idempotency-Key, JSON body, 201
 * when it creates and 200 when it edits, and every refusal of the mutation pipeline.
 */
const catalogWrite = (
  method: 'POST' | 'PATCH',
  path: string,
  summary: string,
  shape: {
    params?: z.ZodType;
    body: z.ZodType;
    answer: z.ZodType;
    /** It refers to other rows: an unknown or retired one is a 422. */
    references?: true;
    /** Its 409 may say how many products to correct first (FC 147). */
    counted?: true;
    /** It touches a family: what it refuses says the units to accept, or the variant (FC 148). */
    family?: true;
  }
): RouteContract => ({
  method,
  path,
  summary,
  permission: 'catalog:write',
  request: { params: shape.params, headers: mutationHeaders, body: shape.body },
  responses: {
    [method === 'POST' ? 201 : 200]: shape.answer,
    400: problemSchema,
    404: problemSchema,
    409: shape.counted ? countedProblemSchema : problemSchema,
    ...(shape.references ? UNPROCESSABLE : {}),
    ...(shape.family ? OF_FAMILY : {}),
    ...SIGNED_IN_REFUSALS,
  },
});

/** A public sign-in route: JSON body, its answers, 400 and 503 like every auth route. */
const auth = (
  path: string,
  summary: string,
  body: z.ZodType,
  responses: Readonly<Record<number, z.ZodType>>
): RouteContract => ({
  method: 'POST',
  path,
  summary,
  permission: 'public',
  request: { body },
  responses: { ...responses, 400: problemSchema, 503: problemSchema },
});

/** Path parameter of every one-order route. */
const orderParams = z.object({ order_number: z.string().regex(ORDER_NUMBER) });

/** The id of an offer or a coupon (FC 085). */
const pricingParams = z.object({ id: z.coerce.number().int().positive() });

/** The account of a customer of the CRM (FC 087). */
const crmCustomerParams = z.object({ id: z.string().regex(/^[0-9a-f-]{36}$/) });

/** The 405 of every write on an order path (FC 028 T2.6a): orders are read-only. */
const readOnly = (path: string): RouteContract[] =>
  WRITE_METHODS.map((method) => ({
    method,
    path,
    summary: 'Refused: orders are read-only in this delivery',
    permission: 'public',
    request: {},
    responses: { 405: problemSchema },
  }));

const webhook = (processor: string, path: string): RouteContract => ({
  method: 'POST',
  path,
  summary: `${processor} payment notification, verified by signature`,
  permission: 'public',
  request: { rawBody: true },
  responses: {
    200: webhookAckSchema,
    401: problemSchema,
    500: problemSchema,
    503: problemSchema,
  },
});

/** A write of the staff on one invoice request (FC 077): Idempotency-Key and every refusal. */
const invoiceAction = (
  action: 'upload' | 'reject' | 'cancel',
  summary: string,
  shape: { body: z.ZodType; answer: z.ZodType }
): RouteContract => ({
  method: 'POST',
  path: `/v1/admin/invoices/requests/:id/${action}`,
  summary,
  permission: 'invoices:upload',
  request: {
    params: invoiceParams,
    headers: mutationHeaders,
    body: shape.body,
  },
  responses: {
    200: shape.answer,
    400: problemSchema,
    404: problemSchema,
    409: problemSchema,
    500: problemSchema,
    ...SIGNED_IN_REFUSALS,
  },
});

/** One file of the invoice of an order, for its buyer or for the staff (FC 077, audited). */
const invoiceFile = (
  kind: 'xml' | 'pdf',
  reader: 'buyer' | 'staff'
): RouteContract => ({
  method: 'GET',
  path:
    reader === 'buyer'
      ? `/v1/account/orders/:order_number/invoice/${kind}`
      : `/v1/admin/invoices/:order_number/download/${kind}`,
  summary:
    reader === 'buyer'
      ? `The ${kind.toUpperCase()} of the invoice of one of the buyer’s orders (audited, FC 077)`
      : `The ${kind.toUpperCase()} of the invoice of any order, for the staff (audited, FC 077)`,
  permission: reader === 'buyer' ? 'account:self' : 'invoices:read',
  request: { params: orderParams },
  responses: {
    200: binarySchema,
    404: problemSchema,
    ...SIGNED_IN_REFUSALS,
  },
  binary: [`application/${kind}`],
});

/** A refused cancellation; with something still open it says what (FC 080 T2.7). */
const cancellationProblemSchema = problemSchema.extend(
  pendingOperationsSchema.partial().shape
);

/**
 * The three routes of one list of the account (FC 093): read it, add a product, take one out. The
 * wishlist and the stock alerts differ only in their path and in how they are called.
 */
function engagementContracts(
  resource: 'wishlist' | 'stock-alerts',
  label: string
): RouteContract[] {
  const base = `/v1/account/${resource}`;
  return [
    {
      method: 'GET',
      path: base,
      summary: `The ${label} of the account, newest first (FC 093)`,
      permission: 'account:self',
      request: {},
      responses: { 200: engagementListSchema, ...SIGNED_IN_REFUSALS },
    },
    {
      method: 'PUT',
      path: `${base}/:slug`,
      summary: `Adds a product to the ${label}; asking twice answers the same (FC 093)`,
      permission: 'account:self',
      request: { params: engagementParams, headers: mutationHeaders },
      responses: {
        200: engagementSavedSchema,
        400: problemSchema,
        404: problemSchema,
        409: problemSchema,
        ...SIGNED_IN_REFUSALS,
      },
    },
    {
      method: 'DELETE',
      path: `${base}/:slug`,
      summary: `Takes a product out of the ${label}; one that was not there is not an error (FC 093)`,
      permission: 'account:self',
      request: { params: engagementParams, headers: mutationHeaders },
      responses: { 204: z.null(), 400: problemSchema, ...SIGNED_IN_REFUSALS },
    },
  ];
}

/** Every route the API serves, in registration order (app.ts). */
export const ROUTE_CONTRACTS: readonly RouteContract[] = [
  {
    method: 'GET',
    path: '/health',
    summary: 'Liveness, deployed version and database reachability',
    permission: 'public',
    request: {},
    responses: { 200: healthSchema, 503: healthSchema },
  },
  {
    method: 'GET',
    path: '/v1/status',
    summary:
      'Whether the store is in maintenance, until when and its public message; never cached, no reason, name or payments mode (FC 099)',
    permission: 'public',
    request: {},
    responses: { 200: publicStatusSchema },
  },
  {
    method: 'POST',
    path: '/v1/internal/maintenance/deploy-start',
    summary:
      'The deploy opens its maintenance window of 15 minutes with MAINTENANCE_DEPLOY_TOKEN; a window of the panel is kept (FC 099 T1.3)',
    permission: 'public',
    request: {},
    responses: { 200: deployMaintenanceSchema, 401: problemSchema },
  },
  {
    method: 'POST',
    path: '/v1/internal/maintenance/deploy-end',
    summary:
      'The deploy closes the window it opened with MAINTENANCE_DEPLOY_TOKEN; a window of the panel is kept (FC 099 T1.3)',
    permission: 'public',
    request: {},
    responses: { 200: deployMaintenanceSchema, 401: problemSchema },
  },
  {
    method: 'GET',
    path: '/robots.txt',
    summary:
      'Crawler rules: product images may be indexed, nothing else (FC 091)',
    permission: 'public',
    request: {},
    responses: { 200: z.string() },
    binary: ['text/plain'],
  },
  {
    method: 'GET',
    path: '/v1/catalog',
    summary: 'Active products, filtered, sorted and paged, in one language',
    permission: 'public',
    request: { query: catalogListQuery },
    responses: { 200: catalogPageSchema, 400: problemSchema },
  },
  {
    method: 'GET',
    path: '/v1/catalog/live',
    summary:
      'Price in force, availability in one word and stars of the active products (FC 128)',
    permission: 'public',
    request: { query: catalogLiveQuery },
    responses: { 200: liveCatalogSchema, 400: problemSchema },
  },
  {
    method: 'GET',
    path: '/v1/catalog/:slug',
    summary: 'One active product with its gallery, in one language',
    permission: 'public',
    request: { params: catalogItemParams, query: languageQuery },
    responses: {
      200: catalogProductSchema,
      400: problemSchema,
      404: problemSchema,
    },
  },
  {
    method: 'GET',
    path: '/v1/media/:sha256',
    summary:
      'One product image by the SHA-256 of its bytes, cacheable as immutable',
    permission: 'public',
    request: { params: mediaParams },
    responses: {
      200: binarySchema,
      400: problemSchema,
      404: problemSchema,
      500: problemSchema,
    },
    binary: SAFE_IMAGE_TYPES,
  },
  {
    method: 'POST',
    path: '/v1/cart/quote',
    summary:
      'Canonical quote of a guest cart, with shipping when a destination is given',
    permission: 'public',
    request: { query: languageQuery, body: cartQuoteRequestSchema },
    responses: { 200: cartQuoteSchema, 400: problemSchema },
  },
  {
    method: 'GET',
    path: '/v1/exchange-rate',
    summary: 'Banxico FIX used for the USD reference',
    permission: 'public',
    request: {},
    responses: { 200: exchangeRateSchema, 503: problemSchema },
  },
  {
    method: 'POST',
    path: '/v1/checkout',
    summary: 'Pending order with reserved stock and a hosted payment session',
    permission: 'public',
    request: { query: languageQuery, body: checkoutRequestSchema },
    responses: {
      201: checkoutSessionSchema,
      400: problemSchema,
      409: problemSchema,
      503: problemSchema,
    },
  },
  {
    method: 'GET',
    path: '/v1/orders/:order_number',
    summary: "The buyer's view of one order, behind its access token",
    permission: 'public',
    request: {
      params: orderParams,
      headers: z.object({ authorization: z.string().regex(BEARER) }),
    },
    responses: {
      200: orderViewSchema,
      404: problemSchema,
      503: problemSchema,
    },
  },
  webhook('Stripe', '/v1/webhooks/stripe'),
  webhook('Mercado Pago', '/v1/webhooks/mercadopago'),
  // FC 028: sign-up and sign-in are public by nature; everything signed-in is /v1/account.
  auth(
    '/v1/auth/register',
    'Creates a buyer account; never says whether the e-mail existed. A password breaking the policy is a 400 naming the rule (FC 042); the account is born without an address (FC 055); an obsolete postalCode is accepted and ignored',
    registerRequestSchema,
    { 202: registeredSchema }
  ),
  // FC 042: «¿Olvidaste tu contraseña?», neutral for every e-mail, and the reset through its link.
  auth(
    '/v1/auth/forgot-password',
    'Mails a 15-minute reset link when the e-mail has an account; the same answer either way (10/min per IP and per e-mail)',
    forgotPasswordRequestSchema,
    { 200: forgotPasswordResponseSchema, 429: problemSchema }
  ),
  auth(
    '/v1/auth/reset-password',
    'Sets a new password through the mailed link, spends it and ends every session of the account',
    resetPasswordRequestSchema,
    { 200: resetPasswordResponseSchema }
  ),
  // FC 042 Enmienda 2: whose account a live link resets, without spending it.
  auth(
    '/v1/auth/reset-password/check',
    'Names the account of a live reset link (e-mail and name) without spending it; 400 when spent or expired (10/min per IP, no-store)',
    resetCheckRequestSchema,
    { 200: resetCheckResponseSchema }
  ),
  {
    method: 'GET',
    path: '/v1/auth/bot-challenge',
    summary:
      'A proof-of-work challenge for sign-up and sign-in (ALTCHA format, 30/min)',
    permission: 'public',
    request: {},
    responses: { 200: botChallengeSchema, 503: problemSchema },
  },
  auth(
    '/v1/auth/login',
    'Checks the password; opens a 5-minute second-factor challenge, or signs a buyer in on a trusted device (201)',
    loginRequestSchema,
    { 200: loginResponseSchema, 201: signedInSchema, 401: problemSchema }
  ),
  auth(
    '/v1/auth/totp/enroll',
    'Issues a new authenticator secret for the challenge’s user',
    challengeRequestSchema,
    { 200: enrollResponseSchema, 401: problemSchema, 409: problemSchema }
  ),
  auth(
    '/v1/auth/totp/confirm',
    'Turns the authenticator on, issues 8 backup codes and signs in',
    codeRequestSchema,
    { 200: confirmResponseSchema, 401: problemSchema, 409: problemSchema }
  ),
  auth(
    '/v1/auth/verify',
    'Signs in with the mailed code, an authenticator code or a backup code; may remember a buyer’s device',
    verifyRequestSchema,
    { 200: signedInSchema, 401: problemSchema, 409: problemSchema }
  ),
  {
    method: 'GET',
    path: '/v1/account/me',
    summary: 'The signed-in user, with its roles and permissions',
    permission: 'account:self',
    request: {},
    responses: { 200: meResponseSchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'PATCH',
    path: '/v1/account/profile',
    summary:
      'Changes the name and the phone of the account; the e-mail never changes (FC 051)',
    permission: 'account:self',
    request: { headers: mutationHeaders, body: profileUpdateRequestSchema },
    responses: {
      200: profileUpdatedSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/password',
    summary:
      'Changes the password with the current one; closes the other sessions and devices (FC 079)',
    permission: 'account:self',
    request: { headers: mutationHeaders, body: passwordChangeRequestSchema },
    responses: {
      200: securityDoneSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/sessions',
    summary: 'The open sessions of the account (FC 079)',
    permission: 'account:self',
    request: {},
    responses: {
      200: sessionListSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'DELETE',
    path: '/v1/account/sessions',
    summary: 'Closes every session but the one asking (FC 079)',
    permission: 'account:self',
    request: {},
    responses: {
      200: securityDoneSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'DELETE',
    path: '/v1/account/sessions/:id',
    summary: 'Closes one session of the account (FC 079)',
    permission: 'account:self',
    request: { params: sessionParams },
    responses: {
      200: securityDoneSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/devices',
    summary: 'The remembered devices of the account (FC 079)',
    permission: 'account:self',
    request: {},
    responses: {
      200: deviceListSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'DELETE',
    path: '/v1/account/devices',
    summary: 'Forgets every remembered device (FC 079)',
    permission: 'account:self',
    request: {},
    responses: {
      200: securityDoneSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'DELETE',
    path: '/v1/account/devices/:id',
    summary: 'Forgets one remembered device (FC 079)',
    permission: 'account:self',
    request: { params: deviceParams },
    responses: {
      200: securityDoneSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/2fa',
    summary:
      'Whether the second factor is on, and whether it is mandatory (FC 079)',
    permission: 'account:self',
    request: {},
    responses: {
      200: twoFactorStateSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/2fa/totp/setup',
    summary: 'Starts the enrolment of an authenticator (FC 079)',
    permission: 'account:self',
    request: {},
    responses: {
      200: enrollResponseSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/2fa/totp/enable',
    summary:
      'Turns the second factor on and answers the backup codes once (FC 079)',
    permission: 'account:self',
    request: { body: totpEnableRequestSchema },
    responses: {
      200: confirmResponseSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/2fa/totp/disable',
    summary:
      'Turns the second factor off with the password and a code (FC 079)',
    permission: 'account:self',
    request: { body: totpDisableRequestSchema },
    responses: {
      200: securityDoneSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/2fa/backup-codes/regenerate',
    summary: 'Replaces the backup codes, shown once (FC 079)',
    permission: 'account:self',
    request: { body: backupCodesRequestSchema },
    responses: {
      200: confirmResponseSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/users/recover-2fa',
    summary:
      'The owner turns off the second factor of a customer who lost it (Idempotency-Key, audited, FC 079)',
    permission: 'roles:manage',
    request: { headers: mutationHeaders, body: recover2faRequestSchema },
    responses: {
      200: securityDoneSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/privacy/export',
    summary:
      'A copy of everything the store keeps of the account, five an hour (FC 080)',
    permission: 'account:self',
    request: {},
    responses: {
      200: privacyExportSchema,
      429: problemSchema,
      500: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/privacy/preferences',
    summary: 'The consent of the account to marketing mail (FC 080)',
    permission: 'account:self',
    request: {},
    responses: {
      200: privacyPreferencesSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/account/privacy/preferences',
    summary: 'Gives or takes back the consent to marketing mail (FC 080)',
    permission: 'account:self',
    request: { body: preferencesUpdateSchema },
    responses: {
      200: preferencesSavedSchema,
      400: problemSchema,
      500: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/privacy/cancel-account',
    summary:
      'Cancels the account of the session, keeping its orders for the tax law (FC 080)',
    permission: 'account:self',
    request: { body: cancelAccountRequestSchema },
    responses: {
      200: accountCancelledSchema,
      400: cancellationProblemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  ...engagementContracts('wishlist', 'saved products'),
  ...engagementContracts('stock-alerts', 'back-in-stock alerts'),
  // FC 094 F1: the verified-purchase reviews. Reading the published ones is public.
  {
    method: 'GET',
    path: '/v1/catalog/products/:slug/reviews',
    summary:
      'The published reviews of a product, newest first, by cursor, with a filter by stars and the summary of all of them (FC 094)',
    permission: 'public',
    request: { params: productReviewsParams, query: productReviewsQuery },
    responses: {
      200: productReviewsPageSchema,
      400: problemSchema,
      404: problemSchema,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/reviews',
    summary:
      'The reviews of the account, in any state, and the order lines it may review now (FC 094)',
    permission: 'account:self',
    request: {},
    responses: { 200: accountReviewsSchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/account/reviews',
    summary:
      'Writes the review of a delivered, not refunded order line, once per product; it waits for moderation (FC 094)',
    permission: 'account:self',
    request: { headers: mutationHeaders, body: reviewCreateSchema },
    responses: {
      201: reviewSavedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/account/reviews/:id',
    summary:
      'Edits the account’s own review within 30 days of writing it; it goes back to moderation (FC 094)',
    permission: 'account:self',
    request: {
      params: reviewIdParams,
      headers: mutationHeaders,
      body: reviewEditSchema,
    },
    responses: {
      200: reviewSavedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/reviews',
    summary:
      'The moderation queue of reviews, oldest first, by cursor, optionally of one state (FC 094)',
    permission: 'reviews:moderate',
    request: { query: adminReviewsQuery },
    responses: {
      200: adminReviewsPageSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/admin/reviews/:id/moderate',
    summary:
      'Approves, rejects (with a code of the closed catalog), hides or restores a review; never by its stars (audited, FC 094)',
    permission: 'reviews:moderate',
    request: {
      params: reviewIdParams,
      headers: mutationHeaders,
      body: moderateReviewSchema,
    },
    responses: {
      200: reviewSavedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/reviews/bulk-approve',
    summary:
      'Publishes up to 50 pending reviews at once; the missing or no longer pending ones are skipped, never by their stars (one audit entry each, FC 125)',
    permission: 'reviews:moderate',
    request: { headers: mutationHeaders, body: bulkApproveReviewsSchema },
    responses: {
      200: bulkApproveReviewsResponseSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/retention/preview',
    summary:
      'The batch of orders whose legal term is over, which the next purge would erase; never writes (FC 095)',
    permission: 'orders:retention',
    request: { query: retentionPreviewQuery },
    responses: {
      200: retentionPreviewSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/admin/retention/orders/:order_number/legal-hold',
    summary:
      'Holds an order back from the erasure with a reason, or lifts the hold (audited, FC 095)',
    permission: 'orders:retention',
    request: {
      params: legalHoldParams,
      headers: mutationHeaders,
      body: legalHoldRequestSchema,
    },
    responses: {
      200: legalHoldSavedSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/retention/purge',
    summary:
      'Erases for real the batch of orders whose legal term is over, once a backup is confirmed (audited, FC 095)',
    permission: 'orders:retention',
    request: {
      headers: mutationHeaders,
      body: retentionPurgeRequestSchema,
    },
    responses: {
      200: retentionPurgedSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/fiscal-profile',
    summary: 'The fiscal data the account saved to be invoiced (FC 077)',
    permission: 'account:self',
    request: {},
    responses: {
      200: fiscalProfileSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PUT',
    path: '/v1/account/fiscal-profile',
    summary:
      'Saves the fiscal data of the account, judged value by value; the answer repeats none of it (FC 077)',
    permission: 'account:self',
    request: { headers: mutationHeaders, body: fiscalProfileRequestSchema },
    responses: {
      200: fiscalProfileSavedSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/addresses',
    summary: 'The account’s book of delivery addresses, oldest first (FC 051)',
    permission: 'account:self',
    request: {},
    responses: { 200: addressListSchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/account/addresses',
    summary:
      'Adds a delivery address, up to five per account; the first one is the default (FC 051)',
    permission: 'account:self',
    request: { headers: mutationHeaders, body: addressUpsertRequestSchema },
    responses: {
      201: addressSavedSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/account/addresses/:id',
    summary:
      'Edits or completes an address, or makes it the default one; another account’s id is a 404 (FC 051)',
    permission: 'account:self',
    request: {
      params: addressParams,
      headers: mutationHeaders,
      body: addressPatchRequestSchema,
    },
    responses: {
      200: addressSavedSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'DELETE',
    path: '/v1/account/addresses/:id',
    summary:
      'Deletes an address; if it was the default the newest left takes its place (FC 051)',
    permission: 'account:self',
    request: { params: addressParams, headers: mutationHeaders },
    responses: {
      204: z.null(),
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/payment-methods',
    summary:
      'The cards the account keeps at Stripe: brand, last four and expiry, read from Stripe each time (FC 054)',
    permission: 'account:self',
    request: {},
    responses: {
      200: paymentMethodListResponseSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/payment-methods/setup',
    summary:
      'Opens the hosted page of Stripe where the account adds a card; the card never reaches this API (FC 054)',
    permission: 'account:self',
    request: { query: languageQuery, headers: mutationHeaders },
    responses: {
      201: paymentMethodSetupResponseSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/payment-methods/settle',
    summary:
      'Leaves the account with its newest card at Stripe and detaches the older ones: one card per account (FC 057)',
    permission: 'account:self',
    request: { headers: mutationHeaders },
    responses: {
      200: paymentMethodSettleResponseSchema,
      400: problemSchema,
      409: problemSchema,
      502: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'DELETE',
    path: '/v1/account/payment-methods/:id',
    summary:
      'Detaches a card of the account at Stripe; another account’s card is a 404 (FC 054)',
    permission: 'account:self',
    request: { params: paymentMethodParams, headers: mutationHeaders },
    responses: {
      200: paymentMethodDetachResponseSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/forget-device',
    summary: 'Forgets this browser’s trusted device and expires its cookie',
    permission: 'account:self',
    request: {},
    responses: { 204: z.null(), ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/account/logout',
    summary: 'Ends the session and clears its cookie',
    permission: 'account:self',
    request: {},
    responses: { 204: z.null(), ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'GET',
    path: '/v1/account/orders',
    summary: "The signed-in buyer's own orders, newest first",
    permission: 'account:self',
    request: { query: accountOrdersQuery },
    responses: {
      200: orderPageSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/orders/:order_number',
    summary: 'One of the buyer’s orders, with its lines and payment events',
    permission: 'account:self',
    request: { params: orderParams },
    responses: {
      200: orderDetailSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 086 F1: the buyer cancels a pending order once the processor closed its charge.
  {
    method: 'POST',
    path: '/v1/account/orders/:order_number/cancel',
    summary:
      'The buyer cancels their pending order: the processor closes the charge first, then the reservation and the coupon are released (audited)',
    permission: 'account:self',
    request: { params: orderParams, headers: mutationHeaders },
    responses: {
      200: orderCancelResultSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/orders',
    summary:
      'Every order, newest first, optionally of one status; the blocked orders of deleted accounts only for the owner, with a legal reason (audited, FC 095)',
    permission: 'orders:read',
    request: { query: adminOrdersQuery },
    responses: {
      200: orderPageSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/payments/health',
    summary:
      'The payments mode and whether each processor answers (no secret, audited)',
    permission: 'orders:read',
    request: {},
    responses: {
      200: paymentsHealthSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/pos/shifts/current',
    summary:
      'The open till shift of a store, without its expected cash (blind count), and how many cash returns are still to be paid',
    permission: 'pos:shift',
    request: { query: currentShiftQuery },
    responses: {
      200: currentShiftSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/pos/shifts/open',
    summary:
      'Opens the till shift of a store; one at a time in each (Idempotency-Key, audited)',
    permission: 'pos:shift',
    request: { body: openShiftSchema },
    responses: {
      201: posShiftSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/pos/shifts/movements',
    summary:
      'Cash put in or taken out of the drawer (T1.4, Idempotency-Key, audited)',
    permission: 'pos:shift',
    request: { body: cashMovementSchema },
    responses: {
      201: cashMovementResultSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/pos/shifts/:id/close',
    summary:
      'Closes the shift with a blind count (T1.2, Idempotency-Key, audited)',
    permission: 'pos:shift',
    request: { params: shiftParams, body: closeShiftSchema },
    responses: {
      200: closedShiftSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/pos/products',
    summary:
      'The products of the counter of a store, with what is left there after online reservations',
    permission: 'pos:sell',
    request: { query: posProductsQuery },
    responses: {
      200: posProductsSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/pos/checkout',
    summary:
      'Sells at the counter from the stock of its store (T1.1, T1.3, Idempotency-Key, audited)',
    permission: 'pos:sell',
    request: { body: posSaleSchema },
    responses: {
      201: posSaleResultSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/pos/orders/:order_number/receipt',
    summary: 'The thermal receipt of a counter sale, 80 or 58 mm',
    permission: 'pos:sell',
    request: {
      params: z.object({ order_number: z.string() }),
      query: receiptQuery,
    },
    responses: {
      200: receiptSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/payments/mode/history',
    summary:
      'The payments mode, the approval waiting for its redeploy and the latest ten tickets, by name (FC 099)',
    permission: 'users:manage',
    request: {},
    responses: {
      200: paymentModeHistorySchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/maintenance',
    summary:
      'The maintenance window of the store: whether it counts, why, its public message, its end and who changed it, by name (FC 099)',
    permission: 'users:manage',
    request: {},
    responses: {
      200: maintenanceStateSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/maintenance/enable',
    summary:
      'Open a maintenance window of 5 to 240 minutes with the second factor: the writes that sell answer 503 until it ends (audited, mailed, FC 099 T1.1)',
    permission: 'users:manage',
    request: { headers: mutationHeaders, body: maintenanceEnableSchema },
    responses: {
      200: maintenanceStateSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/maintenance/disable',
    summary:
      'Close the maintenance window with the second factor (audited, mailed, FC 099 T1.1)',
    permission: 'users:manage',
    request: { headers: mutationHeaders, body: maintenanceDisableSchema },
    responses: {
      200: maintenanceStateSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/mail/templates',
    summary:
      'Every kind of mail in both languages: what may be rewritten, the words it is sent with and a preview with made-up data; never writes (FC 102)',
    permission: 'mail:templates',
    request: {},
    responses: {
      200: mailTemplateListSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/mail/templates/:event_type/:locale/preview',
    summary:
      'Renders a draft of one rewritable mail through the gate of a save, with made-up data; writes nothing (FC 102 T1.4)',
    permission: 'mail:templates',
    request: { params: mailTemplateParams, body: mailTemplateDraftSchema },
    responses: {
      200: mailTemplatePreviewSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PUT',
    path: '/v1/admin/mail/templates/:event_type/:locale',
    summary:
      'Saves the store’s words of one of the 11 rewritable mails: plain text and its tokens only (audited, FC 102 T1.1)',
    permission: 'mail:templates',
    request: {
      params: mailTemplateParams,
      headers: mutationHeaders,
      body: mailTemplateDraftSchema,
    },
    responses: {
      200: mailTemplateSavedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/mail/templates/:event_type/:locale/reset',
    summary:
      'Restores the default words of one rewritable mail; with nothing saved it answers the same (audited, FC 102 Enmienda 3)',
    permission: 'mail:templates',
    request: { params: mailTemplateParams, headers: mutationHeaders },
    responses: {
      200: mailTemplateSavedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/mail/templates/:event_type/:locale/test-send',
    summary:
      'Queues a test of one mail, any of the 25 kinds, to the asker’s own address and no one else: five an hour (FC 102 T1.3)',
    permission: 'mail:templates',
    request: { params: mailTemplateParams, headers: mutationHeaders },
    responses: {
      202: testMailQueuedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      429: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/payments/mode/prepare',
    summary:
      'The owner or an administrator asks to change the payments mode: a ticket of ten minutes (audited)',
    permission: 'users:manage',
    request: { body: paymentModePrepareSchema },
    responses: {
      201: paymentModeTicketSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/payments/mode/confirm',
    summary:
      'The owner confirms the ticket with the phrase and the second factor: an approval the start of the API demands (audited)',
    permission: 'users:manage',
    request: { body: paymentModeConfirmSchema },
    responses: {
      200: paymentModeApprovalSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/orders/:order_number',
    summary:
      'One order, with its lines and payment events; a blocked one answers 404 unless the owner asks for it with a legal reason (audited, FC 095)',
    permission: 'orders:read',
    request: { params: orderParams, query: adminOrderQuery },
    responses: {
      200: orderDetailSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  ...ORDER_PATHS.flatMap(readOnly),
  // FC 068 F1: the fulfillment of a paid order. Every step needs orders:manage and an Idempotency-Key.
  ...(['prepare', 'ship', 'deliver'] as const).map((step): RouteContract => ({
    method: 'POST',
    path: `/v1/admin/orders/:order_number/${step}`,
    summary: {
      prepare: 'Moves a paid order to PREPARING and tells the buyer (audited)',
      ship: 'Registers the carrier and the tracking number, moves the order to SHIPPED and tells the buyer (audited)',
      deliver: 'Moves a shipped order to DELIVERED (audited)',
    }[step],
    permission: 'orders:manage',
    request: {
      params: orderParams,
      headers: mutationHeaders,
      ...(step === 'ship' && { body: shipRequestSchema }),
    },
    responses: {
      200: fulfillmentResultSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  })),
  // FC 086 F1: the late payment in review is approved as paid or its refund is prepared for four eyes.
  {
    method: 'POST',
    path: '/v1/admin/orders/:order_number/resolve-review',
    summary:
      'Settles an order in review: approves it as paid, selling its units, or prepares the refund of the whole payment for a second operator (audited)',
    permission: 'orders:manage',
    request: {
      params: orderParams,
      headers: mutationHeaders,
      body: resolveReviewRequestSchema,
    },
    responses: {
      200: resolveReviewResultSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 072 F1: the staff, the roles and the matrix. The owner and the administrator list and manage
  // the staff by the hierarchy; only the owner creates and edits roles.
  {
    method: 'GET',
    path: '/v1/admin/users',
    summary:
      'The staff the actor may see: all of it for the owner, the sellers and support roles for an administrator',
    permission: 'sellers:manage',
    request: {},
    responses: { 200: adminUserListSchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/admin/users',
    summary:
      'Brings a person into the staff with its roles and a 24-hour invitation, no password (audited)',
    permission: 'sellers:manage',
    request: { headers: mutationHeaders, body: staffCreateRequestSchema },
    responses: {
      201: adminUserSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      422: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/admin/users/:id',
    summary:
      'Switches an account of the staff on or off or replaces its roles, ending its sessions (audited)',
    permission: 'sellers:manage',
    request: {
      params: adminUserParams,
      headers: mutationHeaders,
      body: staffUpdateRequestSchema,
    },
    responses: {
      200: adminUserSchema,
      400: problemSchema,
      404: problemSchema,
      422: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 100 O1, T1.4: a new invitation for an account of the staff that has not finished joining.
  {
    method: 'POST',
    path: '/v1/admin/users/:id/resend-invite',
    summary:
      'Resends the 24-hour invitation of an account of the staff that has not finished joining, spending the earlier links (audited)',
    permission: 'sellers:manage',
    request: { params: adminUserParams, headers: mutationHeaders },
    responses: {
      200: adminUserSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/roles',
    summary:
      'The roles with their permissions and the catalog the matrix is made of',
    permission: 'sellers:manage',
    request: {},
    responses: { 200: roleListSchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/admin/roles',
    summary:
      'Creates a role of support with its matrix; the owner, or an administrator with permissions it holds (audited)',
    permission: 'sellers:manage',
    request: { headers: mutationHeaders, body: roleCreateRequestSchema },
    responses: {
      201: roleSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/admin/roles/:id',
    summary:
      'Edits a role and its matrix; the owner, or an administrator only downwards; never a role of the system (audited)',
    permission: 'sellers:manage',
    request: {
      params: roleParams,
      headers: mutationHeaders,
      body: rolePatchRequestSchema,
    },
    responses: {
      200: roleSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 071 F1: the returns. The buyer asks; the board lists; one operator prepares, another confirms.
  {
    method: 'POST',
    path: '/v1/account/orders/:order_number/returns',
    summary:
      'The buyer asks to return units of a delivered order within 30 days (audited)',
    permission: 'account:self',
    request: {
      params: orderParams,
      headers: mutationHeaders,
      body: returnRequestSchema,
    },
    responses: {
      201: returnSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/returns',
    summary:
      "The signed-in buyer's own returns, newest first, optionally of one stage",
    permission: 'account:self',
    request: { query: buyerReturnListQuery },
    responses: {
      200: buyerReturnListSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/returns',
    summary: 'The board of returns, newest first, optionally of one stage',
    permission: 'returns:view',
    request: { query: returnListQuery },
    responses: {
      200: returnListSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/returns/pos/orders/:order_number',
    summary:
      'An order of any store as the counter needs it to receive its return: its lines with what is left and its open requests, no personal data',
    permission: 'returns:prepare',
    request: { params: z.object({ order_number: z.string() }) },
    responses: {
      200: counterReturnOrderSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/returns/pos',
    summary:
      'The staff receives a return at the counter, of an order of any store; 200 when one the buyer had asked for moves to this store (Idempotency-Key, audited)',
    permission: 'returns:prepare',
    request: { body: posReturnRequestSchema },
    responses: {
      200: returnSchema,
      201: returnSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/account/orders/:order_number/invoice-request',
    summary:
      'The buyer asks for the invoice of one of their paid orders (Idempotency-Key, audited, FC 077)',
    permission: 'account:self',
    request: {
      params: orderParams,
      headers: mutationHeaders,
      body: invoiceRequestSchema,
    },
    responses: {
      201: invoiceRequestedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/account/orders/:order_number/invoice-request',
    summary: 'Where the latest invoice request of one order stands (FC 077)',
    permission: 'account:self',
    request: { params: orderParams },
    responses: {
      200: orderInvoiceStateSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/invoices/requests',
    summary:
      'The staff asks for the invoice of an order without an account (Idempotency-Key, audited, FC 077)',
    permission: 'invoices:request',
    request: { headers: mutationHeaders, body: staffInvoiceRequestSchema },
    responses: {
      201: invoiceRequestedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/invoices/requests',
    summary: 'The queue of invoice requests, by status, order or RFC (FC 077)',
    permission: 'invoices:read',
    request: { query: invoiceQueueQuery },
    responses: {
      200: invoiceQueueSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  invoiceAction(
    'upload',
    'Takes the XML and the PDF of a waiting request, checks them and queues their delivery (Idempotency-Key, audited, FC 077)',
    { body: invoiceUploadRequestSchema, answer: invoiceUploadedSchema }
  ),
  invoiceAction(
    'reject',
    'Rejects a waiting request with its reason; the buyer may ask again for 7 days (FC 077)',
    { body: invoiceCloseRequestSchema, answer: invoiceClosedSchema }
  ),
  invoiceAction(
    'cancel',
    'Cancels a completed invoice, so another may be asked for within 7 days (FC 077)',
    { body: invoiceCloseRequestSchema, answer: invoiceClosedSchema }
  ),
  invoiceFile('xml', 'buyer'),
  invoiceFile('xml', 'staff'),
  invoiceFile('pdf', 'buyer'),
  invoiceFile('pdf', 'staff'),
  {
    method: 'POST',
    path: '/v1/admin/returns/:id/prepare',
    summary:
      'Sets the amount to refund and whether the units go back to the shelf (audited)',
    permission: 'returns:prepare',
    request: {
      params: returnParams,
      headers: mutationHeaders,
      body: returnPrepareRequestSchema,
    },
    responses: {
      200: returnSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
      502: refundProblemSchema,
      503: refundProblemSchema,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/returns/:id/confirm',
    summary:
      'Another operator confirms and executes the refund through the processor (audited, four eyes)',
    permission: 'returns:confirm',
    request: { params: returnParams, body: returnConfirmRequestSchema },
    responses: {
      200: returnSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
      502: refundProblemSchema,
      503: refundProblemSchema,
    },
  },
  // FC 084 F1: the stock and its ledger. Reading needs inventory:read, recording inventory:write.
  {
    method: 'GET',
    path: '/v1/admin/inventory/summary',
    summary:
      'One page of the stock of every product by name, one row per store, continued by cursor',
    permission: 'inventory:read',
    request: { query: stockQuerySchema },
    responses: {
      200: stockPageSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/inventory/movements',
    summary:
      'One page of the inventory ledger, newest first, continued by cursor',
    permission: 'inventory:read',
    request: { query: movementQuerySchema },
    responses: {
      200: movementPageSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/inventory/movements',
    summary:
      'Record a stock-in, shrinkage or adjustment (once per key, audited)',
    permission: 'inventory:write',
    request: { headers: mutationHeaders, body: movementRequestSchema },
    responses: {
      201: movementRecordedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/inventory/adjustments/batch',
    summary:
      'Receive the merchandise of a whole grid in one store, all of it or none (FC 148 T1.5, once per key, audited)',
    permission: 'inventory:write',
    request: { headers: mutationHeaders, body: batchReceiveSchema },
    responses: {
      201: batchReceivedSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 131 F0: the transfers between stores. Each person sees those of the stores they work in.
  {
    method: 'GET',
    path: '/v1/admin/inventory/transfers',
    summary:
      'One page of the transfers that leave or reach the stores of the actor, newest first, continued by cursor',
    permission: 'inventory:read',
    request: { query: transferQuerySchema },
    responses: {
      200: transferPageSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/inventory/transfers/:id',
    summary: 'One transfer, for whoever works in either of its stores',
    permission: 'inventory:read',
    request: { params: idParams },
    responses: {
      200: transferSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/inventory/transfers',
    summary:
      'Asks to move merchandise between two stores (once per key, audited)',
    permission: 'inventory:write',
    request: { headers: mutationHeaders, body: transferCreateSchema },
    responses: {
      201: transferSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/inventory/transfers/:id/receive',
    summary:
      'Receives a transfer another person sent: what arrived enters the store (once per key, audited)',
    permission: 'inventory:write',
    request: {
      params: idParams,
      headers: mutationHeaders,
      body: transferReceiveSchema,
    },
    responses: {
      200: transferSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  ...(
    [
      ['dispatch', 'Sends a transfer: its units leave the origin'],
      ['cancel', 'Withdraws a transfer that was not sent'],
    ] as const
  ).map(([step, summary]): RouteContract => ({
    method: 'POST',
    path: `/v1/admin/inventory/transfers/:id/${step}`,
    summary: `${summary} (once per key, audited)`,
    permission: 'inventory:write',
    request: { params: idParams, headers: mutationHeaders },
    responses: {
      200: transferSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  })),
  // FC 084 T2.2: the ledger is append-only, so every change of it is refused.
  ...[
    '/v1/admin/inventory/movements',
    '/v1/admin/inventory/movements/:id',
    '/v1/admin/inventory/transfers',
    '/v1/admin/inventory/transfers/:id',
  ].flatMap((path) =>
    (['PUT', 'PATCH', 'DELETE'] as const).map((method): RouteContract => ({
      method,
      path,
      summary: 'Refused: a recorded movement or transfer is never changed',
      permission: 'public',
      request: {},
      responses: { 405: problemSchema },
    }))
  ),
  // FC 085 F1: scheduled offers and coupons. Reading needs pricing:read, writing pricing:write.
  ...(
    [
      ['promotions', promotionQuerySchema, promotionPageSchema, 'offers'],
      ['coupons', couponQuerySchema, couponPageSchema, 'coupons'],
    ] as const
  ).map(([path, query, page, what]): RouteContract => ({
    method: 'GET',
    path: `/v1/admin/pricing/${path}`,
    summary: `One page of the ${what}, newest first, continued by cursor`,
    permission: 'pricing:read',
    request: { query },
    responses: { 200: page, 400: problemSchema, ...SIGNED_IN_REFUSALS },
  })),
  {
    method: 'POST',
    path: '/v1/admin/pricing/promotions',
    summary:
      'Create a scheduled offer below the regular price, not overlapping another (audited)',
    permission: 'pricing:write',
    request: { headers: mutationHeaders, body: promotionCreateSchema },
    responses: {
      201: promotionSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/admin/pricing/promotions/:id',
    summary: 'Change or retire a scheduled offer (audited)',
    permission: 'pricing:write',
    request: {
      params: pricingParams,
      headers: mutationHeaders,
      body: promotionPatchSchema,
    },
    responses: {
      200: promotionSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/pricing/coupons',
    summary:
      'Create a discount coupon with a unique code, for the whole order, one product or one discipline (audited)',
    permission: 'pricing:write',
    request: { headers: mutationHeaders, body: couponCreateSchema },
    responses: {
      201: couponSchema,
      400: problemSchema,
      409: problemSchema,
      ...UNPROCESSABLE,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/admin/pricing/coupons/:id',
    summary:
      'Change or retire a discount coupon; its code never changes (audited)',
    permission: 'pricing:write',
    request: {
      params: pricingParams,
      headers: mutationHeaders,
      body: couponPatchSchema,
    },
    responses: {
      200: couponSchema,
      400: problemSchema,
      404: problemSchema,
      ...UNPROCESSABLE,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 085 T2.4: an offer or a coupon is retired, never erased.
  ...[
    '/v1/admin/pricing/promotions',
    '/v1/admin/pricing/promotions/:id',
    '/v1/admin/pricing/coupons',
    '/v1/admin/pricing/coupons/:id',
  ].map((path): RouteContract => ({
    method: 'DELETE',
    path,
    summary: 'Refused: an offer or a coupon is retired, never erased',
    permission: 'public',
    request: {},
    responses: { 405: problemSchema },
  })),
  // FC 087 F1: the CRM. Reading needs crm:read, writing crm:write.
  {
    method: 'GET',
    path: '/v1/admin/crm/customers',
    summary:
      'One page of the customers, newest account first, with their net metrics and tags, continued by cursor',
    permission: 'crm:read',
    request: { query: crmCustomerQuerySchema },
    responses: {
      200: crmCustomerPageSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/crm/customers/:id',
    summary:
      'The 360° card of one customer: profile, consent, metrics, tags, last orders and a page of notes',
    permission: 'crm:read',
    request: { params: crmCustomerParams, query: crmCustomerDetailQuerySchema },
    responses: {
      200: crmCustomerDetailSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/crm/customers/:id/notes',
    summary:
      'Write an immutable note about a customer (audited without its text)',
    permission: 'crm:write',
    request: {
      params: crmCustomerParams,
      headers: mutationHeaders,
      body: crmNoteCreateSchema,
    },
    responses: {
      201: crmNoteSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/crm/customers/:id/tags',
    summary: 'Give a customer an active tag (audited)',
    permission: 'crm:write',
    request: {
      params: crmCustomerParams,
      headers: mutationHeaders,
      body: crmTagAssignSchema,
    },
    responses: {
      201: crmCustomerTagsSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/crm/customers/:id/tags/:tag_id/remove',
    summary: 'Take a tag off a customer; the tag stays (audited)',
    permission: 'crm:write',
    request: {
      params: crmCustomerParams.extend({
        tag_id: z.coerce.number().int().positive(),
      }),
      headers: mutationHeaders,
    },
    responses: {
      200: crmCustomerTagsSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/crm/tags',
    summary: 'One page of the tags, by name, continued by cursor',
    permission: 'crm:read',
    request: { query: crmTagQuerySchema },
    responses: {
      200: crmTagPageSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/crm/tags',
    summary: 'Create a tag with a unique slug (audited)',
    permission: 'crm:write',
    request: { headers: mutationHeaders, body: crmTagCreateSchema },
    responses: {
      201: crmTagSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/admin/crm/tags/:id',
    summary:
      'Rename, describe or retire a tag; its slug never changes (audited)',
    permission: 'crm:write',
    request: {
      params: pricingParams,
      headers: mutationHeaders,
      body: crmTagPatchSchema,
    },
    responses: {
      200: crmTagSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 087 T0.2: a tag is retired and a note stays, never erased.
  ...[
    '/v1/admin/crm/tags/:id',
    '/v1/admin/crm/customers/:id/notes/:note_id',
  ].map((path): RouteContract => ({
    method: 'DELETE',
    path,
    summary: 'Refused: a tag is retired and a note stays, never erased',
    permission: 'public',
    request: {},
    responses: { 405: problemSchema },
  })),
  // FC 088 F1: e-mail campaigns. Reading needs campaigns:read, writing campaigns:write.
  {
    method: 'GET',
    path: '/v1/admin/campaigns',
    summary:
      'One page of the e-mail campaigns, newest first, continued by cursor',
    permission: 'campaigns:read',
    request: { query: campaignQuerySchema },
    responses: {
      200: campaignPageSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/campaigns/deliverability',
    summary:
      'Live SPF, DKIM and DMARC diagnosis of the sending domain; ready only when all three are ok',
    permission: 'campaigns:read',
    request: {},
    responses: { 200: deliverabilitySchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/admin/campaigns/audience-preview',
    summary:
      'How many opted-in customers a tag and a segment reach now, counted up to one past 500',
    permission: 'campaigns:read',
    request: { body: audiencePreviewSchema },
    responses: {
      200: audiencePreviewResultSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/campaigns',
    summary:
      'Create a bilingual campaign draft; its button may only lead inside https://yekora.mx/ (audited)',
    permission: 'campaigns:write',
    request: { headers: mutationHeaders, body: campaignCreateSchema },
    responses: {
      201: campaignSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/campaigns/:id/launch',
    summary:
      'Queue a draft for its 1 to 500 opted-in recipients within the daily mail quota (audited)',
    permission: 'campaigns:write',
    request: { params: pricingParams, headers: mutationHeaders },
    responses: {
      200: campaignSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'POST',
    path: '/v1/admin/campaigns/:id/cancel',
    summary:
      'Cancel a draft or a campaign being sent; what is still queued is not sent (audited)',
    permission: 'campaigns:write',
    request: { params: pricingParams, headers: mutationHeaders },
    responses: {
      200: campaignSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'DELETE',
    path: '/v1/admin/campaigns/:id',
    summary: 'Refused: a campaign is cancelled, never erased',
    permission: 'public',
    request: {},
    responses: { 405: problemSchema },
  },
  {
    method: 'POST',
    path: '/v1/campaigns/unsubscribe',
    summary:
      'One-click unsubscribe from marketing e-mail (RFC 8058) with the signed token of the mail, from the query, a form or JSON (30/min per IP)',
    permission: 'public',
    request: { query: z.object({ token: z.string().optional() }) },
    responses: {
      200: unsubscribeResultSchema,
      400: problemSchema,
      429: problemSchema,
      503: problemSchema,
    },
  },
  {
    method: 'POST',
    path: '/v1/stock-alerts/unsubscribe',
    summary:
      'One-click unsubscribe from back-in-stock alerts (RFC 8058) with the signed token of the mail, from the query, a form or JSON (30/min per IP)',
    permission: 'public',
    request: { query: z.object({ token: z.string().optional() }) },
    responses: {
      200: stockAlertsUnsubscribedSchema,
      400: problemSchema,
      429: problemSchema,
      503: problemSchema,
    },
  },
  // FC 061 F1: the shipping console. Every write needs shipping:manage and an Idempotency-Key.
  {
    method: 'GET',
    path: '/v1/admin/shipping',
    summary:
      'The shipping configuration, its catalogs and the rate of each of the 32 states',
    permission: 'shipping:manage',
    request: {},
    responses: { 200: shippingAdminViewSchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'PUT',
    path: '/v1/admin/shipping/config',
    summary: 'Sets the active strategy and free shipping (audited)',
    permission: 'shipping:manage',
    request: { headers: mutationHeaders, body: shippingConfigRequestSchema },
    responses: {
      200: shippingAdminViewSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PUT',
    path: '/v1/admin/shipping/rules',
    summary:
      'Replaces the ZONE_RATE rate of the 32 states atomically (audited)',
    permission: 'shipping:manage',
    request: { headers: mutationHeaders, body: shippingRulesRequestSchema },
    responses: {
      200: shippingAdminViewSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 110 F0: the brackets of chargeable weight (CHARGEABLE_WEIGHT), validated by T1.1.
  {
    method: 'PUT',
    path: '/v1/admin/shipping/weight-rules',
    summary:
      'Replaces the CHARGEABLE_WEIGHT brackets atomically, from 0 g and contiguous (audited)',
    permission: 'shipping:manage',
    request: {
      headers: mutationHeaders,
      body: shippingWeightRulesRequestSchema,
    },
    responses: {
      200: shippingAdminViewSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 127 F0: the stores. Every role of the staff may read its own; the owner and the
  // administrators edit them.
  {
    method: 'GET',
    path: '/v1/admin/locations',
    summary:
      'The stores the actor may see: all of them for the owner and the administrators, their own for the rest',
    permission: 'inventory:read',
    request: {},
    responses: { 200: locationListSchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'GET',
    path: '/v1/admin/locations/directory',
    summary: 'The active stores by id, code and name, for anyone of the staff',
    permission: 'inventory:read',
    request: {},
    responses: { 200: locationDirectorySchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/admin/locations',
    summary: 'Creates a store, inactive (audited)',
    permission: 'locations:manage',
    request: { headers: mutationHeaders, body: locationCreateRequestSchema },
    responses: {
      201: locationSchema,
      400: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'PATCH',
    path: '/v1/admin/locations/:id',
    summary:
      'Renames a store, switches it on or off or makes it the one the online store sells from (audited)',
    permission: 'locations:manage',
    request: {
      params: idParams,
      headers: mutationHeaders,
      body: locationUpdateRequestSchema,
    },
    responses: {
      200: locationSchema,
      400: problemSchema,
      404: problemSchema,
      409: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 029 F2: the catalog backoffice. Every write needs catalog:write and an Idempotency-Key.
  {
    method: 'POST',
    path: '/v1/admin/catalog/media',
    summary:
      'Upload one cropped image (raw WebP, JPEG or PNG bytes), stored once per SHA-256',
    permission: 'catalog:write',
    request: { headers: mutationHeaders, rawBody: true },
    responses: {
      201: mediaUploadedSchema,
      400: problemSchema,
      409: problemSchema,
      413: problemSchema,
      415: problemSchema,
      422: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  // FC 115: two reads of a supplier's link. They store nothing, so they take no Idempotency-Key.
  {
    method: 'POST',
    path: '/v1/admin/catalog/media/supplier-photos',
    summary:
      'The photos a link offers: itself when it is an image, or those of a Shopify product',
    permission: 'catalog:write',
    request: { body: supplierPhotosRequestSchema },
    responses: { 200: supplierPhotosResponseSchema, ...SUPPLIER_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/admin/catalog/media/fetch-supplier',
    summary: 'One photo of a supplier, to crop it; nothing is stored',
    permission: 'catalog:write',
    request: { body: supplierMediaFetchSchema },
    responses: { 200: binarySchema, ...SUPPLIER_REFUSALS },
    binary: SAFE_IMAGE_TYPES,
  },
  {
    method: 'DELETE',
    path: '/v1/admin/catalog/*',
    summary:
      'Refused: nothing in the catalog is deleted; retiring is is_active = 0',
    permission: 'catalog:write',
    request: {},
    responses: { 405: problemSchema, ...SIGNED_IN_REFUSALS },
  },
  catalogRead(
    '/v1/admin/catalog/brands',
    'Every brand, active or not',
    brandSchema
  ),
  catalogRead(
    '/v1/admin/catalog/facets',
    'Every facet group with its values, active or not',
    facetGroupSchema
  ),
  catalogWrite('POST', '/v1/admin/catalog/brands', 'Create a brand', {
    body: brandCreate,
    answer: brandSchema,
  }),
  catalogWrite(
    'PATCH',
    '/v1/admin/catalog/brands/:id',
    'Edit or retire a brand (isActive: false)',
    { params: idParams, body: brandPatch, answer: brandSchema }
  ),
  catalogWrite(
    'POST',
    '/v1/admin/catalog/facet-groups',
    'Create a facet group',
    {
      body: facetGroupCreate,
      answer: facetGroupSchema,
    }
  ),
  catalogWrite(
    'PATCH',
    '/v1/admin/catalog/facet-groups/:id',
    'Edit or retire a facet group; its role and its document are judged when they change',
    {
      params: idParams,
      body: facetGroupPatch,
      answer: facetGroupSchema,
      counted: true,
    }
  ),
  catalogWrite(
    'POST',
    '/v1/admin/catalog/facet-groups/:id/values',
    'Add a value to a facet group',
    { params: idParams, body: facetValueCreate, answer: facetValueSchema }
  ),
  catalogWrite(
    'PATCH',
    '/v1/admin/catalog/facet-values/:id',
    'Relabel, reorder, retire or bring back a facet value',
    {
      params: idParams,
      body: facetValuePatch,
      answer: facetValueSchema,
      counted: true,
    }
  ),
  catalogRead(
    '/v1/admin/catalog/product-types',
    'Every product type with the properties it asks for, active or not',
    productTypeSchema
  ),
  catalogWrite(
    'POST',
    '/v1/admin/catalog/product-types',
    'Create a product type with the properties it asks for',
    { body: productTypeCreate, answer: productTypeSchema, references: true }
  ),
  catalogWrite(
    'PATCH',
    '/v1/admin/catalog/product-types/:id',
    'Edit or retire a product type; its slug is fixed; a list of properties replaces its own',
    {
      params: idParams,
      body: productTypePatch,
      answer: productTypeSchema,
      references: true,
    }
  ),
  {
    method: 'GET',
    path: '/v1/admin/catalog/products',
    summary: 'One page of every product, active or not, by Spanish name',
    permission: 'catalog:write',
    request: { query: productListQuery },
    responses: {
      200: adminProductPageSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  {
    method: 'GET',
    path: '/v1/admin/catalog/products/:id',
    summary: 'One product with its facet values and gallery, active or not',
    permission: 'catalog:write',
    request: { params: idParams },
    responses: {
      200: adminProductSchema,
      400: problemSchema,
      404: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  catalogWrite(
    'POST',
    '/v1/admin/catalog/products',
    'Create a product with its property values (FC 048: no level)',
    { body: productCreate, answer: adminProductSchema, references: true }
  ),
  catalogWrite(
    'PATCH',
    '/v1/admin/catalog/products/:id',
    'Edit or retire a product; SKU and slug are fixed; a list of property values replaces its own',
    {
      params: idParams,
      body: productPatch,
      answer: adminProductSchema,
      family: true,
    }
  ),
  catalogWrite(
    'PATCH',
    '/v1/admin/catalog/products/:id/media',
    'Replace the gallery in order (first is primary); images that leave are retired',
    {
      params: idParams,
      body: galleryPatch,
      answer: adminProductSchema,
      references: true,
    }
  ),
  // FC 148: families of products told apart by size or color, each one a product with its own SKU.
  {
    method: 'GET',
    path: '/v1/admin/catalog/families',
    summary:
      'One page of every family with its variants, active or not, by Spanish name',
    permission: 'catalog:write',
    request: { query: familyListQuery },
    responses: {
      200: adminFamilyPageSchema,
      400: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
  catalogWrite(
    'POST',
    '/v1/admin/catalog/families',
    'Create a family with its 1 to 100 variants and its photos, all or nothing',
    { body: familyCreate, answer: adminFamilySchema, family: true }
  ),
  catalogWrite(
    'PATCH',
    '/v1/admin/catalog/families/:id',
    'Edit or retire a family and copy it to its variants; slug, type and axes are fixed',
    {
      params: idParams,
      body: familyPatch,
      answer: adminFamilySchema,
      family: true,
    }
  ),
  catalogWrite(
    'POST',
    '/v1/admin/catalog/families/:id/variants',
    'Add variants to a family, with the photos of any new color',
    {
      params: idParams,
      body: familyVariantsCreate,
      answer: adminFamilySchema,
      family: true,
    }
  ),
  catalogWrite(
    'POST',
    '/v1/admin/catalog/families/merge',
    'Join loose products into a family, new or not; answers the redirects it will publish',
    { body: familyMerge, answer: mergedFamilySchema, family: true }
  ),
  {
    method: 'GET',
    path: '/v1/admin/catalog/publish/status',
    summary:
      'The real state of the publication: changes waiting, under way, online or failed (FC 116 T2.2)',
    permission: 'catalog:write',
    request: {},
    responses: { 200: publishStatusSchema, ...SIGNED_IN_REFUSALS },
  },
  {
    method: 'POST',
    path: '/v1/admin/catalog/publish',
    summary:
      'Rebuild the store: dispatch deploy.yml on main, through every gate (FC 029 T2.5)',
    permission: 'catalog:write',
    request: { headers: mutationHeaders },
    responses: {
      202: publishRequestedSchema,
      400: problemSchema,
      409: problemSchema,
      502: problemSchema,
      ...SIGNED_IN_REFUSALS,
    },
  },
];
