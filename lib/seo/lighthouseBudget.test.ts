import { describe, expect, it } from 'vitest';
import { budgetOf, LIGHTHOUSE_RUNS } from './lighthouseBudget';

/** The part of a Lighthouse report the budget reads. */
function report(
  scores: { seo: number | null; perf: number | null; a11y: number | null },
  lcp: number | undefined,
  cls: number | undefined,
  tbt: number | undefined = 90
) {
  return {
    categories: {
      performance: { score: scores.perf },
      accessibility: { score: scores.a11y },
      seo: { score: scores.seo },
    },
    audits: {
      'largest-contentful-paint': { numericValue: lcp },
      'cumulative-layout-shift': { numericValue: cls },
      'total-blocking-time': { numericValue: tbt },
    },
  };
}

const good = report({ seo: 1, perf: 0.97, a11y: 1 }, 1800, 0);

describe('Lighthouse budget (FC 091 T1.2)', () => {
  it('runs each page three times', () => {
    expect(LIGHTHOUSE_RUNS).toBe(3);
  });

  /** The median of three identical runs: what one report measured. */
  const measured = (lhr: unknown) =>
    budgetOf([{ path: '/', reports: [lhr, lhr, lhr] }])[0].median;

  it('reads the scores in points, and LCP, CLS and TBT as measured', () => {
    expect(measured(good)).toEqual({
      seoScore: 100,
      performanceScore: 97,
      accessibilityScore: 100,
      lcpMs: 1800,
      cls: 0,
      tbtMs: 90,
    });
  });

  it('measures nothing from a report that is not one, or from a figure it lacks', () => {
    for (const lhr of [
      null,
      {},
      report({ seo: null, perf: 0.9, a11y: 1 }, 1000, 0),
      report({ seo: 1, perf: 0.9, a11y: 1 }, undefined, 0),
    ]) {
      expect(Object.values(measured(lhr)).some(Number.isNaN)).toBe(true);
    }
    expect(Object.values(measured({})).every(Number.isNaN)).toBe(true);
  });

  it('takes the median of the runs, and never averages a failed run away', () => {
    const lcpOf = (...lcps: number[]) =>
      budgetOf([
        {
          path: '/',
          reports: lcps.map((lcp) =>
            report({ seo: 1, perf: 1, a11y: 1 }, lcp, 0)
          ),
        },
      ])[0].median.lcpMs;
    expect(lcpOf(3, 1, 2)).toBe(2);
    expect(lcpOf(4, 1, 3, 2)).toBe(2.5);
    expect(lcpOf(1000, 9000, 1200)).toBe(1200);
    expect(lcpOf(1, Number.NaN, 2)).toBeNaN();
    expect(lcpOf()).toBeNaN();
  });

  it('certifies a page by the median of its three runs, so one slow run does not fail it', () => {
    const slow = report({ seo: 1, perf: 0.5, a11y: 1 }, 9000, 0.4);
    const [page] = budgetOf([{ path: '/', reports: [good, slow, good] }]);
    expect(page).toMatchObject({
      path: '/',
      certified: true,
      code: 'CWV_SEO_CERTIFIED',
      performance: 'WEB_VITALS_PASSED',
    });
    expect(page.median.lcpMs).toBe(1800);
  });

  it('fails a page whose median is over budget, naming the first budget it breaks', () => {
    const slow = report({ seo: 1, perf: 0.8, a11y: 1 }, 3000, 0);
    const pages = budgetOf([
      { path: '/catalogo/', reports: [slow, slow, good] },
      { path: '/vacia/', reports: [] },
    ]);
    expect(pages.map(({ code }) => code)).toEqual([
      'CWV_PERFORMANCE_LOW',
      'CWV_SEO_SCORE_LOW',
    ]);
    expect(pages.some(({ certified }) => certified)).toBe(false);
  });

  it('fails a page within FC 091 that breaks the tighter budget of FC 103 T1.3', () => {
    const shifting = report({ seo: 1, perf: 0.97, a11y: 1 }, 1800, 0.08);
    const blocking = report({ seo: 1, perf: 0.97, a11y: 1 }, 1800, 0, 350);
    const pages = budgetOf([
      { path: '/catalogo/', reports: [shifting, shifting, shifting] },
      { path: '/', reports: [blocking, blocking, good] },
    ]);
    expect(pages.map(({ code }) => code)).toEqual([
      'CWV_SEO_CERTIFIED',
      'CWV_SEO_CERTIFIED',
    ]);
    expect(pages.map(({ performance }) => performance)).toEqual([
      'CLS_BUDGET_EXCEEDED',
      'RESPONSIVENESS_BUDGET_EXCEEDED',
    ]);
    expect(pages.some(({ certified }) => certified)).toBe(false);
  });

  it('certifies a page under the TBT gate of FC 103 Enmienda 3 (250 ms), above its 200 ms target', () => {
    const near = report({ seo: 1, perf: 0.96, a11y: 1 }, 1052, 0, 239);
    const [page] = budgetOf([
      { path: '/disciplina/escalada/', reports: [near, near, near] },
    ]);
    expect(page).toMatchObject({
      performance: 'WEB_VITALS_PASSED',
      certified: true,
    });
  });
});
