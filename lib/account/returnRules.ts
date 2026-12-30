/**
 * What the returns screens decide before they ask the API (FC 073, K-80 second part): whether the
 * buyer's order page offers «Solicitar devolución» (T1.1, T2.4) and which step of the board an
 * operator is offered on a request (T1.2a, T1.2b). Since FC 145, also what the counter may choose of an
 * order it looked up. The screens only explain: the API (FC 071)
 * decides every rule again and its refusal is the one that counts, so a stale page can never
 * return what the rules forbid.
 *
 * @module
 */
import type { OrderDetail } from './orderTypes';
import type { CounterReturnOrder, ReturnView } from './returnTypes';

/**
 * The window to return what was delivered, in natural days (FC 126 D8). The only copy: the API, the
 * receipt of the counter and the structured data of the site all read it from here.
 */
export const RETURN_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the window of an order delivered at `deliveredAt` closes: the delivery moment plus 30
 * natural days.
 *
 * @param deliveredAt - `deliveredAt` of the order, ISO 8601.
 * @returns The last moment a return may still be asked.
 */
export function returnWindowEndsAt(deliveredAt: string): Date {
  return new Date(
    new Date(deliveredAt).getTime() + RETURN_WINDOW_DAYS * DAY_MS
  );
}

/**
 * Whether `now` is still inside the window of an order delivered at `deliveredAt`: the delivery
 * moment plus 30 natural days, inclusive (T2.4), the same rule `withinReturnWindow` applies in
 * the API.
 *
 * @param deliveredAt - `deliveredAt` of the order, ISO 8601, or null when it was not delivered.
 * @param now - Current time.
 * @returns False without a delivery, or when the window is over.
 */
export function withinReturnWindow(
  deliveredAt: string | null | undefined,
  now: Date
): boolean {
  return (
    typeof deliveredAt === 'string' &&
    now.getTime() <= returnWindowEndsAt(deliveredAt).getTime()
  );
}

/**
 * The business days the law gives to revoke a purchase made online, counted from the delivery
 * (LFPC art. 56). It covers final-sale products too: the law only excepts services (FC 142).
 */
export const REVOCATION_BUSINESS_DAYS = 5;

/** The holidays of LFT art. 74 that fall on the same date every year, as `month-day` (I, IV, V, VIII). */
const FIXED_HOLIDAYS: ReadonlySet<string> = new Set([
  '1-1',
  '5-1',
  '9-16',
  '12-25',
]);

/** The ones moved to a Monday: which Monday of which month (II, III, VI). */
const MONDAY_HOLIDAYS: Readonly<Record<number, number>> = { 2: 1, 3: 3, 11: 3 };

/** The first year whose October 1st is a holiday for the change of the presidency (VII). */
const FIRST_PRESIDENTIAL_YEAR = 2024;

/**
 * FC 142 T1.3 H: whether a date is a mandatory day of rest in Mexico (LFT art. 74, reform of
 * 2024-09-30). Every one follows from a rule, so there is no table to update each year. The day of
 * an ordinary election (IX) is a Sunday, which is never a business day anyway.
 *
 * @param year - Four-digit year.
 * @param month - Month, from 1 to 12.
 * @param day - Day of the month.
 * @returns True on a holiday, whatever the day of the week.
 */
function isMexicanHoliday(year: number, month: number, day: number): boolean {
  if (FIXED_HOLIDAYS.has(`${month}-${day}`)) return true;
  if (month === 10 && day === 1) {
    return (
      year >= FIRST_PRESIDENTIAL_YEAR &&
      (year - FIRST_PRESIDENTIAL_YEAR) % 6 === 0
    );
  }
  const isMonday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 1;
  return isMonday && MONDAY_HOLIDAYS[month] === Math.ceil(day / 7);
}

/** FC 142 T1.3: a day counts when it is neither a weekend nor a holiday. `day` is a UTC midnight. */
function isBusinessDay(day: Date): boolean {
  const weekday = day.getUTCDay();
  return (
    weekday !== 0 &&
    weekday !== 6 &&
    !isMexicanHoliday(
      day.getUTCFullYear(),
      day.getUTCMonth() + 1,
      day.getUTCDate()
    )
  );
}

/** Mexico City keeps UTC-6 all year since 2022, when it dropped daylight saving time. */
const MEXICO_CITY_BEHIND_MS = 6 * 60 * 60 * 1000;

