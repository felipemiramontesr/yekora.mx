/**
 * Startup of the YĒKORA API (FC 008). `server.ts` calls {@link start} on Hostinger (apiv1.yekora.mx).
 *
 * Validates the environment (fails closed), checks the Mercado Pago account against its mode
 * (FC 019), refuses to run live without the owner's approval (FC 075), opens the MariaDB pool, builds the app and listens on Hostinger's PORT.
 * SIGTERM/SIGINT close the server and the pool cleanly.
 *
 * With the GitHub App (FC 107 T2.3), once it listens it publishes the catalog snapshot on
 * `catalog-data` and only then the commit status `yekora/api-release` (C1 → C2), and every 30
 * minutes it publishes the snapshot again if the catalog changed (an offer that starts or ends).
 * Neither waits nor throws: GitHub being down never delays or stops the API; the outcomes are
 * logged as codes, never with a token.
 *
 * @module
 */
import { buildApp } from './app';
import { type ApiConfig, type PaymentsConfig, loadConfig } from './config';
import {
  type CatalogSync,
  createCatalogSync,
} from './services/catalogSnapshot';
import { type Db, createDb } from './services/db';
import { currentRate } from './services/exchangeRate';
import {
  verifyMercadoPagoLiveAccount,
  verifyMercadoPagoTestAccount,
} from './services/mercadoPagoAdapter';
import { installationToken } from './services/githubApp';
import { assertPaymentsModeApproved } from './services/paymentsModeGate';

/** How often the catalog snapshot is published again when it changed (T2.3). */
const CATALOG_SYNC_INTERVAL_MS = 30 * 60_000;

/** The App's link to catalog-data, or null when the App is not configured. */
function catalogSyncOf(
  config: ApiConfig,
  db: Db,
  rate: () => ReturnType<typeof currentRate>,
  fetchImpl: typeof fetch
): CatalogSync | null {
  const app = config.githubApp;
  if (app === null) return null;
  return createCatalogSync({
    catalog: { db, rate },
    token: installationToken(app, fetchImpl),
    repository: app.repository,
    sha: config.sha,
    version: config.version,
    now: () => new Date(),
    fetchImpl,
  });
}

/**
 * Checks that the Mercado Pago account matches the declared mode (FC 019 T1.0 to T1.2): none
 * configured is fine, a `TEST-` token in sandbox needs no call, and an `APP_USR-` token must
 * be a test account in sandbox and a real one in live.
 */
async function checkMercadoPagoAccount(
  payments: PaymentsConfig,
  fetchImpl: typeof fetch
): Promise<void> {
  const token = payments.mercadoPago?.accessToken;
  if (token === undefined) return;
  if (payments.mode === 'live') {
    await verifyMercadoPagoLiveAccount(token, fetchImpl);
  } else if (token.startsWith('APP_USR-')) {
    await verifyMercadoPagoTestAccount(token, fetchImpl);
  }
}

/**
 * Starts the API.
 *
 * @param env - Environment variables (usually `process.env`).
 * @param makeDb - Database factory, injectable for tests.
 * @param fetchImpl - `fetch` for the Mercado Pago account check and GitHub, injectable for tests.
 * @returns The address it listens on, and a function that stops the server and closes the pool.
 * @throws When the environment is invalid or the Mercado Pago account does not match the mode.
 */
export async function start(
  env: Record<string, string | undefined>,
  makeDb: typeof createDb = createDb,
  fetchImpl: typeof fetch = fetch
): Promise<{ address: string; stop: () => Promise<void> }> {
  const config = loadConfig(env);
  // Before the pool opens, so a refused account leaves nothing to close.
  await checkMercadoPagoAccount(config.payments, fetchImpl);
  const db = makeDb(config.db);
  // FC 075 T2.1: live needs the owner's approval; refuse before listening, and close the pool.
  try {
    await assertPaymentsModeApproved(db, config.payments.mode, new Date());
  } catch (error) {
    await db.close();
    throw error;
  }
  const rate = () => currentRate(db, config.banxicoToken);
  const catalogSync = catalogSyncOf(config, db, rate, fetchImpl);
  const app = await buildApp({
    config,
    db,
    rate,
    logger: config.isProduction,
    catalogSync,
  });
  const address = await app.listen({ port: config.port, host: config.host });
  let timer: NodeJS.Timeout | undefined;
  if (catalogSync) {
    void catalogSync
      .startup()
      .then((outcome) =>
        app.log.info({ catalogSync: outcome }, 'FC 107 C1 → C2')
      );
    timer = setInterval(() => {
      void catalogSync
        .syncSnapshot()
        .then(({ outcome }) =>
          app.log.info({ catalogSync: { snapshot: outcome } }, 'FC 107 C1')
        );
    }, CATALOG_SYNC_INTERVAL_MS);
    timer.unref();
  }
  return {
    address,
    stop: async () => {
      clearInterval(timer);
      await app.close();
      await db.close();
    },
  };
}
