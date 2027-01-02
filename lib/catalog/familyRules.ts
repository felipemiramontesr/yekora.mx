/**
 * The gates of product families (FC 148), each one a truth table of the contract and a definition of
 * its Lean proof: which SKU may belong to a family, which old address leads to the page of one, when
 * one may be saved for later and when a variant may be retired. With them, the key that tells two
 * variants apart, the name of a variant and the price a family shows; and whether the merchandise of a
 * whole grid is received. The API reads them before it writes
 * (apps/api/src/services/catalogFamilies.ts, inventoryLedger.ts) and when it assembles the catalog of
 * the site; the store, when it draws a family.
 *
 * @module
 */

/** Most variants a family holds, and most that one request may add. */
export const MAX_FAMILY_VARIANTS = 100;

/** Most products one request receives: every variant of the largest family (T1.5 N). */
export const MAX_BATCH_RECEIVE_ROWS = 100;

/** Longest name of a product, in characters, as `products.name_es` and `name_en` hold it. */
const MAX_PRODUCT_NAME = 200;

/**
 * T1.1 · FamilyMemberValid(T, R, U, A) ⟺ T ∧ R ∧ U ∧ A: whether a SKU may belong to a family.
 *
 * @param sameType - T: it has the type of the family, and that type is active.
 * @param sameReturn - R: it is returned, or not, as the rest of the family (FC 142).
 * @param uniqueKey - U: its key is not empty and no other variant of the family has it.
 * @param oneActiveValue - A: it has exactly one active value of each axis of the family.
 * @returns Whether it joins the family.
 */
export function isFamilyMemberValid(
  sameType: boolean,
  sameReturn: boolean,
  uniqueKey: boolean,
  oneActiveValue: boolean
): boolean {
  return sameType && sameReturn && uniqueKey && oneActiveValue;
}

/**
 * T1.2 · FamilySlugRedirectValid(O, T, N, C) ⟺ O ∧ T ∧ N ∧ C: whether the old address of a SKU
 * leads to the page of its family.
 *
 * @param wellFormed - O: the old address is one a product may have.
 * @param activeTarget - T: it leads to an active family with another address.
 * @param free - N: no family nor active loose product lives there.
 * @param unchained - C: it neither starts where another ends nor ends where another starts.
 * @returns Whether the redirect is written.
 */
export function isFamilySlugRedirectValid(
  wellFormed: boolean,
  activeTarget: boolean,
  free: boolean,
  unchained: boolean
): boolean {
  return wellFormed && activeTarget && free && unchained;
}

/**
 * T1.3 · FamilyWishlistAllowed(F, S) ⟺ ¬F ∨ S: whether the heart of the wishlist works.
 *
 * @param inFamily - F: the article belongs to a family.
 * @param chosen - S: an active SKU of that family is chosen.
 * @returns Whether it may be saved; while not, the heart waits for a choice.
 */
export function isFamilyWishlistAllowed(
  inFamily: boolean,
  chosen: boolean
): boolean {
  return !inFamily || chosen;
}

/** What the price of a family is worked out from: each variant as it is sold. */
interface PricedVariant {
  priceMxnCents: number;
  priceUsdCents: number | null;
  /** The regular price while an offer lowers it; null without one. */
  regularPriceMxnCents: number | null;
  /** Whether it can be bought now. */
  inStock: boolean;
}

/** The price a family shows while no variant is chosen. */
interface FamilyPrice {
  priceMxnCents: number;
  priceUsdCents: number | null;
  regularPriceMxnCents: number | null;
  /** Whether it is the lowest of several, which reads «Desde $…». */
  isFrom: boolean;
}

/**
 * The price of a family (T0.4): the lowest one that can be bought now, or the lowest of all when
 * everything is sold out. An offer is stated only when every one of those variants has the same:
 * that of a single SKU is never announced for the whole family.
 *
 * @param variants - Its variants, one at least.
 * @returns The price, and whether others cost more.
 */
