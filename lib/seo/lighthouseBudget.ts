/**
 * What the `seo-lighthouse` job concludes from Lighthouse (FC 091 T1.2, FC 103 T1.3, FC 105 T1.6):
 * each page is measured five times on a phone, the median of every figure is taken, and the median
 * is judged by `evaluateCoreWebVitalsSeo`, by the tighter `evaluatePerformanceBudget` and by
 * `evaluateMediaBudget` (the photos of the E2E catalog, served by the site). A median shrugs off
 * the slow runs a shared CI runner always has, and the spread of TBT is kept for the log; a run
 * Lighthouse could not complete counts as a failure, never as a pass.
 *
 * @module
 */
import { z } from 'zod';
import {
  evaluateCoreWebVitalsSeo,
  evaluateMediaBudget,
  evaluatePerformanceBudget,
  MEDIA_IMAGE_AUDITS,
  type CoreWebVitalsInputs,
} from '@/lib/seo/seoGate';
import { deliveryStands } from '@/lib/seo/imageDelivery';

/**
 * What one run measured: the inputs of FC 091 T1.2, the Total Blocking Time of FC 103 T1.3 and the
 * images of FC 105 T1.6.
 */
type Measurement = CoreWebVitalsInputs & {
  /** Total Blocking Time, in milliseconds. */
  tbtMs: number;
  /** Bytes of images transferred. */
  imageBytes: number;
  /** How many image audits did not pass. */
  imageAuditFailures: number;
};

/**
 * Lighthouse runs per page; an odd number, so the median is one of the runs. Five since FC 105
 * F3b: three let one noisy runner swing TBT by a hundred milliseconds on the same build.
 */
export const LIGHTHOUSE_RUNS = 5;

const category = z.object({ score: z.number().nullable() });
const audit = z.object({ numericValue: z.number().optional() });

/** An audit judged by its score; one that does not apply to the page passes. */
const judged = z.object({
  score: z.number().nullable(),
  scoreDisplayMode: z.string(),
});

/** Modes in which an audit has nothing to object to. */
const NOTHING_TO_JUDGE = new Set(['notApplicable', 'informative', 'manual']);

/** The transfer of each kind of resource. */
const resourceSummary = z.object({
  details: z.object({
    items: z.array(
      z.object({ resourceType: z.string(), transferSize: z.number() })
    ),
  }),
});

