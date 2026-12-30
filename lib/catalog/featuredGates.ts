/**
 * The three gates of «Destacados por disciplina» (FC 144), each one a truth table of the contract
 * and a definition of its Lean proof. The first two decide who enters a discipline while the
 * build shares out the products (lib/catalog/featuredAllocation.ts); the third, what the
 * backoffice may save (apps/api/src/services/catalogProducts.ts).
 *
 * @module
 */

/** What T1.1 answers about one product featured by hand. */
type ManualPinVerdict = 'MANUAL_PIN_PLACED' | 'MANUAL_PIN_SKIPPED';

/**
 * T1.1 · ManualPinEligible(F, S, V, C) ⟺ F ∧ S ∧ V ∧ C: whether a product featured by hand takes a
 * place in a discipline. One without stock, or whose date passed, is skipped without a word: the
 * console already warned who featured it.
 *
 * @param featuredHere - F: it is featured by hand in this discipline, and belongs to it.
 * @param inStock - S: the store that supplies the web has units of it.
 * @param inForce - V: it has no end date, or that day has not ended in Mexico City.
 * @param hasRoom - C: the discipline has fewer than four products.
 * @returns The effect of the row.
 */
export function judgeManualPin(
  featuredHere: boolean,
  inStock: boolean,
  inForce: boolean,
  hasRoom: boolean
): ManualPinVerdict {
  return featuredHere && inStock && inForce && hasRoom
    ? 'MANUAL_PIN_PLACED'
    : 'MANUAL_PIN_SKIPPED';
}

/** What T1.2 answers about one product nobody placed. */
type AutoCandidateVerdict =
  'AUTO_CANDIDATE_ELIGIBLE' | 'AUTO_CANDIDATE_SKIPPED';

/**
 * T1.2 · AutoCandidateEligible(S, U, C) ⟺ S ∧ ¬U ∧ C: whether a product may enter a discipline by
 * itself.
 *
 * @param inStock - S: the store that supplies the web has units of it.
 * @param used - U: some discipline already shows it; no product is shown twice.
 * @param hasRoom - C: the discipline has fewer than four products.
 * @returns The effect of the row.
 */
export function judgeAutoCandidate(
  inStock: boolean,
  used: boolean,
  hasRoom: boolean
): AutoCandidateVerdict {
  return inStock && !used && hasRoom
    ? 'AUTO_CANDIDATE_ELIGIBLE'
    : 'AUTO_CANDIDATE_SKIPPED';
}

/** What T1.3 answers about a product being saved. */
type PinWriteVerdict = 'PIN_WRITE_ALLOWED' | 'PIN_WRITE_REJECTED';

/**
 * T1.3 · ManualPinWriteValid(B, M, D) ⟺ B ∧ M ∧ D: whether the API saves what a request says about
 * featuring a product. The unique key of migration 043 refuses a second discipline as well; this
 * gate answers before the database has to.
 *
 * @param atMostOne - B: it features the product in one discipline at most.
 * @param member - M: that discipline is active and one of the product's, or there is none.
 * @param dated - D: there is no end date, or it comes with the discipline it ends.
 * @returns The effect of the row.
 */
export function judgePinWrite(
  atMostOne: boolean,
  member: boolean,
  dated: boolean
): PinWriteVerdict {
  return atMostOne && member && dated
    ? 'PIN_WRITE_ALLOWED'
    : 'PIN_WRITE_REJECTED';
}
