/**
 * The 16 % VAT of the store's prices (FC 011, FC 085): one rule for the API and the console.
 * Every price is **net**, VAT included (073_AN), in integer MXN cents.
 *
 * @module
 */

/** The VAT rate, as a percentage. */
const VAT_PERCENT = 16;

/**
 * Splits a net amount (VAT included) into its base and the 16 % VAT it carries, in integer
 * cents: `base = round(total × 100 / 116)`, `tax = total − base`, so base + tax equals the total
 * by construction. Used for every product line (FC 009), for shipping (FC 011) and for the items
 * left after a coupon (FC 085 T0.1).
 *
 * @param totalMxnCents - Net amount in MXN cents, VAT included.
 * @returns Base and tax in cents; they always add up to the total.
 */
export function splitVat(totalMxnCents: number): { base: number; tax: number } {
  const base = Math.round((totalMxnCents * 100) / (100 + VAT_PERCENT));
  return { base, tax: totalMxnCents - base };
}

/**
 * The net price, VAT included, of a price written before VAT (FC 085: the console's helper).
 * `netFromGross(100000)` is 116000: $1,000.00 before VAT is $1,160.00.
 *
 * @param grossMxnCents - Price before VAT, in MXN cents.
 * @returns The price with 16 % VAT, rounded to the cent.
 */
export function netFromGross(grossMxnCents: number): number {
  return Math.round((grossMxnCents * (100 + VAT_PERCENT)) / 100);
}
