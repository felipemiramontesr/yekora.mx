import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  test as base,
} from '@playwright/test';
import { solidPng } from './imageFixtures';

/** The photo of the fixture's product with one (FC 105 F3): a grey square, its digest in the path. */
const FIXTURE_PHOTO = solidPng(600, 600);

/**
 * Answers every photo of the API on a browser context with the fixture's square (FC 105 F3), so
 * a thumbnail or a gallery of the E2E catalog renders a real image and none is asked of
 * production.
 *
 * @param context - The context to answer on.
 */
export async function answerPhotos(context: BrowserContext): Promise<void> {
  await context.route('https://apiv1.yekora.mx/v1/media/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: {
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=31536000, immutable',
      },
      body: FIXTURE_PHOTO,
    })
  );
}

/**
 * Answers the public status of the store on a browser context, with the store open (FC 099 F2).
 * Every page of the site reads it once after hydration; unanswered, that read would reach
 * production and could carry its cookies, or a real maintenance window, into the suite. A suite
 * that needs a window, or the real API, routes the status on its page: page routes take
 * precedence over context routes.
 *
 * @param context - The context to answer on; the fixture below covers the default one, and a
 * suite that opens its own context calls this on it.
 */
export async function answerStoreOpen(context: BrowserContext): Promise<void> {
  await context.route('https://apiv1.yekora.mx/v1/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({
        maintenance: {
          active: false,
          endsAt: null,
          message: { es: '', en: '' },
        },
      }),
    })
  );
}

/**
 * Opens a browser context of a suite's own (no JavaScript, another language, another device) the
 * way the fixture prepares the default one: the store's status open and the photos answered.
 * Any other request to the production API is refused at once rather than sent: a context of its
 * own skips the fixture, and a page waiting on an image of production never fires `load` when
 * the runner cannot reach it (the root of the no-JavaScript time-outs after FC 105 F3). A page
 * that mocks the API routes it on the page, which takes precedence.
 *
 * @param browser - The browser of the test.
 * @param options - The options of the context.
 * @returns The context, ready.
 */
export async function isolatedContext(
  browser: Browser,
  options: BrowserContextOptions = {}
): Promise<BrowserContext> {
  const context = await browser.newContext(options);
  // Playwright tries the routes last added first: the refusal only takes what nothing answers.
  await context.route('https://apiv1.yekora.mx/**', (route) =>
    route.abort('blockedbyclient')
  );
  await answerStoreOpen(context);
  await answerPhotos(context);
  return context;
}

/**
 * The `test` of every E2E suite: the default context answers the store's status as open and the
 * photos of the API with the fixture's square.
 */
export const test = base.extend<{ storeOpen: void }>({
  storeOpen: [
    async ({ context }, use) => {
      await answerStoreOpen(context);
      await answerPhotos(context);
      await use();
    },
    { auto: true },
  ],
});
