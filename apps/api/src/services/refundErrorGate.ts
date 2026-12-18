/**
 * Why a refund call to the processor failed (FC 109 T1.1, K-112): the board has to tell an
 * operator whether the processor refused for missing permissions, did not answer, or refused for
 * another reason, so the next step is clear without opening the processor's dashboard.
 *
 * Lean mirror: `ProcessorRefused` in
 * `protocols/formal/109_FC_Observabilidad_Reembolso_Stripe_y_Correcciones_k91_r4_K112.lean`.
 *
 * @module
 */
import type { ProcessorErrorDetail } from './paymentPort';

/** The three answers of a failed refund call, as the routes name them. */
export type RefundFailureCode =
  | 'REFUND_PROCESSOR_PERMISSION_DENIED'
  | 'REFUND_PROCESSOR_UNAVAILABLE'
  | 'REFUND_PROCESSOR_ERROR';

/** HTTP statuses that mean the key cannot do this: unauthenticated, or a restricted key without the permission. */
const PERMISSION_STATUSES: ReadonlySet<number> = new Set([401, 403]);
/** Error codes of the processor that mean the same. */
const PERMISSION_CODES: ReadonlySet<string> = new Set([
  'permission_error',
  'api_key_expired',
]);
/** First status of the processor's own failures. */
const SERVER_ERROR = 500;

/**
 * T1.1 · RefundProcessorRefusedGate(A, P, S). A: the processor answered over HTTP. P: the answer
 * is a refusal of the key (401, 403, `authentication_error`, `permission_error` or
 * `api_key_expired`). S: the answer is a 5xx. ProcessorRefused ⟺ A ∧ ¬P ∧ ¬S.
 *
 * @param answered - A.
 * @param permission - P.
 * @param serverError - S.
 * @returns True only when the processor answered with a refusal that is neither the key nor its own failure.
 */
function processorRefused(
  answered: boolean,
  permission: boolean,
  serverError: boolean
): boolean {
  return answered && !permission && !serverError;
}

/**
 * Classifies a failed refund call by T1.1: the key's permissions, no answer (or a 5xx), or any
 * other refusal. P and S are read from the detail whatever A is; without an answer (¬A) every row
 * is «unavailable», as the table says.
 *
 * @param detail - The sanitized detail of the failure, or null when the error carried none.
 * @param timeoutOrNetwork - True when the call got no answer (network down, timeout, abort).
 * @returns The code the route answers with.
 */
export function classifyRefundProcessorFailure(
  detail: ProcessorErrorDetail | null,
  timeoutOrNetwork: boolean
): RefundFailureCode {
  const status = detail?.httpStatus ?? null;
  const answered = !timeoutOrNetwork && status !== null;
  const permission =
    (status !== null && PERMISSION_STATUSES.has(status)) ||
    detail?.type === 'authentication_error' ||
    PERMISSION_CODES.has(detail?.code ?? '');
  const serverError = status !== null && status >= SERVER_ERROR;
  if (answered && permission) return 'REFUND_PROCESSOR_PERMISSION_DENIED';
  return processorRefused(answered, permission, serverError)
    ? 'REFUND_PROCESSOR_ERROR'
    : 'REFUND_PROCESSOR_UNAVAILABLE';
}