/**
 * When the right to revoke an online purchase ends (FC 142, LFPC art. 56): the last millisecond,
 * in Mexico City, of the fifth business day after the day it was delivered. The delivery day does
 * not count. It takes between 5 and 11 natural days or more, so no fixed number can stand for it.
 *
 * @param deliveredAt - `deliveredAt` of the order, ISO 8601.
 * @returns The last moment the buyer may change their mind about a final sale bought online.
 */
export function revocationWindowEndsAt(deliveredAt: string): Date {
  // The calendar of Mexico City is walked as UTC midnights, so no clock can repeat or skip a day.
  const local = new Date(deliveredAt).getTime() - MEXICO_CITY_BEHIND_MS;
  let day = new Date(Math.floor(local / DAY_MS) * DAY_MS);
  let counted = 0;
  while (counted < REVOCATION_BUSINESS_DAYS) {
    day = new Date(day.getTime() + DAY_MS);
    if (isBusinessDay(day)) counted += 1;
  }
  return new Date(day.getTime() + DAY_MS - 1 + MEXICO_CITY_BEHIND_MS);
}

/**
 * FC 142 T1.1 V: whether `now` is still inside the five business days, inclusive.
 *
 * @param deliveredAt - `deliveredAt` of the order, ISO 8601, or null when it was not delivered.
 * @param now - Current time.
 * @returns False without a delivery, or when the right is over.
 */
export function withinRevocationWindow(
  deliveredAt: string | null | undefined,
  now: Date
): boolean {
  return (
    typeof deliveredAt === 'string' &&
    now.getTime() <= revocationWindowEndsAt(deliveredAt).getTime()
  );
}

/** What a line of an order says about being returned. */
type ReturnableLine = Pick<
  OrderDetail['lines'][number],
  'quantity' | 'returnedQuantity'
>;

/**
 * The units of a line that can still come back: what was bought minus what any request already
 * asked (T1.1 Q). A final sale counts too since FC 142: a defective or wrong product always comes
 * back, and one bought online may be revoked. Whether the reason is enough is the API's to say.
 *
 * @param line - A line of the order.
 * @returns A whole number from 0 to the units bought.
 */
export function returnableUnits(line: ReturnableLine): number {
  return Math.max(0, line.quantity - line.returnedQuantity);
}

/**
 * Whether the order page offers «Solicitar devolución» (T1.1 D, W and Q on the page): the
 * order was delivered, it is inside the window of 30 natural days, and at least one line has units
 * left to return. The owner (O) is the API's: the page only ever shows the buyer's own orders.
 *
 * @param order - The order as the buyer reads it.
 * @param now - Current time.
 * @returns True when the button is shown.
 */
export function canRequestReturn(
  order: Pick<OrderDetail, 'fulfillment' | 'deliveredAt'> & {
    lines: readonly ReturnableLine[];
  },
  now: Date
): boolean {
  return (
    order.fulfillment === 'DELIVERED' &&
    withinReturnWindow(order.deliveredAt, now) &&
    order.lines.some((line) => returnableUnits(line) > 0)
  );
}

/**
 * The folio of the paper receipt a client signs when a cancelled card is paid back in cash (FC 126
 * T1.3). It names the order and the return, so it belongs to one return only; the API derives it
 * again to compare.
 *
 * @param orderNumber - Public number of the order.
 * @param returnId - The request.
 * @returns The folio.
 */
