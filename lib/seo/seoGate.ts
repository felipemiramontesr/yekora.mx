/**
 * T1.1 of FC 091: certifies the static export (`out/`). It reads its inputs in the order of its
 * truth table and returns the effect of the first one that fails.
 *
 * @module
 */

/** Outcome codes of T1.1. */
type SeoStaticCode =
  | 'SEO_STATIC_CERTIFIED'
  | 'SEO_METADATA_INVALID'
  | 'SEO_SITEMAP_MISMATCH'
  | 'SEO_ROBOTS_INVALID'
  | 'SEO_JSONLD_INVALID'
  | 'SEO_FAKE_RATINGS_FORBIDDEN';

/** Inputs of T1.1, in the order the gate reads them. */
export interface SeoStaticInputs {
  /** M: every indexable page has a unique title and description, canonical, hreflang and Open Graph. */
  metadataValid: boolean;
  /** S: sitemap.xml lists exactly the indexable pages. */
  sitemapExactMatch: boolean;
  /** R: robots.txt blocks every private page, no indexable one, and declares the sitemap. */
  robotsValid: boolean;
  /** J: every JSON-LD block is valid and states what the page shows. */
  jsonLdValidAndConsistent: boolean;
  /** N: no JSON-LD block carries AggregateRating or Review. */
  noRatingsPresent: boolean;
}

/** Verdict of a gate. */
interface GateVerdict<Code extends string> {
  /** Whether the gate certifies. */
  certified: boolean;
  /** The effect of the row. */
  code: Code;
}

/**
 * T1.1 · SeoStaticIntegrityGate(M, S, R, J, N): SeoCertified ⟺ M ∧ S ∧ R ∧ J ∧ N.
 *
 * @param inputs - M, S, R, J and N.
 */
export function evaluateSeoStaticIntegrity(
  inputs: SeoStaticInputs
): GateVerdict<SeoStaticCode> {
  const {
    metadataValid,
    sitemapExactMatch,
    robotsValid,
    jsonLdValidAndConsistent,
    noRatingsPresent,
  } = inputs;
  const failed = (code: SeoStaticCode) => ({ certified: false, code });
  if (!metadataValid) return failed('SEO_METADATA_INVALID');
  if (!sitemapExactMatch) return failed('SEO_SITEMAP_MISMATCH');
  if (!robotsValid) return failed('SEO_ROBOTS_INVALID');
  if (!jsonLdValidAndConsistent) return failed('SEO_JSONLD_INVALID');
  if (!noRatingsPresent) return failed('SEO_FAKE_RATINGS_FORBIDDEN');
  return { certified: true, code: 'SEO_STATIC_CERTIFIED' };
}
