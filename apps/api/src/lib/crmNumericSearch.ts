/**
 * The figures of the CRM directory in its search box (FC 105 F3b, layer 1): the «Pedidos» and
 * «LTV» columns are computed, not stored text, so `q` is read here as the number a row shows.
 *
 * - A plain whole number (`3`) is a count of paid orders, and also the start of the whole pesos
 *   of an LTV, as the table's own filter reads the cell (`$3,450.00` starts with `3`).
 * - An amount (`$1,500`, `1,500`, `1500 MXN`) without cents is the start of the whole pesos of
 *   an LTV; with cents (`1,500.50`, `.50`) it is that LTV exactly, in cents.
 *
 * Anything else (a word, a date, a number too long to be an LTV) is not a figure, and the
 * directory is searched by its words only. SQL compares the figures with the metrics it computes
 * itself (paid, not test, not blocked orders, less what was refunded), so no row is read twice.
 *
 * @module
 */
import { CRM_RANGE_MAX_ORDERS } from '../../../../lib/account/crmTypes';

/** What a figure of the search looks for; null where it does not apply. */
interface CrmNumberSearch {
  /** A count of paid orders. */
  orders: number | null;
  /** The start of the whole pesos of an LTV, followed by the `LIKE` wildcard. */
  pesosPrefix: string | null;
  /** An LTV in cents, exactly. */
  exactCents: number | null;
}

/** Whole pesos as the table writes them, with thousands commas. */
const GROUPED = /^\d{1,3}(?:,\d{3})+$/;

/** Whole pesos without commas, or none (`.50`). */
const BARE = /^\d*$/;

/** The cents of an amount: one or two digits. */
const CENTS = /^\d{1,2}$/;

/** An amount as written: an optional `$` in front and an optional `MXN` behind (`trimEnd` after). */
const DOLLAR = /^\$\s*/;
const CURRENCY = /mxn$/i;

/** The longest run of whole pesos read: more is no LTV the directory can hold. */
const MAX_PESO_DIGITS = 12;

/**
 * Reads `q` as a figure of the directory, or as none.
 *
 * @param q - `q` of the query, as sent.
 * @returns What it looks for, or null when it is no figure.
 */
export function crmNumberOf(q: string | undefined): CrmNumberSearch | null {
  // An amount is read piece by piece: `$`, `MXN`, then the pesos and the cents around one point.
  const trimmed = q?.trim() ?? '';
  const dollar = DOLLAR.test(trimmed);
  const unsigned = trimmed.replace(DOLLAR, '');
  const currency = CURRENCY.test(unsigned);
  const [written = '', cents, extra] = unsigned
    .replace(CURRENCY, '')
    .trimEnd()
    .split('.');
  const grouped = GROUPED.test(written);
  const valid =
    (grouped || BARE.test(written)) &&
    (cents === undefined || CENTS.test(cents)) &&
    extra === undefined;
  const whole = written.replaceAll(',', '');
  if (!valid || whole.length > MAX_PESO_DIGITS) return null;
  const pesos = Number(whole === '' ? '0' : whole);
  if (cents !== undefined) {
    return {
      orders: null,
      pesosPrefix: null,
      exactCents: pesos * 100 + Number(cents.padEnd(2, '0')),
    };
  }
  if (whole === '') return null;
  const plain = !dollar && !currency && !grouped;
  return {
    orders: plain && pesos <= CRM_RANGE_MAX_ORDERS ? pesos : null,
    pesosPrefix: `${String(pesos)}%`,
    exactCents: null,
  };
}
