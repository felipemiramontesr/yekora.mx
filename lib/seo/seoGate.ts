/**
 * The SEO gates of FC 091 that judge the build, T1.1 for the static export (`out/`) and T1.2 for
 * the Lighthouse budget of a phone, and the tighter performance budget of FC 103 T1.3. Each reads its inputs in the order of its truth table and
 * returns the effect of the first one that fails.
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
  /** N: no JSON-LD block carries AggregateRating or Review that the page does not truly show (T1.3). */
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

/** Lowest Lighthouse SEO score a page may have (FC 091 T1.2 S). */
export const CWV_MIN_SEO = 100;

/** Lowest Lighthouse performance score on a phone (FC 091 T1.2 P). */
export const CWV_MIN_PERF = 90;

/** Lowest Lighthouse accessibility score (FC 091 T1.2 A). */
export const CWV_MIN_A11Y = 95;

/** Slowest Largest Contentful Paint, in milliseconds (FC 091 T1.2 V; FC 043 T0.1). */
export const CWV_MAX_LCP_MS = 2500;

/** Largest Cumulative Layout Shift (FC 091 T1.2 V; FC 043 T0.1). */
export const CWV_MAX_CLS = 0.1;

/** Outcome codes of T1.2. */
type CoreWebVitalsCode =
  | 'CWV_SEO_CERTIFIED'
  | 'CWV_SEO_SCORE_LOW'
  | 'CWV_PERFORMANCE_LOW'
  | 'CWV_A11Y_SCORE_LOW'
  | 'CWV_VITALS_EXCEEDED';

/** What Lighthouse measured on a phone: scores out of 100, LCP in ms, CLS unitless. */
export interface CoreWebVitalsInputs {
  /** SEO category score. */
  seoScore: number;
  /** Performance category score. */
  performanceScore: number;
  /** Accessibility category score. */
  accessibilityScore: number;
  /** Largest Contentful Paint. */
  lcpMs: number;
  /** Cumulative Layout Shift. */
  cls: number;
}

/**
 * T1.2 · CoreWebVitalsSeoGate(S, P, A, V): VitalsCertified ⟺ S ∧ P ∧ A ∧ V, with S the SEO score,
 * P the performance score, A the accessibility score and V the vitals (LCP and CLS) within
 * budget. A measurement that is not a number fails its row, so a run that produced nothing never
 * certifies.
 *
 * @param inputs - The medians Lighthouse measured for one page.
 */
export function evaluateCoreWebVitalsSeo(
  inputs: CoreWebVitalsInputs
): GateVerdict<CoreWebVitalsCode> {
  const { seoScore, performanceScore, accessibilityScore, lcpMs, cls } = inputs;
  const failed = (code: CoreWebVitalsCode) => ({ certified: false, code });
  // `NaN` is neither below nor above anything, so it is named: nothing measured fails.
  const under = (value: number, least: number) =>
    Number.isNaN(value) || value < least;
  const over = (value: number, most: number) =>
    Number.isNaN(value) || value > most;
  if (under(seoScore, CWV_MIN_SEO)) return failed('CWV_SEO_SCORE_LOW');
  if (under(performanceScore, CWV_MIN_PERF))
    return failed('CWV_PERFORMANCE_LOW');
  if (under(accessibilityScore, CWV_MIN_A11Y))
    return failed('CWV_A11Y_SCORE_LOW');
  if (over(lcpMs, CWV_MAX_LCP_MS) || over(cls, CWV_MAX_CLS))
    return failed('CWV_VITALS_EXCEEDED');
  return { certified: true, code: 'CWV_SEO_CERTIFIED' };
}

/** Largest Cumulative Layout Shift of FC 103 T1.3, half of FC 091's: nothing on the page moves. */
export const PERF_MAX_CLS = 0.05;

