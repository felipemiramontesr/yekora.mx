/**
 * What the `seo-lighthouse` job concludes from Lighthouse (FC 091 T1.2, FC 103 T1.3): each page is
 * measured three times on a phone, the median of every figure is taken, and the median is judged
 * by `evaluateCoreWebVitalsSeo` and by the tighter `evaluatePerformanceBudget`. A median shrugs off the one slow run a shared CI
 * runner always has; a run Lighthouse could not complete counts as a failure, never as a pass.
 *
 * @module
 */
import { z } from 'zod';
import {
  evaluateCoreWebVitalsSeo,
  evaluatePerformanceBudget,
  type CoreWebVitalsInputs,
} from '@/lib/seo/seoGate';

/** What one run measured: the inputs of FC 091 T1.2 and the Total Blocking Time of FC 103 T1.3. */
type Measurement = CoreWebVitalsInputs & {
  /** Total Blocking Time, in milliseconds. */
  tbtMs: number;
};

/** Lighthouse runs per page; an odd number, so the median is one of the runs. */
export const LIGHTHOUSE_RUNS = 3;

const category = z.object({ score: z.number().nullable() });
const audit = z.object({ numericValue: z.number().optional() });

/** The part of a Lighthouse report (`lhr`) the budget reads. */
const reportSchema = z.object({
  categories: z.object({
    performance: category,
    accessibility: category,
    seo: category,
  }),
  audits: z.object({
    'largest-contentful-paint': audit,
    'cumulative-layout-shift': audit,
    'total-blocking-time': audit,
  }),
});

/** Reads a figure that may be missing: nothing measured is `NaN`, which no budget accepts. */
function figure(value: number | null | undefined): number {
  return value ?? Number.NaN;
}

/**
 * What one Lighthouse report measured. A report that does not have the expected shape (Lighthouse
 * changed, or the run failed) measures `NaN` everywhere.
 *
 * @param lhr - The parsed JSON report of one run.
 */
function measurementOf(lhr: unknown): Measurement {
  const parsed = reportSchema.safeParse(lhr);
  if (!parsed.success) {
    return {
      seoScore: Number.NaN,
      performanceScore: Number.NaN,
      accessibilityScore: Number.NaN,
      lcpMs: Number.NaN,
      cls: Number.NaN,
      tbtMs: Number.NaN,
    };
  }
  const { categories, audits } = parsed.data;
  // Lighthouse scores run from 0 to 1; the budget is in the points of its report.
  const points = (score: number | null) => Math.round(figure(score) * 100);
  return {
    seoScore: points(categories.seo.score),
    performanceScore: points(categories.performance.score),
    accessibilityScore: points(categories.accessibility.score),
    lcpMs: figure(audits['largest-contentful-paint'].numericValue),
    cls: figure(audits['cumulative-layout-shift'].numericValue),
    tbtMs: figure(audits['total-blocking-time'].numericValue),
  };
}

/**
 * Median of the figures of several runs. If any is `NaN` the median is: one failed run is never
 * averaged away.
 *
 * @param values - One figure per run.
 */
function medianOf(values: readonly number[]): number {
  if (values.length === 0 || values.some(Number.isNaN)) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** One page, measured. */
export interface PageRuns {
  /** Its path. */
  path: string;
  /** The parsed report of each run. */
  reports: readonly unknown[];
}

/** The verdict on one page. */
interface PageBudget {
  /** Its path. */
  path: string;
  /** The median of each figure. */
  median: Measurement;
  /** The effect of FC 091 T1.2 on it. */
  code: ReturnType<typeof evaluateCoreWebVitalsSeo>['code'];
  /** The effect of FC 103 T1.3 on it. */
  performance: ReturnType<typeof evaluatePerformanceBudget>['code'];
  /** Whether it is within both budgets. */
  certified: boolean;
}

/**
 * Judges every page by the median of its runs, against both budgets. A page with no run has no median, and no median
 * is within any budget.
 *
 * @param pages - The reports of each page.
 */
export function budgetOf(pages: readonly PageRuns[]): PageBudget[] {
  return pages.map(({ path, reports }) => {
    const runs = reports.map(measurementOf);
    const median: Measurement = {
      seoScore: medianOf(runs.map((run) => run.seoScore)),
      performanceScore: medianOf(runs.map((run) => run.performanceScore)),
      accessibilityScore: medianOf(runs.map((run) => run.accessibilityScore)),
      lcpMs: medianOf(runs.map((run) => run.lcpMs)),
      cls: medianOf(runs.map((run) => run.cls)),
      tbtMs: medianOf(runs.map((run) => run.tbtMs)),
    };
    const seo = evaluateCoreWebVitalsSeo(median);
    const speed = evaluatePerformanceBudget({
      lcpMs: median.lcpMs,
      cls: median.cls,
      responsiveness: { metric: 'TBT', ms: median.tbtMs },
    });
    return {
      path,
      median,
      code: seo.code,
      performance: speed.code,
      certified: seo.certified && speed.certified,
    };
  });
}