/** The part of a Lighthouse report (`lhr`) the budget reads. */
const reportSchema = z.object({
  configSettings: z.object({
    screenEmulation: z.object({ deviceScaleFactor: z.number() }),
  }),
  categories: z.object({
    performance: category,
    accessibility: category,
    seo: category,
  }),
  audits: z.object({
    'largest-contentful-paint': audit,
    'cumulative-layout-shift': audit,
    'total-blocking-time': audit,
    'resource-summary': resourceSummary,
    'image-delivery-insight': judged.extend({
      details: z.unknown().optional(),
    }),
    'unsized-images': judged,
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
      imageBytes: Number.NaN,
      imageAuditFailures: Number.NaN,
    };
  }
  const { configSettings, categories, audits } = parsed.data;
  const ratio = configSettings.screenEmulation.deviceScaleFactor;
  // Lighthouse scores run from 0 to 1; the budget is in the points of its report.
  const points = (score: number | null) => Math.round(figure(score) * 100);
  return {
    seoScore: points(categories.seo.score),
    performanceScore: points(categories.performance.score),
    accessibilityScore: points(categories.accessibility.score),
    lcpMs: figure(audits['largest-contentful-paint'].numericValue),
    cls: figure(audits['cumulative-layout-shift'].numericValue),
    tbtMs: figure(audits['total-blocking-time'].numericValue),
    imageBytes:
      audits['resource-summary'].details.items.find(
        (item) => item.resourceType === 'image'
      )?.transferSize ?? 0,
    imageAuditFailures: MEDIA_IMAGE_AUDITS.filter((name) => {
      const { score, scoreDisplayMode } = audits[name];
      return !NOTHING_TO_JUDGE.has(scoreDisplayMode) && score !== 1;
    }).filter(
      // FC 105 F3b: a delivery finding that only lost the pixel ratio is judged with it.
      (name) =>
        name !== 'image-delivery-insight' ||
        deliveryStands(audits[name].details, ratio)
    ).length,
  };
}

/** One image an audit objects to: its address, its bytes, what it would save and why. */
const objection = z.object({
  url: z.string().optional(),
  totalBytes: z.number().optional(),
  wastedBytes: z.number().optional(),
  subItems: z
    .object({ items: z.array(z.object({ reason: z.string().optional() })) })
    .optional(),
});

/** An image audit as a note reads it: its verdict and, when it objects, the images. */
const noted = judged.extend({
  displayValue: z.string().optional(),
  details: z.object({ items: z.array(objection) }).optional(),
});

/**
 * One image of a note: `url total B −wasted B (reasons)`.
 *
 * @param item - An image the audit objects to.
 */
function objectionOf(item: z.infer<typeof objection>): string {
  const reasons = (item.subItems?.items ?? []).map((sub) => sub.reason);
  return `${item.url ?? '?'} ${item.totalBytes ?? '?'} B −${item.wastedBytes ?? '?'} B (${reasons.join('; ')})`;
}

/**
 * What the image audits of one report object to (FC 105 T1.6): one line per audit that fails,
 * with its score, its summary and, for each image it names, the bytes and the reasons, so a
 * failure in CI is diagnosed from the log instead of only a verdict. A report without the
 * audits, or with one of another shape, has nothing to say.
 *
 * @param lhr - The parsed JSON report of one run.
 */
export function imageAuditNotes(lhr: unknown): string[] {
  const parsed = z
    .object({
      configSettings: z
        .object({
          screenEmulation: z.object({ deviceScaleFactor: z.number() }),
        })
        .optional(),
      audits: z.record(z.string(), z.unknown()),
    })
    .safeParse(lhr);
  if (!parsed.success) return [];
  const ratio =
    parsed.data.configSettings?.screenEmulation.deviceScaleFactor ?? Number.NaN;
  return MEDIA_IMAGE_AUDITS.flatMap((name) => {
    const raw = parsed.data.audits[name];
    const audit = noted.safeParse(raw);
    if (!audit.success) return [];
    const { score, scoreDisplayMode, displayValue, details } = audit.data;
    if (NOTHING_TO_JUDGE.has(scoreDisplayMode) || score === 1) return [];
    const images = (details?.items ?? []).map(objectionOf).join(' · ');
    const excused =
      name === 'image-delivery-insight' &&
      !deliveryStands(
        z.object({ details: z.unknown().optional() }).parse(raw).details,
        ratio
      );
    const verdict = excused ? ' → excused: the trace lost the pixel ratio' : '';
    return [
      `${name} · score ${score} · ${displayValue ?? ''} · ${images}${verdict}`,
    ];
  });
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
  /** Whether it shows a product photo, which must then load (T1.6 P). */
  expectsPhoto?: boolean;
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
  /** The effect of FC 105 T1.6 on it. */
  media: ReturnType<typeof evaluateMediaBudget>['code'];
  /** The lowest and highest TBT of its runs, in milliseconds (`NaN` if one failed). */
  tbtRange: { min: number; max: number };
  /** Whether it is within the three budgets. */
  certified: boolean;
}

/**
 * Judges every page by the median of its runs, against the three budgets. A page with no run has
 * no median, and no median is within any budget.
 *
 * @param pages - The reports of each page.
 */
export function budgetOf(pages: readonly PageRuns[]): PageBudget[] {
  return pages.map(({ path, expectsPhoto = false, reports }) => {
    const runs = reports.map(measurementOf);
    const median: Measurement = {
      seoScore: medianOf(runs.map((run) => run.seoScore)),
      performanceScore: medianOf(runs.map((run) => run.performanceScore)),
      accessibilityScore: medianOf(runs.map((run) => run.accessibilityScore)),
      lcpMs: medianOf(runs.map((run) => run.lcpMs)),
      cls: medianOf(runs.map((run) => run.cls)),
      tbtMs: medianOf(runs.map((run) => run.tbtMs)),
      imageBytes: medianOf(runs.map((run) => run.imageBytes)),
      imageAuditFailures: medianOf(runs.map((run) => run.imageAuditFailures)),
    };
    const tbts = runs.map((run) => run.tbtMs);
    const measured = tbts.length > 0 && !tbts.some(Number.isNaN);
    const seo = evaluateCoreWebVitalsSeo(median);
    const speed = evaluatePerformanceBudget({
      lcpMs: median.lcpMs,
      cls: median.cls,
      responsiveness: { metric: 'TBT', ms: median.tbtMs },
    });
    const media = evaluateMediaBudget({ expectsPhoto, ...median });
    return {
      path,
      median,
      code: seo.code,
      performance: speed.code,
      media: media.code,
      tbtRange: {
        min: measured ? Math.min(...tbts) : Number.NaN,
        max: measured ? Math.max(...tbts) : Number.NaN,
      },
      certified: seo.certified && speed.certified && media.certified,
    };
  });
}
