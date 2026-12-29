/**
 * The gates of the returns: whether a line of an order may be returned (FC 071 T0.2 and T1.1) and
 * whether a refund may be confirmed (T1.2); and, since FC 126, by which way a counter sale is paid
 * back (its T1.1) and when cash may replace a cancelled card (its T1.3). FC 142 says which lines
 * come back by their product, the reason and the channel (its T1.1).
 *
 * The gate answers with the first thing that fails, in the order of the table: the order is not the
 * buyer's, it was not delivered, the window of 30 natural days since the delivery is over, the
 * line may not come back for that reason and channel, or the units asked are not the ones that can
 * still come back. Everything else is decided elsewhere.
 *
 * @module
 */
import {
  RETURN_WINDOW_DAYS,
  signedReceiptFolioOf,
} from '../../../../lib/account/returnRules';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The rows of T1.1 as the machine names them. */
export type EligibilityCode =
  | 'RETURN_ELIGIBLE_OK'
  | 'DATA_DOMAIN_FORBIDDEN'
  | 'ORDER_NOT_DELIVERED_REJECT'
  | 'WINDOW_EXPIRED_REJECT'
  | 'PRODUCT_NON_RETURNABLE_REJECT'
  | 'INVALID_QUANTITY_REJECT';

/** The five inputs of T1.1: O, D, W, A, Q. */
interface EligibilityInputs {
  /** O: the order belongs to the account that asks. */
  owner: boolean;
  /** D: the order was delivered. */
  delivered: boolean;
  /** W: the request is inside the window. */
  withinWindow: boolean;
  /** A: the line may come back for this reason and channel ({@link isLineReturnable}). */
  allowsReturn: boolean;
  /** Q: the units asked do not exceed the ones bought and not yet returned. */
  validQuantity: boolean;
}

/**
 * T1.1 · ReturnEligibilityGate(O, D, W, A, Q).
 *
 * @param inputs - The five conditions.
 * @returns The row of the table that applies.
 */
export function decideReturnLine(inputs: EligibilityInputs): EligibilityCode {
  if (!inputs.owner) return 'DATA_DOMAIN_FORBIDDEN';
  if (!inputs.delivered) return 'ORDER_NOT_DELIVERED_REJECT';
  if (!inputs.withinWindow) return 'WINDOW_EXPIRED_REJECT';
  if (!inputs.allowsReturn) return 'PRODUCT_NON_RETURNABLE_REJECT';
  return inputs.validQuantity
    ? 'RETURN_ELIGIBLE_OK'
    : 'INVALID_QUANTITY_REJECT';
}

/**
 * Whether `now` is still inside the window of an order delivered at `deliveredAt`: the delivery
 * moment plus 30 natural days, inclusive (T0.2).
 *
 * @param deliveredAt - `orders.delivered_at`, or null when the order was not delivered.
 * @param now - Current time.
 * @returns False without a delivery, or when the window is over.
 */
export function withinReturnWindow(
  deliveredAt: Date | null,
  now: Date
): boolean {
  return (
    deliveredAt !== null &&
    now.getTime() <=
      new Date(deliveredAt).getTime() + RETURN_WINDOW_DAYS * DAY_MS
  );
}

/** The rows of T1.2 as the machine names them. */
export type ConfirmationCode =
  | 'REFUND_CONFIRMED_EXECUTE'
  | 'RETURN_NOT_PREPARED_REJECT'
  | 'UNAUTHORIZED_CONFIRMER_REJECT'
  | 'DUAL_CONTROL_VIOLATION_REJECT'
  | 'INVALID_REFUND_AMOUNT_REJECT';

/**
 * T1.2 · DualControlRefundConfirmationGate(P, C, D, M).
 *
 * @param inputs - P: the request was prepared; C: the confirmer holds the permission with the second
 *   factor; D (as `samePerson`): the confirmer is the preparer; M: the amount is within the balance.
 * @returns The row of the table that applies.
 */
export function decideConfirmation(inputs: {
  prepared: boolean;
  authorized: boolean;
  samePerson: boolean;
  amountOk: boolean;
}): ConfirmationCode {
  if (!inputs.prepared) return 'RETURN_NOT_PREPARED_REJECT';
  if (!inputs.authorized) return 'UNAUTHORIZED_CONFIRMER_REJECT';
  if (inputs.samePerson) return 'DUAL_CONTROL_VIOLATION_REJECT';
  return inputs.amountOk
    ? 'REFUND_CONFIRMED_EXECUTE'
    : 'INVALID_REFUND_AMOUNT_REJECT';
}

/** How a counter sale is paid back: cash from the drawer, or the terminal (FC 076). */
export type RefundMethod = 'CASH' | 'TERMINAL';

/** `payment_methods.code` of a sale charged on the bank terminal of the counter. */
const TERMINAL_SALE = 'POS_CARD_MANUAL';

/**
 * Whether an order was charged on the counter's terminal. The bank refunds such a charge whole and
 * through the same card, so its return is always of the full sale (FC 126 D10).
 *
 * @param methodCode - `payment_methods.code` of the order, or null without one.
 * @returns True for a terminal sale.
 */
export function isTerminalSale(methodCode: string | null | undefined): boolean {
  return methodCode === TERMINAL_SALE;
}

