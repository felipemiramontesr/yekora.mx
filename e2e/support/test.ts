import { type BrowserContext, test as base } from '@playwright/test';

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

/** The `test` of every E2E suite: the default context answers the store's status as open. */
export const test = base.extend<{ storeOpen: void }>({
  storeOpen: [
    async ({ context }, use) => {
      await answerStoreOpen(context);
      await use();
    },
    { auto: true },
  ],
});
