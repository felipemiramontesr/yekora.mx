/**
 * Catalog backoffice data (FC 029 F2b): brands and facets, read and written by the routes of
 * `/v1/admin/catalog/*` inside the transaction of their Idempotency-Key.
 *
 * Nothing here deletes: a brand or a group of product properties is retired with `is_active = 0`
 * (T2.3c). No group is locked (FC 048: «Nivel» and the flag of system groups are gone), so any can
 * be retired and its values edited. What a type may ask for and what a property may become are judged
 * by lib/catalog/productTypeRules.ts (FC 147), with the properties involved locked in ascending order of
 * id, the same order the products use, so two writes wait in line and not for each other. Every write returns the state before and after, which the
 * route records in `audit_log` (T2.4).
 *
 * @module
 */
import {
  type FacetRole,
  isFacetGroupRoleTransitionValid,
  isProductTypeFacetLinkValid,
} from '../../../../lib/catalog/productTypeRules';
import type { Db, TxQuery } from './db';

/** A brand as the backoffice shows it. */
interface Brand {
  id: number;
  slug: string;
  name: string;
  website: string | null;
  isActive: boolean;
}

/** A facet value as the backoffice shows it. */
interface FacetValue {
  id: number;
  code: string;
  valueEs: string;
  valueEn: string;
  sortOrder: number;
  /** False once retired: it stays in the products that have it, out of sight (FC 147). */
  isActive: boolean;
}

/** A facet group with its values. */
interface FacetGroup {
  id: number;
  code: string;
  nameEs: string;
  nameEn: string;
  isRequired: boolean;
  isOrdered: boolean;
  isFilterable: boolean;
  showOnLanding: boolean;
  isActive: boolean;
  sortOrder: number;
  role: FacetRole;
  requiresDocument: boolean;
  /** Products with an active value of it and no document; only the list counts them (FC 147 P6). */
  undocumentedProductCount?: number;
  values: FacetValue[];
}

/** The flags and order of a facet group a request may set. */
interface FacetGroupFields {
  nameEs: string;
  nameEn: string;
  isRequired: boolean;
  isOrdered: boolean;
  isFilterable: boolean;
  showOnLanding: boolean;
  isActive: boolean;
  sortOrder: number;
  role: FacetRole;
  requiresDocument: boolean;
}

/** A change and the state on each side of it, for `audit_log`. */
export interface Change<T> {
  before: T | null;
  after: T;
  /** What `audit_log` keeps as the state before, when it is more than the entity (FC 148). */
  past?: unknown;
}

/** Why a write was refused. */
export type CatalogRefusal =
  | 'CAT_NOT_FOUND'
  | 'CAT_REFERENCE_INVALID'
  | 'CAT_DOC_GROUP_CANNOT_BE_REQUIRED'
  | 'CAT_DOC_GROUP_CANNOT_BE_VARIANT'
  | 'CAT_FACET_GROUP_IN_FAMILY_AXIS';

/** A refusal that says how many products have to be corrected first (FC 147 T1.3 M, FC 148 D3). */
export interface CountedRefusal {
  refusal: 'CAT_FACET_GROUP_MULTI_VALUE' | 'CAT_FACET_VALUE_IN_FAMILY_AXIS';
  productCount: number;
}

/* ---------- brands ---------- */

interface BrandRow {
  id: number;
  slug: string;
  name: string;
  website: string | null;
  is_active: number;
}

const brandOf = (row: BrandRow): Brand => ({
  id: Number(row.id),
  slug: row.slug,
  name: row.name,
  website: row.website,
  isActive: Number(row.is_active) === 1,
});

/**
 * Every brand, active or not, by name.
 *
 * @param db - Database port.
 * @returns The brands.
 */
export async function listBrands(db: Db): Promise<Brand[]> {
  const rows = await db.query<BrandRow>(
    'SELECT id, slug, name, website, is_active FROM brands ORDER BY name ASC, id ASC'
  );
  return rows.map(brandOf);
}