export function signedReceiptFolioOf(
  orderNumber: string,
  returnId: number
): string {
  return `EXCEP-${orderNumber}-${returnId}`;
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
 * FC 142 T1.1 · A ∨ L ∨ (O ∧ V), without the window W of 30 days, which is
 * judged apart. A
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

/** What one line of an order looked up at the counter says about coming back (FC 145). */
type CounterLine = CounterReturnOrder['lines'][number];

/**
 * FC 145 T1.2 · CounterLineSelectable(D, W, R, E) = D ∧ W ∧ R ∧ E: whether the counter may mark a
 * line of the order it looked up. It only explains before anything is sent: the API decides again.
 *
 * @param order - The order: D, it was delivered, and W, the 30 natural days are not over.
 * @param line - The line: R, it has units left that no request asked for.
 * @param reason - Why it comes back, or empty while it is not chosen; with the line and the
 *   channel it gives E ({@link isLineReturnable}).
 * @returns True when the line may be marked.
 */
export function isCounterLineSelectable(
  order: Pick<
    CounterReturnOrder,
    'channel' | 'delivered' | 'withinWindow' | 'withinRevocation'
  >,
  line: Pick<CounterLine, 'allowsReturn' | 'remainingQuantity'>,
  reason: string
): boolean {
  return (
    order.delivered &&
    order.withinWindow &&
    line.remainingQuantity > 0 &&
    isLineReturnable({
      allowsReturn: line.allowsReturn,
      reason,
      onlineChannel: order.channel === 'online',
      withinRevocation: order.withinRevocation,
    })
  );
}

/**
 * FC 145 T1.4 F: whether a choice gives back the whole sale, as the API asks of a terminal sale:
 * every line with all the units bought, and none asked for or given back before.
 *
 * @param lines - Every line of the order.
 * @param items - The units chosen.
 * @returns True when nothing of the sale is left out.
 */
export function isWholeSale(
  lines: readonly Pick<CounterLine, 'sku' | 'quantity' | 'returnedQuantity'>[],
  items: readonly { sku: string; quantity: number }[]
): boolean {
  return lines.every(
    (line) =>
      line.returnedQuantity === 0 &&
      items.some(
        (item) => item.sku === line.sku && item.quantity === line.quantity
      )
  );
}

/**
 * FC 145 T1.4 · TerminalFullSelectionEnforced(T, F) = ¬T ∨ F.
 *
 * @param terminal - T: the sale was charged on the terminal, which the bank only refunds whole.
 * @param whole - F: the choice is the whole sale ({@link isWholeSale}).
 * @returns True when the choice may be sent.
 */
export function isTerminalSelectionAllowed(
  terminal: boolean,
  whole: boolean
): boolean {
  return !terminal || whole;
}

/**
 * FC 145 T1.5 · CrossStoreMoveAllowed(Q, O) = Q ∧ O: whether «Recibir aquí» is offered on a request
 * already made. The merchandise came to another store, so the request moves there (FC 131 P1); it is
 * not a new choice, so neither T1.2 nor T1.4 applies to it.
 *
 * @param requested - Q: nobody prepared it yet.
 * @param elsewhere - O: it waits in a store other than the one that receives.
 * @returns True when it may move here.
 */
export function isCrossStoreMoveAllowed(
  requested: boolean,
  elsewhere: boolean
): boolean {
  return requested && elsewhere;
}

/** What the board offers on one request. */
interface BoardActions {
  /** «Preparar»: only a request still `REQUESTED`, to whoever holds `returns:prepare` (T1.2a A, S). */
  prepare: boolean;
  /**
   * «Confirmar» on a `PREPARED` request, «Reintentar» on one `REFUNDING` (a retry with the same
   * key at the processor), nothing on `REQUESTED` (not prepared) or `REFUNDED` (done), and
   * only to whoever holds `returns:confirm` (T1.2b A, S).
   */
  confirm: 'confirm' | 'retry' | null;
}

/**
 * The steps of the board a request offers an operator. The control dual (T1.2b D) is not decided
 * here: the board does not know who prepared, so it offers the step and explains the API's refusal.
 *
 * @param status - The stage of the request.
 * @param grants - Whether the session holds `returns:prepare` and `returns:confirm`.
 * @returns The steps to offer.
 */
export function boardActionsOf(
  status: ReturnView['status'],
  grants: { canPrepare: boolean; canConfirm: boolean }
): BoardActions {
  let confirm: BoardActions['confirm'] = null;
  if (grants.canConfirm && status === 'PREPARED') confirm = 'confirm';
  if (grants.canConfirm && status === 'REFUNDING') confirm = 'retry';
  return { prepare: grants.canPrepare && status === 'REQUESTED', confirm };
}

/**
 * T1.2 · ManualReferenceVisibleGate(C, M, T) (FC 109): whether the confirmation asks for the
 * reference of a refund made by hand. C: the request is of a counter sale. M: the order was paid
 * through Mercado Pago. T: the counter refund goes back on the terminal. ShowManualRef ⟺
 * (¬C ∧ M) ∨ (C ∧ T): an online order of Mercado Pago, or a counter refund on the terminal; never
 * an order of Stripe, whose refund the store makes itself.
 *
 * Lean mirror: `ShowManualRef` in
 * `protocols/formal/109_FC_Observabilidad_Reembolso_Stripe_y_Correcciones_k91_r4_K112.lean`.
 *
 * @param counter - C.
 * @param processor - Who took the order's money; M is `MERCADO_PAGO`.
 * @param refundMethod - How a counter refund goes back; T is `TERMINAL`.
 * @returns True when the field and its note are shown.
 */
export function showsManualReference(
  counter: boolean,
  processor: ReturnView['processor'],
  refundMethod: string
): boolean {
  const mercadoPago = processor === 'MERCADO_PAGO';
  const terminal = refundMethod === 'TERMINAL';
  return (!counter && mercadoPago) || (counter && terminal);
}
