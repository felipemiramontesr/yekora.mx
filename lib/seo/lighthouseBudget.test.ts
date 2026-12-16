import { describe, expect, it } from 'vitest';
import { budgetOf, imageAuditNotes, LIGHTHOUSE_RUNS } from './lighthouseBudget';

/** The part of a Lighthouse report the budget reads. */
function report(
  scores: { seo: number | null; perf: number | null; a11y: number | null },
  lcp: number | undefined,
  cls: number | undefined,
  tbt: number | undefined = 90,
  media: { imageBytes?: number; delivery?: number; unsized?: number } = {}
) {
  const { imageBytes = 24_000, delivery = 1, unsized = 1 } = media;
  return {
    configSettings: {
      screenEmulation: { deviceScaleFactor: 1.75 },
    },
    categories: {
      performance: { score: scores.perf },
      accessibility: { score: scores.a11y },
      seo: { score: scores.seo },
    },
    audits: {
      'largest-contentful-paint': { numericValue: lcp },
      'cumulative-layout-shift': { numericValue: cls },
      'total-blocking-time': { numericValue: tbt },
      'resource-summary': {
        details: {
          items: [
            { resourceType: 'script', transferSize: 200_000 },
            { resourceType: 'image', transferSize: imageBytes },
          ],
        },
      },
      'image-delivery-insight': {
        score: delivery,
        scoreDisplayMode: 'metricSavings',
      },
      'unsized-images': { score: unsized, scoreDisplayMode: 'metricSavings' },
    },
  };
}

const good = report({ seo: 1, perf: 0.97, a11y: 1 }, 1800, 0);