/**
 * Most Total Blocking Time of a public page in the CI laboratory, in milliseconds (FC 103 T1.3 R,
 * Enmienda 3). Lighthouse loads a page without touching it, so it cannot measure INP: on the
 * public pages R is its TBT, the laboratory stand-in, on a phone, median of 5 runs (FC 105 F3b).
 */
export const PERF_MAX_TBT_MS = 250;

/**
 * The TBT the public pages aim at (FC 103 Enmienda 3): a declared target, not a gate. The work to
 * reach it (zod loaded on demand, prices formatted on the server) is K-105.
 */
export const PERF_TBT_TARGET_MS = 200;

/**
 * Longest wait of a touch in the account area, in milliseconds (FC 103 T1.3 R): INP, measured
 * where people do touch, in e2e/ux-navigation-tables.spec.ts.
 */
export const PERF_MAX_INP_MS = 200;

/** The gate of each measure of R. */
const RESPONSIVENESS_BUDGET = {
  TBT: PERF_MAX_TBT_MS,
  INP: PERF_MAX_INP_MS,
} as const;

/** Outcome codes of FC 103 T1.3. */
type PerformanceBudgetCode =
  | 'WEB_VITALS_PASSED'
  | 'LCP_BUDGET_EXCEEDED'
  | 'CLS_BUDGET_EXCEEDED'
  | 'RESPONSIVENESS_BUDGET_EXCEEDED';

/** What FC 103 T1.3 reads of a page, in the order it reads them. */
interface PerformanceBudgetInputs {
  /** L: Largest Contentful Paint, in milliseconds. */
  lcpMs: number;
  /** C: Cumulative Layout Shift. */
  cls: number;
  /**
   * R: how long the page keeps a touch waiting, in milliseconds, and how it was measured: TBT
   * under Lighthouse on the public pages, INP in the account area.
   */
  responsiveness: { metric: keyof typeof RESPONSIVENESS_BUDGET; ms: number };
}

/**
 * FC 103 T1.3 · PerformanceBudgetGate(L, C, R): WebVitalsPassed ⟺ L ∧ C ∧ R, read in that order:
 * LCP ≤ {@link CWV_MAX_LCP_MS}, CLS ≤ {@link PERF_MAX_CLS} and the responsiveness within the gate
 * of its measure: TBT ≤ {@link PERF_MAX_TBT_MS}, INP ≤ {@link PERF_MAX_INP_MS}. A figure that was
 * not measured fails its row.
 *
 * @param inputs - L, C and R.
 */
export function evaluatePerformanceBudget(
  inputs: PerformanceBudgetInputs
): GateVerdict<PerformanceBudgetCode> {
  const { lcpMs, cls, responsiveness } = inputs;
  const failed = (code: PerformanceBudgetCode) => ({ certified: false, code });
  const over = (value: number, most: number) =>
    Number.isNaN(value) || value > most;
  if (over(lcpMs, CWV_MAX_LCP_MS)) return failed('LCP_BUDGET_EXCEEDED');
  if (over(cls, PERF_MAX_CLS)) return failed('CLS_BUDGET_EXCEEDED');
  if (over(responsiveness.ms, RESPONSIVENESS_BUDGET[responsiveness.metric]))
    return failed('RESPONSIVENESS_BUDGET_EXCEEDED');
  return { certified: true, code: 'WEB_VITALS_PASSED' };
}

/** The most bytes of images one measured page may transfer (FC 105 F3b, T1.6 B): 500 KiB. */
export const MEDIA_MAX_IMAGE_BYTES = 512_000;

/**
 * The image audits of T1.6 A, as Lighthouse 13 names them: `image-delivery-insight` holds what
 * Lighthouse 12 checked apart (an image larger than shown, a format older than WebP or AVIF, a
 * compression too light) and `unsized-images` the boxes without width and height.
 */
export const MEDIA_IMAGE_AUDITS = [
  'image-delivery-insight',
  'unsized-images',
] as const;