/**
 * The only way a counter sale may be paid back: the one it was paid with (FC 126 D9). The server
 * derives it from the order, so the cashier never chooses.
 *
 * @param methodCode - `payment_methods.code` of the order, or null without one.
 * @returns The way, or null when the order is not of the counter.
 */
export function counterMethodOf(
  methodCode: string | null | undefined
): RefundMethod | null {
  if (isTerminalSale(methodCode)) return 'TERMINAL';
  return methodCode === 'POS_CASH' ? 'CASH' : null;
}

/**
 * FC 126 T1.1 · CounterRefundMethodAllowed(M, F).
 *
 * @param inputs - M: the way asked is the one derived from the order; F: a terminal sale is given
 *   back whole (always true for any other sale).
 * @returns The row of the table that applies.
 */
export function decideCounterRefund(inputs: {
  methodMatches: boolean;
  fullSale: boolean;
}):
  | 'COUNTER_REFUND_METHOD_ALLOWED'
  | 'REFUND_METHOD_MISMATCH'
  | 'TERMINAL_PARTIAL_RETURN_FORBIDDEN' {
  if (!inputs.methodMatches) return 'REFUND_METHOD_MISMATCH';
  return inputs.fullSale
    ? 'COUNTER_REFUND_METHOD_ALLOWED'
    : 'TERMINAL_PARTIAL_RETURN_FORBIDDEN';
}

/** What a refund in cash for a cancelled card must prove (FC 126 T1.3 P). */
export interface CancelledCardProof {
  /** The reference of the refund the terminal refused first. */
  terminalRejectionRef: string;
  /** Why the exception is made. */
  exceptionReason: string;
  /** The folio of the paper receipt the client signed. */
  signedReceiptFolio: string;
}

/**
 * Whether the proof of an exception is complete (FC 126 T1.3 P): the refusal of the terminal
 * (3 to 128 characters), the reason (10 to 300) and the folio of this very return.
 *
 * @param proof - What the confirmer sent.
 * @param orderNumber - `orders.order_number`.
 * @param returnId - `order_returns.id`.
 * @returns True when nothing is missing.
 */
export function isProofComplete(
  proof: CancelledCardProof,
  orderNumber: string,
  returnId: number
): boolean {
  const rejection = proof.terminalRejectionRef.length;
  const reason = proof.exceptionReason.length;
  return (
    rejection >= 3 &&
    rejection <= 128 &&
    reason >= 10 &&
    reason <= 300 &&
    proof.signedReceiptFolio === signedReceiptFolioOf(orderNumber, returnId)
  );
}

/**
 * FC 126 T1.3 · CancelledCardExceptionAllowed(E, A, D, P): cash instead of the card of a terminal
 * sale. Switched off unless the bank authorizes it in writing, so E is asked first.
 *
 * @param inputs - E: the exception is switched on; A: the session holds
 *   `returns:override_cancelled_card` with its second factor; D (as `samePerson`): the confirmer is
 *   the preparer; P: the proof is complete.
 * @returns The row of the table that applies.
 */
export function decideCancelledCard(inputs: {
  enabled: boolean;
  authorized: boolean;
  samePerson: boolean;
  proven: boolean;
}):
  | 'CANCELLED_CARD_CASH_ALLOWED'
  | 'TERMINAL_EXCEPTION_DISABLED'
  | 'EXCEPTION_PERMISSION_FORBIDDEN'
  | 'DUAL_CONTROL_VIOLATION_REJECT'
  | 'EXCEPTION_PROOF_REQUIRED' {
  if (!inputs.enabled) return 'TERMINAL_EXCEPTION_DISABLED';
  if (!inputs.authorized) return 'EXCEPTION_PERMISSION_FORBIDDEN';
  if (inputs.samePerson) return 'DUAL_CONTROL_VIOLATION_REJECT';
  return inputs.proven
    ? 'CANCELLED_CARD_CASH_ALLOWED'
    : 'EXCEPTION_PROOF_REQUIRED';
}

/** What decides whether a line may come back inside the window: A, L, O and V of FC 142 T1.1. */
interface LineTerms {
  /** A: the line allowed returns when it was bought; false for a final sale. */
  allowsReturn: boolean;
  /** Why it comes back; L is a defect or a product not as described. */
  reason: string;
  /** O: the order was bought online, not at the counter. */
  onlineChannel: boolean;
  /** V: the five business days since the delivery are not over. */
  withinRevocation: boolean;
}

/**
 * FC 142 T1.1 · A ∨ L ∨ (O ∧ V), inside the window W that {@link decideReturnLine} judges first. A
 * defective or wrong product always comes back, in every channel (LFPC arts. 82 and 92); a final
 * sale comes back for a change of mind only when bought online and within five business days (LFPC
 * art. 56).
 *
 * @param terms - The four conditions.
 * @returns True when the line may be part of the return.
 */
export function isLineReturnable(terms: LineTerms): boolean {
  return (
    terms.allowsReturn ||
    terms.reason === 'DEFECT' ||
    terms.reason === 'NOT_AS_DESCRIBED' ||
    (terms.onlineChannel && terms.withinRevocation)
  );
}