async function lockBrand(tx: TxQuery, id: number): Promise<Brand | null> {
  const [row] = await tx.query<BrandRow>(
    'SELECT id, slug, name, website, is_active FROM brands WHERE id = ? FOR UPDATE',
    [id]
  );
  return row ? brandOf(row) : null;
}

/**
 * Creates a brand (active).
 *
 * @param tx - The transaction of the request.
 * @param input - Slug, name and optional website.
 * @returns The new brand, after the insert.
 * @throws The driver's ER_DUP_ENTRY when the slug is taken.
 */
export async function createBrand(
  tx: TxQuery,
  input: { slug: string; name: string; website: string | null }
): Promise<Change<Brand>> {
  await tx.query('INSERT INTO brands (slug, name, website) VALUES (?, ?, ?)', [
    input.slug,
    input.name,
    input.website,
  ]);
  const [row] = await tx.query<BrandRow>(
    'SELECT id, slug, name, website, is_active FROM brands WHERE slug = ?',
    [input.slug]
  );
  return { before: null, after: brandOf(row) };
}

/**
 * Edits or retires a brand; its slug never changes (it may be in published URLs).
 *
 * @param tx - The transaction of the request.
 * @param id - The brand.
 * @param patch - The fields to change.
 * @returns The change, or CAT_NOT_FOUND.
 */
export async function updateBrand(
  tx: TxQuery,
  id: number,
  patch: Partial<Pick<Brand, 'name' | 'website' | 'isActive'>>
): Promise<Change<Brand> | CatalogRefusal> {
  const before = await lockBrand(tx, id);
  if (before === null) return 'CAT_NOT_FOUND';
  const after = { ...before, ...patch };
  await tx.query(
    'UPDATE brands SET name = ?, website = ?, is_active = ? WHERE id = ?',
    [after.name, after.website, after.isActive ? 1 : 0, id]
  );
  return { before, after };
}

/* ---------- facets ---------- */

interface GroupRow {
  id: number;
  code: string;
  name_es: string;
  name_en: string;
  is_required: number;
  is_ordered: number;
  is_filterable: number;
  show_on_landing: number;
  is_active: number;
  sort_order: number;
  role: FacetRole;
  requires_document: number;
}

interface ValueRow {
  id: number;
  group_id: number;
  code: string;
  value_es: string;
  value_en: string;
  sort_order: number;
  is_active: number;
}

const flag = (value: number) => Number(value) === 1;

const groupOf = (row: GroupRow, values: FacetValue[] = []): FacetGroup => ({
  id: Number(row.id),
  code: row.code,
  nameEs: row.name_es,
  nameEn: row.name_en,
  isRequired: flag(row.is_required),
  isOrdered: flag(row.is_ordered),
  isFilterable: flag(row.is_filterable),
  showOnLanding: flag(row.show_on_landing),
  isActive: flag(row.is_active),
  sortOrder: Number(row.sort_order),
  role: row.role,
  requiresDocument: flag(row.requires_document),
  values,
});

const valueOf = (row: ValueRow): FacetValue => ({
  id: Number(row.id),
  code: row.code,
  valueEs: row.value_es,
  valueEn: row.value_en,
  sortOrder: Number(row.sort_order),
  isActive: flag(row.is_active),
});

/**
 * Every facet group, active or not, with its values, both in their sort order, and how many products
 * have an active value of it without a document (FC 147 P6).
 *
 * @param db - Database port.
 * @returns The groups.
 */