/** Outcome codes of T1.6. */
type MediaBudgetCode =
  | 'MEDIA_BUDGET_PASSED'
  | 'MEDIA_PHOTO_NOT_LOADED'
  | 'MEDIA_BYTES_EXCEEDED'
  | 'MEDIA_AUDITS_FAILED';

/** What T1.6 reads of a page, in the order it reads them. */
interface MediaBudgetInputs {
  /** Whether the page shows a product photo (its first, the largest paint). */
  expectsPhoto: boolean;
  /** Whether that photo itself was downloaded: no other image stands for it (FC 118 T1.1). */
  leadPhotoLoaded: boolean;
  /** Bytes of images the page transferred; `NaN` when not measured. */
  imageBytes: number;
  /** How many image audits did not pass; `NaN` when not measured. */
  imageAuditFailures: number;
}

/**
 * FC 105 F3b · T1.6 · LighthouseMediaBudgetGate(P, B, A): MediaBudgetPassed ⟺ P ∧ B ∧ A, read in
 * that order: P, a page that shows a photo downloaded that photo (`MEDIA_PHOTO_NOT_LOADED`
 * otherwise; a page without a photo passes P). Until FC 118 any image byte passed P, so the
 * thumbnails of the strip hid a photo that answered 404; B, at most {@link MEDIA_MAX_IMAGE_BYTES}
 * (`MEDIA_BYTES_EXCEEDED`); A, every audit of {@link MEDIA_IMAGE_AUDITS} passed
 * (`MEDIA_AUDITS_FAILED`). A figure that was not measured fails its row.
 *
 * @param inputs - P, B and A.
 */
export function evaluateMediaBudget(
  inputs: MediaBudgetInputs
): GateVerdict<MediaBudgetCode> {
  const { expectsPhoto, leadPhotoLoaded, imageBytes, imageAuditFailures } =
    inputs;
  const failed = (code: MediaBudgetCode) => ({ certified: false, code });
  if (expectsPhoto && !leadPhotoLoaded) return failed('MEDIA_PHOTO_NOT_LOADED');
  if (Number.isNaN(imageBytes) || imageBytes > MEDIA_MAX_IMAGE_BYTES)
    return failed('MEDIA_BYTES_EXCEEDED');
  if (imageAuditFailures !== 0) return failed('MEDIA_AUDITS_FAILED');
  return { certified: true, code: 'MEDIA_BUDGET_PASSED' };
}

/** Outcome codes of T1.3. */
type ReviewJsonLdCode =
  | 'JSONLD_REVIEWS_EMITTED'
  | 'JSONLD_REVIEWS_OMITTED'
  | 'JSONLD_REVIEWS_MISMATCH'
  | 'JSONLD_REVIEWS_UNSAFE';

/** Inputs of T1.3, in the order the gate reads them. */
interface ReviewJsonLdInputs {
  /** C: the product has at least one published review in the snapshot. */
  hasPublishedReviews: boolean;
  /** V: the rating, the count and the reviews stated match what the static HTML shows. */
  visibleInHtml: boolean;
  /** S: the texts are escaped and the author is the minimum (first name and initial). */
  sanitizedAndMinimal: boolean;
}

/**
 * T1.3 · ReviewJsonLdTruthGate(C, V, S): EmitReviewJsonLd ⟺ C ∧ V ∧ S.
 *
 * @param inputs - C, V and S.
 */
export function evaluateReviewJsonLdTruth(
  inputs: ReviewJsonLdInputs
): GateVerdict<ReviewJsonLdCode> {
  const { hasPublishedReviews, visibleInHtml, sanitizedAndMinimal } = inputs;
  const failed = (code: ReviewJsonLdCode) => ({ certified: false, code });
  if (!hasPublishedReviews) return failed('JSONLD_REVIEWS_OMITTED');
  if (!visibleInHtml) return failed('JSONLD_REVIEWS_MISMATCH');
  if (!sanitizedAndMinimal) return failed('JSONLD_REVIEWS_UNSAFE');
  return { certified: true, code: 'JSONLD_REVIEWS_EMITTED' };
}
