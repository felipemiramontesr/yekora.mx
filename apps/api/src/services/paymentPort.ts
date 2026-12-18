/**
 * Port of the payment processors (FC 012 F1, ADR 0009). The checkout core talks to Stripe and
 * Mercado Pago only through this contract, so orders, amounts and states live in Yekora and a
 * processor only collects the money on its hosted page (PCI DSS SAQ A).
 *
 * Adapters call fixed canonical hosts with `fetch` (no SDK, OWASP A10). Every amount is MXN
 * cents with VAT included and comes from the server's quote, never from the browser. The
 * processor's own expiry is always at least 30 minutes before the order's `expires_at`, so a
 * late payment is impossible by construction (FC 012 T2).
 *
 * @module
 */

/** Payment methods the buyer chooses in Yekora's checkout (`payment_methods.code`, 112_AN). */
export type PaymentMethodCode =
  'CARD' | 'OXXO' | 'SPEI' | 'MERCADO_PAGO_BALANCE';

/** Margin between the processor's expiry and the order's (FC 012 T2: 1 800 s). */
const REMOTE_EXPIRY_MARGIN_MS = 30 * 60 * 1000;

/** What a hosted payment session is created for. */
export interface SessionRequest {
  /** Yekora's order number, sent as the processor's external reference. */
  orderNumber: string;
  /** The single method this session accepts. */
  method: PaymentMethodCode;
  /** Order total, MXN cents with VAT included. */
  totalMxnCents: number;
  /** Text the hosted page shows for the charge. */
  description: string;
  /** When the order's stock reservation ends. */
  expiresAt: Date;
  /** Current time (injected so the expiry math is testable). */
  now: Date;
  /** Where the processor returns the buyer after paying. */
  successUrl: string;
  /** Where the processor returns the buyer after cancelling. */
  cancelUrl: string;
  /** Webhook endpoint of this processor in Yekora's API. */
  notificationUrl: string;
  /**
   * FC 060 T1.1: the processor's customer of the signed-in buyer paying by card. The hosted page
   * then recognises the buyer and offers the card they keep, whether or not they keep a new one.
   * Only Stripe's CARD uses it.
   */
  customerId?: string;
  /**
   * FC 060 T2.2: the buyer asked to keep the card they pay with. The hosted page then saves it to
   * the customer to be offered again (`allow_redisplay = always`). Needs {@link customerId}.
   */
  saveCard?: boolean;
}

/** A hosted session ready for the buyer. */
export interface CreatedSession {
  /** The processor's id of the session or preference (`orders.processor_reference`). */
  reference: string;
  /** Hosted page to send the buyer to (validated host before navigating). */
  redirectUrl: string;
  /** Latest moment the processor can still accept the payment. */
  remoteExpiresAt: Date;
}

/** A webhook whose signature was verified over the raw bytes. */
export interface VerifiedEvent {
  /** The processor's event id: idempotency key with the processor id. */
  eventId: string;
  /** The processor's event type. */
  type: string;
  /** The id to reconcile against the processor (session or payment id), when present. */
  resourceId: string | null;
}

/** What the processor says about a payment, read back from its API (reconciliation). */
export interface PaymentStatus {
  /** True only when the processor reports it as paid. */
  paid: boolean;
  /** Amount the processor holds, MXN cents; null when it reports none. */
  amountMxnCents: number | null;
  /** Currency as the processor reports it, upper case. */
  currency: string | null;
  /** External reference: must equal the order number. */
  orderNumber: string | null;
  /** The processor's raw status word, kept for the event record. */
  processorStatus: string;
}

/** What the processor says about a refunded charge, read back from its API (FC 069). */
export interface RefundStatus {
  /** The hosted session that took the payment: `orders.payment_resource_id`. */
  sessionId: string;
  /** Its external reference: must equal the order number. */
  orderNumber: string | null;
  /** What was charged, MXN cents. */
  amountMxnCents: number;
  /** What has been refunded so far, MXN cents: all of it only for a full refund. */
  refundedMxnCents: number;
  /** Currency as the processor reports it, upper case. */
  currency: string | null;
  /** The ids of the refunds of the charge (FC 071): the ones a return of ours made are linked by them. */
  refundIds: readonly string[];
}

/** A refund the store asks the processor to make (FC 071). */
export interface RefundRequest {
  /** The hosted session that took the payment: `orders.payment_resource_id`. */
  paymentResourceId: string;
  /** What goes back, MXN cents; never more than what was charged. */
  amountMxnCents: number;
  /** Same key, same refund: a retry never refunds twice. */
  idempotencyKey: string;
}

/**
 * What the processor did when the buyer cancelled a pending order (FC 086 T1.1b):
 * - `CANCELLED`: nothing can be paid any more (the session or voucher is closed or had expired);
 * - `ALREADY_PAID`: the money was taken, so the order must not be cancelled;
 * - `CANNOT_CANCEL`: the processor refused to close it, or its state is one we do not cancel blind.
 */
export type CancelOutcome = 'CANCELLED' | 'ALREADY_PAID' | 'CANNOT_CANCEL';

/** Headers and query of an incoming webhook, as the route received them. */
export interface WebhookInput {
  /** Exact request body bytes; signatures are computed over these. */
  rawBody: Buffer;
  /** Request headers, lower-case names. */
  headers: Readonly<Record<string, string | string[] | undefined>>;
  /** Query-string values. */
  query: Readonly<Record<string, string | undefined>>;
  /** Current time (signature freshness). */
  now: Date;
}

