/**
 * The closed list of the 32 Mexican states the delivery indicator and the saved addresses name by
 * abbreviation (FC 055 T2.9, Enmienda 1; list approved by Ω in 480_AN). The key is the code of
 * `lib/cart/mxStates.ts`; a unit test keeps both lists identical. FC 122 retired the reverse
 * geocoder, and with it the reading of its ISO 3166-2 codes.
 *
 * @module
 */

/** Usual abbreviation of each state, the same in Spanish and in English. */
const ABBREVIATIONS: Readonly<Record<string, string>> = {
  AGU: 'Ags.',
  BCN: 'BC',
  BCS: 'BCS',
  CAM: 'Camp.',
  CHP: 'Chis.',
  CHH: 'Chih.',
  CMX: 'CDMX',
  COA: 'Coah.',
  COL: 'Col.',
  DUR: 'Dgo.',
  MEX: 'Edomex',
  GUA: 'Gto.',
  GRO: 'Gro.',
  HID: 'Hgo.',
  JAL: 'Jal.',
  MIC: 'Mich.',
  MOR: 'Mor.',
  NAY: 'Nay.',
  NLE: 'NL',
  OAX: 'Oax.',
  PUE: 'Pue.',
  QUE: 'Qro.',
  ROO: 'Q. Roo',
  SLP: 'SLP',
  SIN: 'Sin.',
  SON: 'Son.',
  TAB: 'Tab.',
  TAM: 'Tamps.',
  TLA: 'Tlax.',
  VER: 'Ver.',
  YUC: 'Yuc.',
  ZAC: 'Zac.',
};

/**
 * The usual abbreviation of a state.
 *
 * @param code - A state code of `lib/cart/mxStates.ts`.
 * @returns For example `Zac.`.
 */
export function abbreviationOf(code: string): string {
  return ABBREVIATIONS[code] ?? code;
}

/** The codes on the list, for the test that compares it with the shipping states. */
export const STATE_CODES: readonly string[] = Object.keys(ABBREVIATIONS);
