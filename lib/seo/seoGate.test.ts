import { describe, expect, it } from 'vitest';
import {
  CWV_MAX_CLS,
  CWV_MAX_LCP_MS,
  CWV_MIN_A11Y,
  CWV_MIN_PERF,
  CWV_MIN_SEO,
  evaluateCoreWebVitalsSeo,
  evaluateMediaBudget,
  evaluatePerformanceBudget,
  evaluateReviewJsonLdTruth,
  evaluateSeoStaticIntegrity,
  MEDIA_IMAGE_AUDITS,
  MEDIA_MAX_IMAGE_BYTES,
  PERF_MAX_CLS,
  PERF_MAX_INP_MS,
  PERF_MAX_TBT_MS,
  PERF_TBT_TARGET_MS,
} from './seoGate';

type SeoStaticCode = ReturnType<typeof evaluateSeoStaticIntegrity>['code'];

/** Every combination of n booleans, ⊤ first, in the order of the FC tables. */
function combinations(n: number): boolean[][] {
  return Array.from({ length: 2 ** n }, (_, row) =>
    Array.from({ length: n }, (_, bit) => ((row >> (n - 1 - bit)) & 1) === 0)
  );
}

describe('T1.1 · SeoStaticIntegrityGate(M, S, R, J, N) — 32 rows', () => {
  const expected = ([m, s, r, j, n]: boolean[]): SeoStaticCode => {
    if (!m) return 'SEO_METADATA_INVALID';
    if (!s) return 'SEO_SITEMAP_MISMATCH';
    if (!r) return 'SEO_ROBOTS_INVALID';
    if (!j) return 'SEO_JSONLD_INVALID';
    if (!n) return 'SEO_FAKE_RATINGS_FORBIDDEN';
    return 'SEO_STATIC_CERTIFIED';
  };
  const rows = combinations(5);
  it('has the 32 rows of the table', () => {
    expect(rows).toHaveLength(32);
  });
  it.each(rows)('M=%s S=%s R=%s J=%s N=%s', (m, s, r, j, n) => {
    const code = expected([m, s, r, j, n]);
    expect(
      evaluateSeoStaticIntegrity({
        metadataValid: m,
        sitemapExactMatch: s,
        robotsValid: r,
        jsonLdValidAndConsistent: j,
        noRatingsPresent: n,
      })
    ).toEqual({ certified: m && s && r && j && n, code });
  });
});

describe('T1.2 · CoreWebVitalsSeoGate(S, P, A, V) — 16 rows', () => {
  it('keeps the budgets of the FC', () => {
    expect([CWV_MIN_SEO, CWV_MIN_PERF, CWV_MIN_A11Y]).toEqual([100, 90, 95]);
    expect([CWV_MAX_LCP_MS, CWV_MAX_CLS]).toEqual([2500, 0.1]);
  });

  const good = {
    seoScore: 100,
    performanceScore: 90,
    accessibilityScore: 95,
    lcpMs: 2500,
    cls: 0.1,
  };
  const bad = {
    seoScore: 99,
    performanceScore: 89,
    accessibilityScore: 94,
    lcpMs: 2501,
    cls: 0.11,
  };
  const rows = combinations(4);
  it('has the 16 rows of the table', () => {
    expect(rows).toHaveLength(16);
  });
  it.each(rows)('S=%s P=%s A=%s V=%s', (s, p, a, v) => {
    const code = (() => {
      if (!s) return 'CWV_SEO_SCORE_LOW';
      if (!p) return 'CWV_PERFORMANCE_LOW';
      if (!a) return 'CWV_A11Y_SCORE_LOW';
      if (!v) return 'CWV_VITALS_EXCEEDED';
      return 'CWV_SEO_CERTIFIED';
    })();
    expect(
      evaluateCoreWebVitalsSeo({
        seoScore: s ? good.seoScore : bad.seoScore,
        performanceScore: p ? good.performanceScore : bad.performanceScore,
        accessibilityScore: a
          ? good.accessibilityScore
          : bad.accessibilityScore,
        lcpMs: v ? good.lcpMs : bad.lcpMs,
        cls: v ? good.cls : bad.cls,
      })
    ).toEqual({ certified: s && p && a && v, code });
  });

  it('fails the vitals when only one of LCP and CLS is over budget', () => {
    expect(evaluateCoreWebVitalsSeo({ ...good, lcpMs: 2501 }).code).toBe(
      'CWV_VITALS_EXCEEDED'
    );
    expect(evaluateCoreWebVitalsSeo({ ...good, cls: 0.1001 }).code).toBe(
      'CWV_VITALS_EXCEEDED'
    );
  });

  it('never certifies a measurement that is not a number', () => {
    expect(evaluateCoreWebVitalsSeo({ ...good, seoScore: NaN }).code).toBe(
      'CWV_SEO_SCORE_LOW'
    );
    expect(evaluateCoreWebVitalsSeo({ ...good, lcpMs: NaN }).code).toBe(
      'CWV_VITALS_EXCEEDED'
    );
    expect(evaluateCoreWebVitalsSeo({ ...good, cls: NaN }).code).toBe(
      'CWV_VITALS_EXCEEDED'
    );
  });
});

