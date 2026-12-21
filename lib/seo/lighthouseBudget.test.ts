import { describe, expect, it } from 'vitest';
import { budgetOf, imageAuditNotes, LIGHTHOUSE_RUNS } from './lighthouseBudget';

/** The lead photo of the measured page, and the thumbnail its gallery strip downloads. */
const PHOTO = '/v1/media/photo';
const THUMB = '/v1/media/thumb';

/** One request of a report: by default, the lead photo, downloaded. */
function request(overrides: Record<string, unknown> = {}) {
  return {
    url: `http://localhost:3100${PHOTO}`,
    finished: true,
    statusCode: 200,
    resourceType: 'Image',
    transferSize: 21_000,
    ...overrides,
  };
}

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
      'network-requests': { details: { items: [request()] as unknown[] } },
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
    budgetOf([
      { path: '/', expectedPhotoPaths: [PHOTO], reports: [lhr, lhr, lhr] },
    ])[0].median;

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
      leadPhoto: 1,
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
          expectedPhotoPaths: [PHOTO],
          reports: [run(media), run(media), run(media)],
        },
      ])[0];
    expect(page(true, {})).toMatchObject({
      media: 'MEDIA_BUDGET_PASSED',
      certified: true,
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

  describe('FC 118 T1.1 · P is the request of the lead photo', () => {
    /** The verdict on a page that expects its photo, from runs with these requests. */
    const verdict = (
      runs: (unknown[] | undefined)[],
      expectedPhotoPaths: string[] = [PHOTO]
    ) =>
      budgetOf([
        {
          path: '/p/',
          expectsPhoto: true,
          expectedPhotoPaths,
          reports: runs.map((items) => {
            const lhr = report({ seo: 1, perf: 0.97, a11y: 1 }, 1800, 0);
            const { 'network-requests': requests, ...audits } = lhr.audits;
            if (items === undefined) return { ...lhr, audits };
            requests.details.items = items;
            return lhr;
          }),
        },
      ])[0];

    it('passes with the photo among other requests', () => {
      const items = [
        request({ url: 'http://localhost:3100/icon.svg' }),
        request({ url: `http://localhost:3100${THUMB}` }),
        request(),
      ];
      expect(verdict([items])).toMatchObject({
        media: 'MEDIA_BUDGET_PASSED',
        certified: true,
      });
    });

    it.each([
      ['only the thumbnail of the strip arrived', { url: `https://x${THUMB}` }],
      ['only an icon arrived', { url: 'https://x/icon.svg' }],
      ['only its zoom version arrived', { url: 'https://x/v1/media/zoom' }],
      ['it answered 404', { statusCode: 404 }],
      ['it never finished', { finished: false }],
      ['it brought no bytes', { transferSize: 0 }],
      ['its bytes are unknown', { transferSize: undefined }],
      ['it was not an image', { resourceType: 'Document' }],
      ['its kind is unknown', { resourceType: undefined }],
      ['its address is not one', { url: 'not a url' }],
    ])('fails when %s, whatever the image bytes', (_case, overrides) => {
      expect(verdict([[request(overrides)]])).toMatchObject({
        media: 'MEDIA_PHOTO_NOT_LOADED',
        certified: false,
      });
    });

    it('fails closed without requests, with malformed ones or without a path to look for', () => {
      expect(verdict([undefined]).media).toBe('MEDIA_PHOTO_NOT_LOADED');
      expect(verdict([[{ url: 7 }]]).media).toBe('MEDIA_PHOTO_NOT_LOADED');
      expect(verdict([[request()]], []).media).toBe('MEDIA_PHOTO_NOT_LOADED');
      expect(
        budgetOf([{ path: '/p/', expectsPhoto: true, reports: [good] }])[0]
          .media
      ).toBe('MEDIA_PHOTO_NOT_LOADED');
    });

    it('takes the median of the runs, and never averages a failed run away', () => {
      expect(verdict([[request()], [], [request()]]).media).toBe(
        'MEDIA_BUDGET_PASSED'
      );
      expect(verdict([[request()], [], []]).media).toBe(
        'MEDIA_PHOTO_NOT_LOADED'
      );
      const [page] = budgetOf([
        {
          path: '/p/',
          expectsPhoto: true,
          expectedPhotoPaths: [PHOTO],
          reports: [good, null, good],
        },
      ]);
      expect(page.median.leadPhoto).toBeNaN();
      expect(page.media).toBe('MEDIA_PHOTO_NOT_LOADED');
    });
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