export async function listFacets(db: Db): Promise<FacetGroup[]> {
  const groups = await db.query<GroupRow>(
    'SELECT id, code, name_es, name_en, is_required, is_ordered, is_filterable, show_on_landing, is_active, sort_order, role, requires_document FROM product_facet_groups ORDER BY sort_order ASC, id ASC'
  );
  const values = await db.query<ValueRow>(
    'SELECT id, group_id, code, value_es, value_en, sort_order, is_active FROM product_facet_values ORDER BY sort_order ASC, id ASC'
  );
  const undocumented = await db.query<{ group_id: number; products: number }>(
    'SELECT v.group_id, COUNT(DISTINCT k.product_id) AS products FROM product_facet_links k JOIN product_facet_values v ON v.id = k.value_id WHERE v.is_active = 1 AND k.evidence_url IS NULL GROUP BY v.group_id'
  );
  const counts = new Map(
    undocumented.map((row) => [Number(row.group_id), Number(row.products)])
  );
  return groups.map((group) => ({
    ...groupOf(
      group,
      values
        .filter((value) => Number(value.group_id) === Number(group.id))
        .map(valueOf)
    ),
    undocumentedProductCount: counts.get(Number(group.id)) ?? 0,
  }));
}

async function lockGroup(tx: TxQuery, id: number): Promise<FacetGroup | null> {
  const [row] = await tx.query<GroupRow>(
    'SELECT id, code, name_es, name_en, is_required, is_ordered, is_filterable, show_on_landing, is_active, sort_order, role, requires_document FROM product_facet_groups WHERE id = ? FOR UPDATE',
    [id]
  );
  return row ? groupOf(row) : null;
}

/**
 * Locks some groups for the rest of the transaction, always in ascending order of id (FC 147 P2),
 * so a product, a type and a property saved at once wait in line instead of for each other.
 *
 * @param tx - The transaction of the request.
 * @param ids - The groups, in any order and maybe repeated.
 * @returns The ones that exist, by id.
 */
export async function lockGroups(
  tx: TxQuery,
  ids: readonly number[]
): Promise<Map<number, FacetGroup>> {
  const ordered = [...new Set(ids)].sort((a, b) => a - b);
  // One connection runs these in order; Promise.all only stops waiting between them.
  const groups = await Promise.all(ordered.map((id) => lockGroup(tx, id)));
  return new Map(
    groups
      .filter((group) => group !== null)
      .map((group) => [group.id, group] as const)
  );
}

/**
 * How many products would have more than one active value of a group (FC 147 T1.3 M), counting a
 * value about to come back as active. It reads with a lock: what another request saved a moment
 * ago counts too.
 */
async function multiValuedProducts(
  tx: TxQuery,
  groupId: number,
  returningValueId: number | null
): Promise<number> {
  const products = await tx.query(
    'SELECT k.product_id FROM product_facet_links k JOIN product_facet_values v ON v.id = k.value_id WHERE v.group_id = ? AND (v.is_active = 1 OR v.id = ?) GROUP BY k.product_id HAVING COUNT(*) > 1 LOCK IN SHARE MODE',
    [groupId, returningValueId]
  );
  return products.length;
}

/** Whether some type requires a group (FC 147 T1.3 Q). */
async function requiredBySomeType(
  tx: TxQuery,
  groupId: number
): Promise<boolean> {
  const types = await tx.query(
    'SELECT product_type_id FROM product_type_facet_groups WHERE group_id = ? AND is_required = 1 LIMIT 1 LOCK IN SHARE MODE',
    [groupId]
  );
  return types.length > 0;
}

/** T1.3 of FC 147 once its facts are read: null when the group may be like this, else why not. */
function transitionVerdict(
  axis: boolean,
  document: boolean,
  products: number,
  required: boolean
): CatalogRefusal | CountedRefusal | null {
  if (isFacetGroupRoleTransitionValid(axis, document, products > 0, required))
    return null;
  if (axis && document) return 'CAT_DOC_GROUP_CANNOT_BE_VARIANT';
  return required
    ? 'CAT_DOC_GROUP_CANNOT_BE_REQUIRED'
    : { refusal: 'CAT_FACET_GROUP_MULTI_VALUE', productCount: products };
}

