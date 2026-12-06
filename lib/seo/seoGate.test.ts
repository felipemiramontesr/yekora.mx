import { describe, expect, it } from 'vitest';
import { evaluateSeoStaticIntegrity } from './seoGate';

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