export function familyPriceSummary(
  variants: readonly PricedVariant[]
): FamilyPrice {
  const buyable = variants.filter(({ inStock }) => inStock);
  const counted = buyable.length > 0 ? buyable : variants;
  const [lowest] = [...counted].sort(
    (a, b) => a.priceMxnCents - b.priceMxnCents
  );
  const isFrom = counted.some(
    ({ priceMxnCents }) => priceMxnCents !== lowest.priceMxnCents
  );
  const sameOffer = counted.every(
    ({ priceMxnCents, regularPriceMxnCents }) =>
      priceMxnCents === lowest.priceMxnCents &&
      regularPriceMxnCents === lowest.regularPriceMxnCents
  );
  return {
    priceMxnCents: lowest.priceMxnCents,
    priceUsdCents: lowest.priceUsdCents,
    regularPriceMxnCents: sameOffer ? lowest.regularPriceMxnCents : null,
    isFrom,
  };
}

/**
 * T1.4 · VariantRetireAllowed(R, E, T, C) ⟺ (¬R ∧ ¬E ∧ ¬T) ∨ C: whether a variant, or a whole
 * family, is retired.
 *
 * @param reserved - R: an order holds units of it.
 * @param stocked - E: some store has units of it.
 * @param inTransit - T: units of it travel between stores.
 * @param confirmed - C: whoever retires it accepted these very counts, still true under lock.
 * @returns Whether it is retired.
 */
export function isVariantRetireAllowed(
  reserved: boolean,
  stocked: boolean,
  inTransit: boolean,
  confirmed: boolean
): boolean {
  return (!reserved && !stocked && !inTransit) || confirmed;
}

/**
 * T1.5 · BatchStockReceiveAllowed(N, E, C, S) ⟺ N ∧ E ∧ C ∧ S: whether the merchandise of a whole
 * grid enters the stock. It enters complete or not at all.
 *
 * @param wellFormed - N: 1 to {@link MAX_BATCH_RECEIVE_ROWS} products, each one once and with units
 *   to add, and a valid reason.
 * @param known - E: every product exists, read under lock.
 * @param withinCap - C: none goes over the most units a store may hold, read under lock.
 * @param inScope - S: the store is active and whoever receives works in it.
 * @returns Whether it is received.
 */
export function isBatchStockReceiveAllowed(
  wellFormed: boolean,
  known: boolean,
  withinCap: boolean,
  inScope: boolean
): boolean {
  return wellFormed && known && withinCap && inScope;
}

/** The value a variant has of one axis. */
export interface AxisPair {
  groupId: number;
  valueId: number;
}

/**
 * The key of a variant inside its family (T0.2): `<groupId>:<valueId>` of each axis, by ascending
 * property, joined by `|`. The order the axes are shown in never changes it.
 *
 * @param pairs - The value of each axis, in any order.
 * @returns The key; empty without axes.
 */
export function canonicalVariantKeyByIds(pairs: readonly AxisPair[]): string {
  return [...pairs]
    .sort((a, b) => a.groupId - b.groupId)
    .map(({ groupId, valueId }) => `${groupId}:${valueId}`)
    .join('|');
}

/**
 * The values a key names, the inverse of {@link canonicalVariantKeyByIds}.
 *
 * @param key - A key that function wrote.
 * @returns The value of each axis.
 */
export function variantPairsOf(key: string): AxisPair[] {
  return key.split('|').map((pair) => {
    const [groupId, valueId] = pair.split(':').map(Number);
    return { groupId, valueId };
  });
}

/**
 * The name of a variant: the one of its family and its values, such as «Bota Alpina — Negro, 26».
 *
 * @param familyName - The name of the family, in one language.
 * @param values - The name of each value in that language, in the order of the axes.
 * @returns The name, or null when it is longer than a product may have.
 */
export function compositeVariantName(
  familyName: string,
  values: readonly string[]
): string | null {
  const name = `${familyName} — ${values.join(', ')}`;
  // The database counts characters, not UTF-16 units.
  return [...name].length <= MAX_PRODUCT_NAME ? name : null;
}