/**
 * T1.3 of FC 147 over a group as it would end up, or as it is when a value of it comes back.
 *
 * @returns Null when it may, else why not.
 */
async function transitionRefusal(
  tx: TxQuery,
  group: Pick<FacetGroup, 'id' | 'role' | 'requiresDocument'>,
  returningValueId: number | null
): Promise<CatalogRefusal | CountedRefusal | null> {
  const axis = group.role === 'variant_axis';
  const document = group.requiresDocument;
  const products = axis
    ? await multiValuedProducts(tx, group.id, returningValueId)
    : 0;
  const required = document && (await requiredBySomeType(tx, group.id));
  return transitionVerdict(axis, document, products, required);
}

/** Whether some family, active or not, tells its variants apart by a group (FC 148 B2). */
async function axisOfSomeFamily(
  tx: TxQuery,
  groupId: number
): Promise<boolean> {
  const axes = await tx.query(
    'SELECT family_id FROM product_family_axes WHERE group_id = ? LIMIT 1 LOCK IN SHARE MODE',
    [groupId]
  );
  return axes.length > 0;
}

/**
 * How many active variants of a family are told apart by a value (FC 148 D3). It reads with a lock:
 * a variant another request brought back a moment ago counts too.
 */
async function activeVariantsWith(
  tx: TxQuery,
  groupId: number,
  valueId: number
): Promise<number> {
  const variants = await tx.query(
    'SELECT p.id FROM product_family_axes a JOIN products p ON p.family_id = a.family_id AND p.is_active = 1 JOIN product_facet_links k ON k.product_id = p.id AND k.value_id = ? WHERE a.group_id = ? LOCK IN SHARE MODE',
    [valueId, groupId]
  );
  return variants.length;
}

/**
 * Creates a facet group (active). One without values cannot break T1.3 by its products nor by a type,
 * so only its role and its document are judged.
 *
 * @param tx - The transaction of the request.
 * @param input - Code and the group's names, flags and order.
 * @returns The new group, after the insert, or why it was refused.
 * @throws The driver's ER_DUP_ENTRY when the code is taken.
 */
export async function createFacetGroup(
  tx: TxQuery,
  input: { code: string } & Omit<FacetGroupFields, 'isActive'>
): Promise<Change<FacetGroup> | CatalogRefusal> {
  const axis = input.role === 'variant_axis';
  if (
    !isFacetGroupRoleTransitionValid(axis, input.requiresDocument, false, false)
  )
    return 'CAT_DOC_GROUP_CANNOT_BE_VARIANT';
  await tx.query(
    'INSERT INTO product_facet_groups (code, name_es, name_en, is_required, is_ordered, is_filterable, show_on_landing, sort_order, role, requires_document) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      input.code,
      input.nameEs,
      input.nameEn,
      input.isRequired ? 1 : 0,
      input.isOrdered ? 1 : 0,
      input.isFilterable ? 1 : 0,
      input.showOnLanding ? 1 : 0,
      input.sortOrder,
      input.role,
      input.requiresDocument ? 1 : 0,
    ]
  );
  const [row] = await tx.query<GroupRow>(
    'SELECT id, code, name_es, name_en, is_required, is_ordered, is_filterable, show_on_landing, is_active, sort_order, role, requires_document FROM product_facet_groups WHERE code = ?',
    [input.code]
  );
  return { before: null, after: groupOf(row) };
}

/**
 * Edits or retires a group of properties; its code never changes. Its role and its document are judged
 * by T1.3 of FC 147 only when they change. While a family tells its variants apart by it, active or
 * not, it keeps its role and is not retired (FC 148 B2).
 *
 * @param tx - The transaction of the request.
 * @param id - The group.
 * @param patch - The fields to change.
 * @returns The change, or why it was refused.
 */
