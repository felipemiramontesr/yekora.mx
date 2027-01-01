/**
 * What a product owes to its family when it is edited, retired or brought back (FC 148), shared by
 * the products (catalogProducts.ts) and the families (catalogFamilies.ts).
 *
 * Locks are always taken in the same order (T0.5): the family, its products by id, and the stock by
 * store and product, as every sale and every transfer does. `stock_transfers` is only read, and after
 * the products are locked: receiving a transfer locks it before the products, so locking it here
 * would invert the order, while with the products locked no transfer of theirs can end. For that
 * reading to see what was last saved, nothing is read without a lock before the products are.
 *
 * @module
 */
import {
  isFamilyMemberValid,
  isVariantRetireAllowed,
  variantPairsOf,
} from '../../../../lib/catalog/familyRules';
import { lockGroups } from './catalogAdmin';
import type { Db, TxQuery } from './db';

/** Units of a variant, or of every active one of a family, that someone counts on (T1.4). */
export interface RetireCounts {
  reservedUnits: number;
  stockUnits: number;
  inTransitUnits: number;
}

/** A variant that is not retired until these counts are accepted. */
export interface RetireRefusal extends RetireCounts {
  refusal: 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED';
}

/**
 * The family of a product, read before the transaction that edits it, which needs it to lock the
 * family first. The product may join one in between: whoever uses it compares again under lock.
 *
 * @param db - Database port.
 * @param id - The product.
 * @returns The family, or null when it has none or does not exist.
 */
export async function familyOfProduct(
  db: Db,
  id: number
): Promise<number | null> {
  const [row] = await db.query<{ family_id: number | null }>(
    'SELECT family_id FROM products WHERE id = ?',
    [id]
  );
  return row?.family_id ?? null;
}

/**
 * Locks a family for the rest of the transaction.
 *
 * @param tx - The transaction of the request.
 * @param id - The family.
 * @returns Whether it is active, or null when it does not exist.
 */
export async function lockFamily(
  tx: TxQuery,
  id: number
): Promise<boolean | null> {
  const [row] = await tx.query<{ is_active: number }>(
    'SELECT is_active FROM product_families WHERE id = ? FOR UPDATE',
    [id]
  );
  return row ? Number(row.is_active) === 1 : null;
}

/**
 * T1.4 over some products, already locked: they are retired when nobody counts on their units, or
 * when whoever retires them accepted the very counts there are now.
 *
 * @param tx - The transaction of the request.
 * @param productIds - The active products to retire, at least one.
 * @param confirmed - The counts accepted, if any.
 * @returns Null when they are retired, else the counts to accept.
 */
export async function retireRefusal(
  tx: TxQuery,
  productIds: readonly number[],
  confirmed: RetireCounts | undefined
): Promise<RetireRefusal | null> {
  const held = await tx.query<{ stock: number; reserved_stock: number }>(
    'SELECT stock, reserved_stock FROM location_stock WHERE product_id IN (?) ORDER BY location_id ASC, product_id ASC FOR UPDATE',
    [productIds]
  );
  const moving = await tx.query<{ units: number }>(
    "SELECT i.quantity_requested AS units FROM stock_transfers t JOIN stock_transfer_items i ON i.transfer_id = t.id WHERE t.status = 'IN_TRANSIT' AND i.product_id IN (?)",
    [productIds]
  );
  const reservedUnits = held.reduce(
    (sum, row) => sum + Number(row.reserved_stock),
    0
  );
  const stockUnits = held.reduce((sum, row) => sum + Number(row.stock), 0);
  const inTransitUnits = moving.reduce(
    (sum, row) => sum + Number(row.units),
    0
  );
  const allowed = isVariantRetireAllowed(
    reservedUnits > 0,
    stockUnits > 0,
    inTransitUnits > 0,
    confirmed?.reservedUnits === reservedUnits &&
      confirmed.stockUnits === stockUnits &&
      confirmed.inTransitUnits === inTransitUnits
  );
  return allowed
    ? null
    : {
        refusal: 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED',
        reservedUnits,
        stockUnits,
        inTransitUnits,
      };
}

/**
 * Whether a retired variant may come back: its family is active, and so is its value of each axis
 * (T1.1 A). Its type, its return and its key cannot have changed since it joined.
 *
 * @param tx - The transaction of the request, with the family and the product locked.
 * @param familyActive - Whether the family is.
 * @param variantKey - `products.variant_key`.
 * @returns Null when it comes back, else why not.
 */
export async function returnRefusal(
  tx: TxQuery,
  familyActive: boolean,
  variantKey: string
): Promise<'CAT_FAMILY_INACTIVE' | 'CAT_FAMILY_MEMBER_REJECTED' | null> {
  if (!familyActive) return 'CAT_FAMILY_INACTIVE';
  const pairs = variantPairsOf(variantKey);
  const groups = await lockGroups(
    tx,
    pairs.map(({ groupId }) => groupId)
  );
  // One connection runs these in order; Promise.all only stops waiting between them.
  const values = await Promise.all(
    pairs.map(({ groupId, valueId }) =>
      tx.query(
        'SELECT id FROM product_facet_values WHERE id = ? AND group_id = ? AND is_active = 1 LOCK IN SHARE MODE',
        [valueId, groupId]
      )
    )
  );
  const active = pairs.every(
    ({ groupId }, index) =>
      groups.get(groupId)?.isActive === true && values[index].length === 1
  );
  return isFamilyMemberValid(true, true, true, active)
    ? null
    : 'CAT_FAMILY_MEMBER_REJECTED';
}

/**
 * Whether some address is already taken by a product, a family or a redirect (FC 148 B4). It reads
 * with a lock, so nobody takes it before this transaction ends.
 *
 * @param tx - The transaction of the request.
 * @param slugs - The addresses, at least one.
 * @returns Whether any is.
 */
export async function slugTaken(
  tx: TxQuery,
  slugs: readonly string[]
): Promise<boolean> {
  const families = await tx.query(
    'SELECT id FROM product_families WHERE slug IN (?) LOCK IN SHARE MODE',
    [slugs]
  );
  const products = await tx.query(
    'SELECT id FROM products WHERE slug IN (?) LOCK IN SHARE MODE',
    [slugs]
  );
  const redirects = await tx.query(
    'SELECT old_slug FROM catalog_slug_redirects WHERE old_slug IN (?) LOCK IN SHARE MODE',
    [slugs]
  );
  return families.length + products.length + redirects.length > 0;
}