describe('Lighthouse budget (FC 091 T1.2)', () => {
  it('runs each page five times (FC 105 F3b)', () => {
    expect(LIGHTHOUSE_RUNS).toBe(5);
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
      imageBytes: 24_000,
      imageAuditFailures: 0,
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

  it('T1.6 · judges the photos of a page: loaded, within 500 KiB, every image audit passed (FC 105 F3b)', () => {
    const run = (media: Parameters<typeof report>[4]) =>
      report({ seo: 1, perf: 0.97, a11y: 1 }, 1800, 0, 90, media);
    const page = (expectsPhoto: boolean, media: Parameters<typeof report>[4]) =>
      budgetOf([
        {
          path: '/p/',
          expectsPhoto,
          reports: [run(media), run(media), run(media)],
        },
      ])[0];
    expect(page(true, {})).toMatchObject({
      media: 'MEDIA_BUDGET_PASSED',
      certified: true,
    });
    expect(page(true, { imageBytes: 0 })).toMatchObject({
      media: 'MEDIA_PHOTO_NOT_LOADED',
      certified: false,
    });
    expect(page(false, { imageBytes: 0 }).media).toBe('MEDIA_BUDGET_PASSED');
    expect(page(true, { imageBytes: 512_001 }).media).toBe(
      'MEDIA_BYTES_EXCEEDED'
    );
    expect(page(true, { delivery: 0.5 }).media).toBe('MEDIA_AUDITS_FAILED');
    expect(page(true, { unsized: 0 }).media).toBe('MEDIA_AUDITS_FAILED');
    // An audit with nothing to judge on the page passes; a page with no image row has 0 bytes.
    const quiet = run({});
    quiet.audits['image-delivery-insight'] = {
      score: null as unknown as number,
      scoreDisplayMode: 'notApplicable',
    };
    quiet.audits['resource-summary'].details.items = [];
    expect(budgetOf([{ path: '/', reports: [quiet] }])[0].media).toBe(
      'MEDIA_BUDGET_PASSED'
    );
  });

  it('T1.6 · judges a delivery finding that only lost the pixel ratio with it (FC 105 F3b)', () => {
    const lostRatio = (file: number) => {
      const run = report({ seo: 1, perf: 0.97, a11y: 1 }, 1800, 0, 90, {
        delivery: 0.5,
      });
      return {
        ...run,
        audits: {
          ...run.audits,
          'image-delivery-insight': {
            ...run.audits['image-delivery-insight'],
            details: {
              items: [
                {
                  totalBytes: 20_978,
                  node: { boundingRect: { width: 346, height: 346 } },
                  subItems: {
                    items: [
                      {
                        reason: `This image file is larger than it needs to be (${file}x${file}) for its displayed dimensions (346x346).`,
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      };
    };
    const media = (file: number) =>
      budgetOf([
        {
          path: '/',
          expectsPhoto: true,
          reports: [lostRatio(file), lostRatio(file), lostRatio(file)],
        },
      ])[0].media;
    expect(media(600)).toBe('MEDIA_BUDGET_PASSED');
    expect(media(1200)).toBe('MEDIA_AUDITS_FAILED');
  });

  it('keeps the spread of TBT of a page, and none when a run failed', () => {
    const tbt = (ms: number) =>
      report({ seo: 1, perf: 0.97, a11y: 1 }, 1800, 0, ms);
    const [spread, broken] = budgetOf([
      { path: '/', reports: [tbt(120), tbt(240), tbt(90), tbt(150), tbt(110)] },
      { path: '/x/', reports: [tbt(120), null] },
    ]);
    expect(spread.tbtRange).toEqual({ min: 90, max: 240 });
    expect(spread.median.tbtMs).toBe(120);
    expect(broken.tbtRange.min).toBeNaN();
    expect(broken.tbtRange.max).toBeNaN();
  });
});

describe('imageAuditNotes (FC 105 T1.6)', () => {
  it('says nothing when both image audits pass or do not apply', () => {
    expect(imageAuditNotes(good)).toEqual([]);
    const quiet = report({ seo: 1, perf: 1, a11y: 1 }, 1800, 0, 90, {
      delivery: 0,
    });
    quiet.audits['image-delivery-insight'].scoreDisplayMode = 'notApplicable';
    expect(imageAuditNotes(quiet)).toEqual([]);
  });

  it('names each failing audit with its score, summary, images, bytes and reasons', () => {
    const failing = {
      audits: {
        'image-delivery-insight': {
          score: 0.5,
          scoreDisplayMode: 'metricSavings',
          displayValue: 'Est savings of 14 KiB',
          details: {
            type: 'table',
            items: [
              {
                url: '/v1/media/abc',
                totalBytes: 21_000,
                wastedBytes: 14_000,
                subItems: {
                  items: [{ reason: 'too big' }, { reason: 'compress' }],
                },
              },
              {},
            ],
          },
        },
        'unsized-images': { score: 0, scoreDisplayMode: 'metricSavings' },
      },
    };
    expect(imageAuditNotes(failing)).toEqual([
      'image-delivery-insight · score 0.5 · Est savings of 14 KiB · /v1/media/abc 21000 B −14000 B (too big; compress) · ? ? B −? B ()',
      'unsized-images · score 0 ·  · ',
    ]);
  });

  it('says when a delivery finding is excused because the trace lost the pixel ratio', () => {
    const [note] = imageAuditNotes({
      configSettings: { screenEmulation: { deviceScaleFactor: 1.75 } },
      audits: {
        'image-delivery-insight': {
          score: 0.5,
          scoreDisplayMode: 'metricSavings',
          displayValue: 'Est savings of 14 KiB',
          details: {
            items: [
              {
                url: '/v1/media/abc',
                totalBytes: 20_978,
                wastedBytes: 14_002,
                node: { boundingRect: { width: 346, height: 346 } },
                subItems: {
                  items: [
                    {
                      reason:
                        'larger than it needs to be (600x600) for its displayed dimensions (346x346).',
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    });
    expect(note).toMatch(/ → excused: the trace lost the pixel ratio$/u);
  });

  it('has nothing to say about a report without audits or with a malformed one', () => {
    expect(imageAuditNotes(null)).toEqual([]);
    expect(
      imageAuditNotes({ audits: { 'unsized-images': { score: 'x' } } })
    ).toEqual([]);
    expect(
      imageAuditNotes({
        audits: {
          'unsized-images': {
            score: 0,
            scoreDisplayMode: 'metricSavings',
            details: { items: 'none' },
          },
        },
      })
    ).toEqual([]);
  });
});