export async function updateFacetGroup(
  tx: TxQuery,
  id: number,
  patch: Partial<FacetGroupFields>
): Promise<Change<FacetGroup> | CatalogRefusal | CountedRefusal> {
  const before = await lockGroup(tx, id);
  if (before === null) return 'CAT_NOT_FOUND';
  const after = { ...before, ...patch };
  const leaves =
    before.role === 'variant_axis' &&
    (after.role !== before.role || (before.isActive && !after.isActive));
  if (leaves && (await axisOfSomeFamily(tx, id)))
    return 'CAT_FACET_GROUP_IN_FAMILY_AXIS';
  const transition =
    after.role !== before.role ||
    after.requiresDocument !== before.requiresDocument;
  const refused = transition ? await transitionRefusal(tx, after, null) : null;
  if (refused !== null) return refused;
  await tx.query(
    'UPDATE product_facet_groups SET name_es = ?, name_en = ?, is_required = ?, is_ordered = ?, is_filterable = ?, show_on_landing = ?, is_active = ?, sort_order = ?, role = ?, requires_document = ? WHERE id = ?',
    [
      after.nameEs,
      after.nameEn,
      after.isRequired ? 1 : 0,
      after.isOrdered ? 1 : 0,
      after.isFilterable ? 1 : 0,
      after.showOnLanding ? 1 : 0,
      after.isActive ? 1 : 0,
      after.sortOrder,
      after.role,
      after.requiresDocument ? 1 : 0,
      id,
    ]
  );
  return { before, after };
}

/**
 * Adds a value to a group.
 *
 * @param tx - The transaction of the request.
 * @param groupId - The group.
 * @param input - Code, labels and order.
 * @returns The new value, or CAT_NOT_FOUND.
 * @throws The driver's ER_DUP_ENTRY when the group already has that code.
 */
export async function createFacetValue(
  tx: TxQuery,
  groupId: number,
  input: Omit<FacetValue, 'id' | 'isActive'>
): Promise<Change<FacetValue> | CatalogRefusal> {
  const group = await lockGroup(tx, groupId);
  if (group === null) return 'CAT_NOT_FOUND';
  await tx.query(
    'INSERT INTO product_facet_values (group_id, code, value_es, value_en, sort_order) VALUES (?, ?, ?, ?, ?)',
    [groupId, input.code, input.valueEs, input.valueEn, input.sortOrder]
  );
  const [row] = await tx.query<ValueRow>(
    'SELECT id, group_id, code, value_es, value_en, sort_order, is_active FROM product_facet_values WHERE group_id = ? AND code = ?',
    [groupId, input.code]
  );
  return { before: null, after: valueOf(row) };
}

/**
 * Relabels, reorders, retires or brings back a value; its code never changes. One of a variant axis
 * comes back only while no product would end up with two (FC 147 P1), and one that tells an active
 * variant apart is not retired (FC 148 D3).
 *
 * @param tx - The transaction of the request.
 * @param id - The value.
 * @param patch - The fields to change.
 * @returns The change, or why it was refused.
 */
export async function updateFacetValue(
  tx: TxQuery,
  id: number,
  patch: Partial<
    Pick<FacetValue, 'valueEs' | 'valueEn' | 'sortOrder' | 'isActive'>
  >
): Promise<Change<FacetValue> | CatalogRefusal | CountedRefusal> {
  // The group first, as every write that reads its values does (FC 147 P2); a value never moves.
  const [owner] = await tx.query<{ group_id: number }>(
    'SELECT group_id FROM product_facet_values WHERE id = ?',
    [id]
  );
  if (!owner) return 'CAT_NOT_FOUND';
  const group = (await lockGroup(tx, Number(owner.group_id))) as FacetGroup;
  const [row] = await tx.query<ValueRow>(
    'SELECT id, group_id, code, value_es, value_en, sort_order, is_active FROM product_facet_values WHERE id = ? FOR UPDATE',
    [id]
  );
  const before = valueOf(row);
  const after = { ...before, ...patch };
  const returns = after.isActive && !before.isActive;
  const refused = returns ? await transitionRefusal(tx, group, id) : null;
  if (refused !== null) return refused;
  const retires =
    group.role === 'variant_axis' && before.isActive && !after.isActive;
  const productCount = retires ? await activeVariantsWith(tx, group.id, id) : 0;
  if (productCount > 0)
    return { refusal: 'CAT_FACET_VALUE_IN_FAMILY_AXIS', productCount };
  await tx.query(
    'UPDATE product_facet_values SET value_es = ?, value_en = ?, sort_order = ?, is_active = ? WHERE id = ?',
    [after.valueEs, after.valueEn, after.sortOrder, after.isActive ? 1 : 0, id]
  );
  return { before, after };
}

