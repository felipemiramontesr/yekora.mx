/**
 * Whether the actions on the list of products may run (FC 117 T1.3): a list still reloading
 * after a save shows the product as it was, so opening it then would edit stale data. The
 * backoffice keeps «Galería», «Editar», «Retirar/Reactivar» and «Nuevo producto» off until the
 * list is fresh, nothing is being saved and no editor is open.
 *
 * @module
 */

/** What the list knows when it draws its actions. */
interface ProductListState {
  /** L: the list answered and is not reloading. */
  listReady: boolean;
  /** S: no change is being saved. */
  idle: boolean;
  /** B: neither the editor nor the gallery is open. */
  closed: boolean;
}

/** The verdict of {@link decideProductActionReady}. */
type ProductActionVerdict =
  | 'PRODUCT_ACTION_ALLOWED'
  | 'PRODUCT_EDITOR_OPEN'
  | 'PRODUCT_MUTATION_IN_FLIGHT'
  | 'PRODUCT_LIST_RELOADING';

/**
 * T1.3 · ProductActionReadyGate(L, S, B).
 *
 * @param state - L, S and B.
 * @returns `PRODUCT_ACTION_ALLOWED` only when L ∧ S ∧ B; otherwise the first input that fails.
 */
export function decideProductActionReady(
  state: ProductListState
): ProductActionVerdict {
  if (!state.listReady) return 'PRODUCT_LIST_RELOADING';
  if (!state.idle) return 'PRODUCT_MUTATION_IN_FLIGHT';
  return state.closed ? 'PRODUCT_ACTION_ALLOWED' : 'PRODUCT_EDITOR_OPEN';
}
