/**
 * The four gates of product types and properties (FC 147), each one a truth table of the contract
 * and a definition of its Lean proof: what a type may ask for, what a product may be saved with,
 * what a property may become, and what the store may show. The API reads them before it writes
 * (apps/api/src/services/catalogAdmin.ts and catalogProducts.ts); the fourth is also the condition
 * of the public reading, written in SQL (apps/api/src/services/catalog.ts).
 *
 * @module
 */

/** What a property is: an axis the variants of a product differ by, or something it describes. */
export const FACET_ROLES = ['variant_axis', 'descriptive'] as const;

/** One of {@link FACET_ROLES}. */
export type FacetRole = (typeof FACET_ROLES)[number];

/**
 * T1.1 · ProductTypeFacetLinkValid(E, A, D, R) ⟺ E ∧ A ∧ ¬(D ∧ R): whether a type may ask for a
 * property. One that needs a document is never required: a product without its certificate must
 * still be saved, only without showing it.
 *
 * @param exists - E: the property exists.
 * @param addedActive - A: it is active, or the type already had it.
 * @param needsDocument - D: its values need a supporting document.
 * @param required - R: the type requires it.
 * @returns Whether the link is saved.
 */
export function isProductTypeFacetLinkValid(
  exists: boolean,
  addedActive: boolean,
  needsDocument: boolean,
  required: boolean
): boolean {
  return exists && addedActive && !(needsDocument && required);
}

/**
 * T1.2 · ProductFacetSelectionValid(A, V, R, D) ⟺ A ∧ V ∧ R ∧ D: whether a product is saved with
 * these values. Read when it is created and when its type, its values or their documents change;
 * a change of price or name never reads it.
 *
 * @param addedActive - A: every value added exists and is active, and so is its property.
 * @param singleAxis - V: no variant axis has more than one active value.
 * @param requiredPresent - R: every active property its active type requires has an active value.
 * @param documented - D: every value that needs a document has one, and no document is left over.
 * @returns Whether the product is saved.
 */
export function isProductFacetSelectionValid(
  addedActive: boolean,
  singleAxis: boolean,
  requiredPresent: boolean,
  documented: boolean
): boolean {
  return addedActive && singleAxis && requiredPresent && documented;
}

/**
 * T1.3 · FacetGroupRoleTransitionValid(X, D, M, Q) ⟺ ¬(X ∧ D) ∧ ¬(X ∧ M) ∧ ¬(D ∧ Q): whether a
 * property may end up like this, or a value of it come back.
 *
 * @param variantAxis - X: it ends up as a variant axis.
 * @param needsDocument - D: it ends up needing a document.
 * @param multiValued - M: some product would have more than one active value of it.
 * @param requiredByType - Q: some type requires it.
 * @returns Whether the change is saved.
 */
export function isFacetGroupRoleTransitionValid(
  variantAxis: boolean,
  needsDocument: boolean,
  multiValued: boolean,
  requiredByType: boolean
): boolean {
  return (
    !(variantAxis && needsDocument) &&
    !(variantAxis && multiValued) &&
    !(needsDocument && requiredByType)
  );
}

/**
 * T1.4 · PropertyPubliclyVisible(A, V, D, E) ⟺ A ∧ V ∧ (¬D ∨ E): whether the store shows a value of
 * a product. It fails closed: a certificate without its document is never shown.
 *
 * @param groupActive - A: the property is active.
 * @param valueActive - V: the value is active.
 * @param needsDocument - D: the property needs a document.
 * @param hasDocument - E: this product has the document of this value.
 * @returns Whether a buyer sees it.
 */
export function isPropertyPubliclyVisible(
  groupActive: boolean,
  valueActive: boolean,
  needsDocument: boolean,
  hasDocument: boolean
): boolean {
  return groupActive && valueActive && (!needsDocument || hasDocument);
}