/* ---------- product types (FC 147) ---------- */

/** A property a type asks for. */
interface TypeFacetGroup {
  groupId: number;
  isRequired: boolean;
  sortOrder: number;
}

/** A product type as the backoffice shows it. */
interface ProductType {
  id: number;
  slug: string;
  nameEs: string;
  nameEn: string;
  sortOrder: number;
  isActive: boolean;
  facetGroups: TypeFacetGroup[];
}

interface TypeRow {
  id: number;
  slug: string;
  name_es: string;
  name_en: string;
  sort_order: number;
  is_active: number;
}

interface TypeLinkRow {
  product_type_id: number;
  group_id: number;
  is_required: number;
  sort_order: number;
}

const typeOf = (row: TypeRow, links: readonly TypeLinkRow[]): ProductType => ({
  id: Number(row.id),
  slug: row.slug,
  nameEs: row.name_es,
  nameEn: row.name_en,
  sortOrder: Number(row.sort_order),
  isActive: flag(row.is_active),
  facetGroups: links
    .filter((link) => Number(link.product_type_id) === Number(row.id))
    .map((link) => ({
      groupId: Number(link.group_id),
      isRequired: flag(link.is_required),
      sortOrder: Number(link.sort_order),
    })),
});

/**
 * Every product type, active or not, with the properties it asks for, both in their sort order.
 *
 * @param db - Database port.
 * @returns The types.
 */
export async function listProductTypes(db: Db): Promise<ProductType[]> {
  const types = await db.query<TypeRow>(
    'SELECT id, slug, name_es, name_en, sort_order, is_active FROM product_types ORDER BY sort_order ASC, id ASC'
  );
  const links = await db.query<TypeLinkRow>(
    'SELECT product_type_id, group_id, is_required, sort_order FROM product_type_facet_groups ORDER BY sort_order ASC, group_id ASC'
  );
  return types.map((type) => typeOf(type, links));
}

/**
 * T1.1 of FC 147 over every property a type would ask for, once their rows are locked.
 *
 * @param groups - The locked properties, by id.
 * @param asked - What the type would ask for.
 * @param had - The properties it already asks for: one of them retired since does not stop the edit.
 * @returns Null when every one may be asked for, else why the first cannot.
 */
function linksRefusal(
  groups: ReadonlyMap<number, FacetGroup>,
  asked: readonly TypeFacetGroup[],
  had: ReadonlySet<number>
): CatalogRefusal | null {
  const refused = asked.find(({ groupId, isRequired }) => {
    const group = groups.get(groupId);
    return !isProductTypeFacetLinkValid(
      group !== undefined,
      had.has(groupId) || group?.isActive === true,
      group?.requiresDocument === true,
      isRequired
    );
  });
  if (refused === undefined) return null;
  const group = groups.get(refused.groupId);
  const usable =
    group !== undefined && (group.isActive || had.has(refused.groupId));
  return usable ? 'CAT_DOC_GROUP_CANNOT_BE_REQUIRED' : 'CAT_REFERENCE_INVALID';
}