/** One payment processor. */
export interface PaymentProcessorPort {
  /**
   * Creates a hosted session for one order and one method.
   *
   * @param request - Order, method, amount and expiry.
   * @returns The session, or rejects with {@link PaymentProcessorError}.
   */
  createSession(request: SessionRequest): Promise<CreatedSession>;
  /**
   * Verifies a webhook signature over its raw bytes in constant time.
   *
   * @param input - Raw body, headers, query and current time.
   * @returns The verified event, or null when the signature does not hold.
   */
  verifyWebhook(input: WebhookInput): VerifiedEvent | null;
  /**
   * Reads a payment back from the processor (never trusts the webhook body alone).
   *
   * @param resourceId - Session or payment id from the verified event.
   */
  fetchPayment(resourceId: string): Promise<PaymentStatus>;
  /**
   * Reads a refunded charge back from the processor and finds the session that took the payment
   * (FC 069). Only a processor whose refunds reach the webhook implements it.
   *
   * @param chargeId - Charge id from the verified event.
   * @returns What was charged and refunded and the session, or null when the charge has no
   *   payment intent or no session of ours.
   */
  fetchRefund?(chargeId: string): Promise<RefundStatus | null>;
  /**
   * Refunds part or all of a payment (FC 071). Only a processor whose refunds the store can make
   * through its API implements it; Mercado Pago refunds are made by hand.
   *
   * @param request - The payment, the amount and the idempotency key.
   * @returns The processor's id of the refund, or rejects with {@link PaymentProcessorError}.
   */
  createRefund?(request: RefundRequest): Promise<{ refundId: string }>;
  /**
   * Reads how much of a payment the processor has already refunded, whoever made the refunds
   * (FC 071 T2.2): the cap of a new refund counts what was refunded outside the store too.
   *
   * @param paymentResourceId - The hosted session that took the payment.
   * @returns MXN cents refunded so far, or rejects with {@link PaymentProcessorError}.
   */
  fetchRefundedTotal?(paymentResourceId: string): Promise<number>;
  /**
   * Closes the charge of a pending order before the store cancels it (FC 086, option A), so the
   * buyer can no longer pay what they cancelled. A processor without it cannot close a charge, and
   * the order is not cancelled.
   *
   * @param reference - `orders.processor_reference`: Stripe's session or Mercado Pago's preference.
   * @param orderNumber - The order's number, the processor's external reference.
   * @returns What the processor did; rejects with {@link PaymentProcessorError} when it cannot be
   *   reached or answers with a server error, and then nothing is known to be closed.
   */
  cancelSession?(
    reference: string,
    orderNumber: string
  ): Promise<CancelOutcome>;
  /**
   * Asks the processor, with a read-only call, whether it can be reached and still accepts the
   * credentials (FC 070 T2.2). It charges nothing, writes nothing and reveals no secret.
   *
   * @returns True only when the processor answered successfully; false for any failure.
   */
  ping(): Promise<boolean>;
}

/**
 * What a failed processor call said, cut down to tokens that are safe to keep and show (FC 109
 * T2.1): the HTTP status, or null when no answer came, and the processor's own error type, code
 * and parameter. Never its free-text message, a key, a token or card data.
 */
export interface ProcessorErrorDetail {
  /** HTTP status of the answer; null when the processor did not answer (network, timeout). */
  readonly httpStatus: number | null;
  /** The processor's error type, such as `invalid_request_error`. */
  readonly type: string | null;
  /** The processor's error code, such as `resource_missing`. */
  readonly code: string | null;
  /** The parameter the processor objected to. */
  readonly param: string | null;
}

/**
 * The `type` of a {@link ProcessorErrorDetail} when the call got no answer at all (network down,
 * timeout, abort): it is ours, not the processor's, and tells T1.1 that A is false (FC 109).
 */
export const NO_ANSWER_TYPE = 'network_error';

/** The only shape a processor token may have to be kept: letters, digits, `_`, `.` and `-`. */
const SAFE_TOKEN = /^[a-z0-9_.-]{1,64}$/i;

/**
 * Keeps a processor's error token only when it is a short word of the safe alphabet (FC 109
 * T2.1), so a message, a key or anything with spaces or symbols never reaches a log or a screen.
 *
 * @param value - The token as the processor sent it.
 * @returns The token, or null when it is missing or not safe.
 */
export function sanitizeProcessorToken(value: unknown): string | null {
  return typeof value === 'string' && SAFE_TOKEN.test(value) ? value : null;
}

/** A processor call that failed; the message never carries secrets or payer data. */
export class PaymentProcessorError extends Error {
  /**
   * @param message - Safe description (processor and HTTP status at most).
   * @param status - HTTP status the processor answered, when it did.
   * @param detail - The sanitized tokens of the processor's answer, when the call reached it or
   *   failed on the way (FC 109).
   */
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly detail: ProcessorErrorDetail | null = null
  ) {
    super(message);
    this.name = 'PaymentProcessorError';
  }
}

/**
 * Latest expiry the processor may get: the order's `expires_at` minus the 30-minute margin.
 *
 * @param expiresAt - The order's reservation end.
 */
export function remoteDeadline(expiresAt: Date): Date {
  return new Date(expiresAt.getTime() - REMOTE_EXPIRY_MARGIN_MS);
}

/**
 * Runs the call that closes a charge (FC 086 T1.1b K). A refusal of the request (4xx: the session
 * is no longer open, the voucher was paid a moment ago, the payment cannot be cancelled) means it could not be closed; a server
 * error or no answer is left to reject, since then nothing is known.
 *
 * @param close - The closing call.
 * @returns `CANCELLED` when it went through, `CANNOT_CANCEL` when the processor refused it.
 */
export async function closing(
  close: () => Promise<unknown>
): Promise<CancelOutcome> {
  try {
    await close();
    return 'CANCELLED';
  } catch (error) {
    const refused =
      error instanceof PaymentProcessorError &&
      error.status !== null &&
      error.status < 500;
    if (refused) return 'CANNOT_CANCEL';
    throw error;
  }
}