describe('FC 103 T1.3 · PerformanceBudgetGate(L, C, R) — 8 rows', () => {
  const tbt = (ms: number) => ({ metric: 'TBT' as const, ms });
  const within = { lcpMs: 2500, cls: 0.05, responsiveness: tbt(250) };
  const beyond = { lcpMs: 2501, cls: 0.0501, responsiveness: tbt(251) };
  const expected = ([l, c, r]: boolean[]) => {
    if (!l) return 'LCP_BUDGET_EXCEEDED';
    if (!c) return 'CLS_BUDGET_EXCEEDED';
    if (!r) return 'RESPONSIVENESS_BUDGET_EXCEEDED';
    return 'WEB_VITALS_PASSED';
  };
  it.each(combinations(3))('L=%s C=%s R=%s', (l, c, r) => {
    expect(
      evaluatePerformanceBudget({
        lcpMs: l ? within.lcpMs : beyond.lcpMs,
        cls: c ? within.cls : beyond.cls,
        responsiveness: r ? within.responsiveness : beyond.responsiveness,
      })
    ).toEqual({ certified: l && c && r, code: expected([l, c, r]) });
  });

  it('is tighter than FC 091 on CLS, and never passes what was not measured', () => {
    expect(PERF_MAX_CLS).toBeLessThan(CWV_MAX_CLS);
    for (const [field, code] of [
      ['lcpMs', 'LCP_BUDGET_EXCEEDED'],
      ['cls', 'CLS_BUDGET_EXCEEDED'],
    ] as const) {
      expect(
        evaluatePerformanceBudget({ ...within, [field]: Number.NaN }).code
      ).toBe(code);
    }
    expect(
      evaluatePerformanceBudget({ ...within, responsiveness: tbt(Number.NaN) })
        .code
    ).toBe('RESPONSIVENESS_BUDGET_EXCEEDED');
  });

  it('Enmienda 3: TBT gates at 250 ms with 200 ms as a target only, and INP stays at 200 ms', () => {
    expect([PERF_MAX_TBT_MS, PERF_TBT_TARGET_MS, PERF_MAX_INP_MS]).toEqual([
      250, 200, 200,
    ]);
    const inp = (ms: number) => ({ metric: 'INP' as const, ms });
    const verdict = (responsiveness: { metric: 'TBT' | 'INP'; ms: number }) =>
      evaluatePerformanceBudget({ ...within, responsiveness }).code;
    expect(verdict(tbt(239))).toBe('WEB_VITALS_PASSED');
    expect(verdict(inp(200))).toBe('WEB_VITALS_PASSED');
    expect(verdict(inp(201))).toBe('RESPONSIVENESS_BUDGET_EXCEEDED');
    expect(verdict(inp(Number.NaN))).toBe('RESPONSIVENESS_BUDGET_EXCEEDED');
  });
});

describe('FC 094 T1.3 · ReviewJsonLdTruthGate(C, V, S) — 8 rows', () => {
  const expected = ([c, v, s]: boolean[]) => {
    if (!c) return 'JSONLD_REVIEWS_OMITTED';
    if (!v) return 'JSONLD_REVIEWS_MISMATCH';
    if (!s) return 'JSONLD_REVIEWS_UNSAFE';
    return 'JSONLD_REVIEWS_EMITTED';
  };
  it.each(combinations(3))('C=%s V=%s S=%s', (c, v, s) => {
    expect(
      evaluateReviewJsonLdTruth({
        hasPublishedReviews: c,
        visibleInHtml: v,
        sanitizedAndMinimal: s,
      })
    ).toEqual({ certified: c && v && s, code: expected([c, v, s]) });
  });
});

describe('FC 105 F3b · T1.6 · LighthouseMediaBudgetGate(P, B, A) — 8 rows', () => {
  type MediaCode = ReturnType<typeof evaluateMediaBudget>['code'];
  const expected = ([p, b, a]: boolean[]): MediaCode => {
    if (!p) return 'MEDIA_PHOTO_NOT_LOADED';
    if (!b) return 'MEDIA_BYTES_EXCEEDED';
    if (!a) return 'MEDIA_AUDITS_FAILED';
    return 'MEDIA_BUDGET_PASSED';
  };

  it.each(combinations(3))('P=%s · B=%s · A=%s', (p, b, a) => {
    // FC 118 T1.1: P is the photo itself, so the bytes of other images never stand for it.
    const verdict = evaluateMediaBudget({
      expectsPhoto: true,
      leadPhotoLoaded: p,
      imageBytes: b ? MEDIA_MAX_IMAGE_BYTES : MEDIA_MAX_IMAGE_BYTES + 1,
      imageAuditFailures: a ? 0 : 1,
    });
    expect(verdict).toEqual({
      certified: p && b && a,
      code: expected([p, b, a]),
    });
  });

  it('lets a page without a photo pass P, and fails what was not measured', () => {
    expect(
      evaluateMediaBudget({
        expectsPhoto: false,
        leadPhotoLoaded: false,
        imageBytes: 0,
        imageAuditFailures: 0,
      }).code
    ).toBe('MEDIA_BUDGET_PASSED');
    expect(
      evaluateMediaBudget({
        expectsPhoto: false,
        leadPhotoLoaded: false,
        imageBytes: Number.NaN,
        imageAuditFailures: 0,
      }).code
    ).toBe('MEDIA_BYTES_EXCEEDED');
    expect(
      evaluateMediaBudget({
        expectsPhoto: true,
        leadPhotoLoaded: true,
        imageBytes: 1,
        imageAuditFailures: Number.NaN,
      }).code
    ).toBe('MEDIA_AUDITS_FAILED');
    expect(MEDIA_MAX_IMAGE_BYTES).toBe(512_000);
    expect(MEDIA_IMAGE_AUDITS).toEqual([
      'image-delivery-insight',
      'unsized-images',
    ]);
  });
});