/** Writes the properties of a type; it has none when this runs. */
async function linkGroups(
  tx: TxQuery,
  typeId: number,
  asked: readonly TypeFacetGroup[]
): Promise<void> {
  // One connection runs these in order; Promise.all only stops waiting between them.
  await Promise.all(
    asked.map((link) =>
      tx.query(
        'INSERT INTO product_type_facet_groups (product_type_id, group_id, is_required, sort_order) VALUES (?, ?, ?, ?)',
        [typeId, link.groupId, link.isRequired ? 1 : 0, link.sortOrder]
      )
    )
  );
}

/** A type with its properties; the caller knows it exists. */
async function typeById(tx: TxQuery, row: TypeRow): Promise<ProductType> {
  const links = await tx.query<TypeLinkRow>(
    'SELECT product_type_id, group_id, is_required, sort_order FROM product_type_facet_groups WHERE product_type_id = ? ORDER BY sort_order ASC, group_id ASC',
    [row.id]
  );
  return typeOf(row, links);
}

/**
 * Creates a product type (active) with the properties it asks for.
 *
 * @param tx - The transaction of the request.
 * @param input - Slug, names, order and properties.
 * @returns The new type, or why it was refused.
 * @throws The driver's ER_DUP_ENTRY when the slug is taken.
 */
export async function createProductType(
  tx: TxQuery,
  input: Omit<ProductType, 'id' | 'isActive'>
): Promise<Change<ProductType> | CatalogRefusal> {
  const groups = await lockGroups(
    tx,
    input.facetGroups.map((link) => link.groupId)
  );
  const refused = linksRefusal(groups, input.facetGroups, new Set());
  if (refused !== null) return refused;
  await tx.query(
    'INSERT INTO product_types (slug, name_es, name_en, sort_order) VALUES (?, ?, ?, ?)',
    [input.slug, input.nameEs, input.nameEn, input.sortOrder]
  );
  const [row] = await tx.query<TypeRow>(
    'SELECT id, slug, name_es, name_en, sort_order, is_active FROM product_types WHERE slug = ?',
    [input.slug]
  );
  await linkGroups(tx, row.id, input.facetGroups);
  return { before: null, after: await typeById(tx, row) };
}

/**
 * Edits, retires or brings back a product type; its slug never changes. A list of properties
 * replaces its own. The products that have it keep it, retired or not.
 *
 * @param tx - The transaction of the request.
 * @param id - The type.
 * @param patch - The fields to change.
 * @returns The change, or why it was refused.
 */
export async function updateProductType(
  tx: TxQuery,
  id: number,
  patch: Partial<Omit<ProductType, 'id' | 'slug'>>
): Promise<Change<ProductType> | CatalogRefusal> {
  const { facetGroups, ...fields } = patch;
  // The properties first and the type after, the order a product is saved in (FC 147 P2).
  const groups = await lockGroups(
    tx,
    (facetGroups ?? []).map((link) => link.groupId)
  );
  const [row] = await tx.query<TypeRow>(
    'SELECT id, slug, name_es, name_en, sort_order, is_active FROM product_types WHERE id = ? FOR UPDATE',
    [id]
  );
  if (!row) return 'CAT_NOT_FOUND';
  const before = await typeById(tx, row);
  const had = new Set(before.facetGroups.map((link) => link.groupId));
  const refused = linksRefusal(groups, facetGroups ?? [], had);
  if (refused !== null) return refused;
  const next = { ...before, ...fields };
  await tx.query(
    'UPDATE product_types SET name_es = ?, name_en = ?, sort_order = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [next.nameEs, next.nameEn, next.sortOrder, next.isActive ? 1 : 0, id]
  );
  if (facetGroups === undefined) return { before, after: next };
  await tx.query(
    'DELETE FROM product_type_facet_groups WHERE product_type_id = ?',
    [id]
  );
  await linkGroups(tx, id, facetGroups);
  const { facetGroups: saved } = await typeById(tx, row);
  return { before, after: { ...next, facetGroups: saved } };
}
