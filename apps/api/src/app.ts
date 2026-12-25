/**
 * The Fastify application (FC 008, ADR 0006), built from injected dependencies so tests run it
 * in memory with `app.inject()` and no network or database.
 *
 * Security layers, in order:
 * - Helmet headers;
 * - CORS limited to the site's origins;
 * - a per-IP rate limit;
 * - RFC 7807 errors without stack traces or internal details (OWASP A05).
 * Logs are JSON, the `authorization` and `cookie` headers are redacted, and so is what someone
 * searched (`q`, `search`, FC 105 A09).
 *
 * @module
 */
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import { withoutSearch } from './lib/likePattern';
import type { ApiConfig } from './config';
import { ROUTE_CONTRACTS } from './contract';
import { permissionGuard } from './lib/guard';
import { PERMISSIONS } from './lib/permissions';
import { problem, PROBLEM_TYPE } from './lib/problem';
import { registerAccountRoutes } from './routes/account';
import { registerAccountFiscalRoutes } from './routes/accountFiscal';
import { registerAccountPrivacyRoutes } from './routes/accountPrivacy';
import { registerAccountSecurityRoutes } from './routes/accountSecurity';
import { registerInvoiceRequestRoutes } from './routes/invoiceRequests';
import { registerAdminInvoiceRoutes } from './routes/adminInvoices';
import { registerAdminRoutes } from './routes/admin';
import { registerAdminPaymentRoutes } from './routes/adminPayments';
import { registerPosRoutes } from './routes/adminPos';
import { registerAdminOrderRoutes } from './routes/adminOrders';
import { registerAdminRoleRoutes } from './routes/adminRoles';
import { registerReturnRoutes } from './routes/returns';
import { registerStaffUserRoutes } from './routes/staffUsers';
import { registerAdminLocationRoutes } from './routes/adminLocations';
import { registerAdminTransferRoutes } from './routes/adminTransfers';
import { registerAdminShippingRoutes } from './routes/adminShipping';
import { registerAdminInventoryRoutes } from './routes/adminInventory';
import { registerAdminCampaignRoutes } from './routes/adminCampaigns';
import { registerAdminCrmRoutes } from './routes/adminCrm';
import { registerAdminPricingRoutes } from './routes/adminPricing';
import { registerAuthRoutes } from './routes/auth';
import { registerCartRoutes } from './routes/cart';
import { loadLiveCatalog, registerCatalogRoutes } from './routes/catalog';
import { registerCatalogAdminRoutes } from './routes/catalogAdmin';
import { registerCheckoutRoutes } from './routes/checkout';
import { registerExchangeRateRoute } from './routes/exchangeRate';
import { registerRobotsRoute } from './routes/robots';
import { registerMaintenanceRoutes } from './routes/maintenance';
import { registerMediaRoutes } from './routes/media';
import {
  registerOrderRoutes,
  registerOrderWriteRefusals,
} from './routes/orders';
import { auditTrail } from './services/audit';
import type { AutoPublish } from './services/autoPublish';
import { isEditorialWrite } from './services/autoPublishGates';
import {
  createMaintenanceWatch,
  maintenanceGuard,
} from './services/maintenance';
import { registerCampaignsPublicRoutes } from './routes/campaignsPublic';
import { registerEngagementRoutes } from './routes/engagement';
import { registerRetentionRoutes } from './routes/adminRetention';
import { registerMailTemplateRoutes } from './routes/adminMailTemplates';
import { registerReviewRoutes } from './routes/reviews';
import { registerWebhookRoutes } from './routes/webhooks';
import type { CatalogSync } from './services/catalogSnapshot';
import { createLiveCatalogCache } from './services/liveCatalogCache';
import type { CheckoutDeps } from './services/checkout';
import type { Db, Transactional } from './services/db';
import type { CurrentRate } from './services/exchangeRate';
import { createMercadoPagoAdapter } from './services/mercadoPagoAdapter';
import type { PublishPort } from './services/publish';
import {
  createOutboxDispatcher,
  type SendMail,
  smtpSender,
} from './services/outboxDispatcher';
import { type DnsPort, senderDomain, systemDns } from './services/mailAuthDns';
import {
  createPublishStatus,
  type PublishStatusReader,
} from './services/publishStatus';
import { breachVerdict } from './services/pwnedPasswords';
import { createTableRateProvider } from './services/shippingRates';
import {
  createSupplierMedia,
  type SupplierMedia,
} from './services/supplierMedia';
import {
  createStripeAdapter,
  createStripeCards,
  type StripeCardsPort,
} from './services/stripeAdapter';

/** Everything the application needs, injected by index.ts or by tests. */
interface AppDeps {
  /** Validated configuration. */
  config: ApiConfig;
  /** Database port, with transactions for the checkout (FC 012). */
  db: Db & Transactional;
  /** Current FIX provider (cached). */
  rate: () => Promise<CurrentRate | null>;
  /** Fastify logger: true in production, false in tests. */
  logger: boolean;
  /** Payment processors; by default built from the configured secrets (tests inject doubles). */
  processors?: CheckoutDeps['processors'];
  /** The saved-cards client of Stripe; by default built from its key (tests inject a double). */
  cards?: StripeCardsPort;
  /** Clock of the checkout; the real one by default. */
  now?: () => Date;
  /** Mail sender of the outbox; by default SMTP from the configured mailbox (tests inject one). */
  sendMail?: SendMail;
  /** Pause of `forgot-password`'s least time (FC 042 T2.1); setTimeout by default. */
  wait?: (ms: number) => Promise<void>;
  /** `fetch` of the Pwned Passwords range (FC 042 Enmienda 2); the real one by default. */
  pwnedFetch?: typeof fetch;
  /** Resolver of the campaigns' SPF/DKIM/DMARC diagnosis (FC 088); the system's by default. */
  dns?: DnsPort;
  /** The GitHub App's link to catalog-data (FC 107), built by index.ts; none by default. */
  catalogSync?: CatalogSync | null;
  /** The automatic publication (FC 130), built by index.ts with the App; none by default. */
  autoPublish?: AutoPublish | null;
  /** The state of the publication it shares with the console; by default one of its own. */
  publishStatus?: PublishStatusReader;
  /** Reads suppliers' links (FC 115); over the network by default (tests inject a double). */
  supplierMedia?: SupplierMedia;
}

/**
 * How «Publicar cambios» reaches GitHub (FC 107): through the App when it is configured (the
 * snapshot first, then the dispatch); otherwise with the legacy token and GITHUB_REPOSITORY
 * (the dispatch only); otherwise not at all.
 */
function publishPortOf(
  config: ApiConfig,
  sync: CatalogSync | null
): PublishPort | null {
  if (sync) {
    return {
      token: sync.token,
      repository: sync.repository,
      syncSnapshot: sync.syncSnapshot,
    };
  }
  const { publishToken, githubRepository } = config;
  if (publishToken === null || githubRepository === null) return null;
  return {
    token: async () => publishToken,
    repository: githubRepository,
    syncSnapshot: null,
  };
}

/** The routes of the console whose writes change what the live catalog answers (FC 128). */
const CHANGES_LIVE_CATALOG =
  /^\/v1\/admin\/(?:catalog|pricing|reviews|inventory)\//;

/** The processors whose secrets are configured; the others stay absent (T1.1 K = ⊥). */
function configuredProcessors(config: ApiConfig): CheckoutDeps['processors'] {
  const { stripe, mercadoPago } = config.payments;
  return {
    ...(stripe && { STRIPE: createStripeAdapter(stripe) }),
    ...(mercadoPago && { MERCADO_PAGO: createMercadoPagoAdapter(mercadoPago) }),
  };
}

/**
 * Builds the API with its plugins and routes.
 *
 * @param deps - Configuration, database, FIX provider and logger switch.
 * @returns A ready-to-listen Fastify instance.
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.logger && {
      redact: ['req.headers.authorization', 'req.headers.cookie'],
      // FC 105 A09: what someone searched (`q`, `search`) never reaches the log.
      serializers: {
        req: (request: FastifyRequest) => ({
          method: request.method,
          url: withoutSearch(request.url),
          host: request.host,
          remoteAddress: request.ip,
        }),
      },
    },
    trustProxy: true,
  });
  // FC 027 Q03/T2.6: a route outside the contract has no documented shape and no permission, so
  // it cannot be registered at all. HEAD and OPTIONS are Fastify's and CORS's own answers.
  const permissionOf = new Map(
    ROUTE_CONTRACTS.map(({ method, path, permission }) => [
      `${method} ${path}`,
      permission,
    ])
  );
  const now = deps.now ?? (() => new Date());
  // FC 028: every route the contract does not declare public runs behind the session guard.
  const guard = permissionGuard({ db: deps.db, auth: deps.config.auth, now });
  app.decorateRequest('user', null);
  app.addHook('onRoute', (route) => {
    for (const verb of [route.method].flat()) {
      if (verb === 'HEAD' || verb === 'OPTIONS') continue;
      const permission = permissionOf.get(`${verb} ${route.url}`);
      if (permission === undefined)
        throw new Error(
          `Route ${verb} ${route.url} is not in apps/api/src/contract.ts`
        );
      if (permission !== 'public') {
        if (!(PERMISSIONS as readonly string[]).includes(permission))
          throw new Error(
            `Route ${verb} ${route.url} needs unknown permission ${permission}`
          );
        route.preHandler = [
          guard(permission),
          ...[route.preHandler ?? []].flat(),
        ];
      }
    }
  });
  await app.register(helmet);
  // FC 028: the session cookie travels only with credentials, from the site's exact origins.
  await app.register(cors, {
    origin: deps.config.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    credentials: true,
  });
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  // FC 099 T1.2: during a maintenance window, the writes outside the closed list answer 503.
  // After CORS, so the browser can read the answer; fail-open when the window cannot be read.
  const maintenance = createMaintenanceWatch(deps.db, now, (error) =>
    app.log.warn({ err: error }, 'maintenance.read_failed')
  );
  app.addHook('onRequest', maintenanceGuard(maintenance, now));

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    const status =
      error.statusCode && error.statusCode < 500 ? error.statusCode : 500;
    if (status === 500) app.log.error(error);
    return reply
      .code(status)
      .type(PROBLEM_TYPE)
      .send(problem(status, status === 500 ? 'Internal error' : error.message));
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).type(PROBLEM_TYPE).send(problem(404, 'Not found'))
  );

  app.get('/health', async (_request, reply) => {
    const base = { version: deps.config.version, sha: deps.config.sha };
    try {
      await deps.db.ping();
      return { status: 'ok', ...base, db: 'connected' };
    } catch {
      return reply
        .code(503)
        .send({ status: 'degraded', ...base, db: 'unreachable' });
    }
  });
  // FC 091 R2: crawlers may index the product images, nothing else of the API.
  registerRobotsRoute(app);
  // FC 128: what the site asks on every load, kept 15 s at most. A saved change to products,
  // offers, reviews or stock forgets it once the write is committed and before it is answered.
  const catalog = { db: deps.db, rate: deps.rate };
  const live = createLiveCatalogCache(
    (asOf) => loadLiveCatalog(catalog, asOf),
    now
  );
  app.addHook('onSend', async (request, reply) => {
    if (
      request.method !== 'GET' &&
      reply.statusCode < 300 &&
      CHANGES_LIVE_CATALOG.test(request.url)
    )
      live.invalidate();
    // FC 130 T1.2: the store shows the edit by itself later; the answer never waits for the note.
    if (isEditorialWrite(request.method, request.url, reply.statusCode))
      void deps.autoPublish?.markEditorialPending();
  });
  registerCatalogRoutes(app, { ...catalog, live, now });
  // FC 029 F1 (ADR 0012): product images from MariaDB, by digest.
  registerMediaRoutes(app, { db: deps.db });
  // FC 011: shipping is priced from the rate tables of the same database (no network in v1).
  const shipping = createTableRateProvider(deps.db);
  registerCartRoutes(app, { db: deps.db, rate: deps.rate, shipping });
  registerExchangeRateRoute(app, deps.rate);
  // FC 012: checkout and the buyer's order view; closed (503) while payments are not configured.
  const processors = deps.processors ?? configuredProcessors(deps.config);
  // FC 054: the cards live at Stripe; without its key the saved-cards routes answer 503 and the
  // checkout never offers to keep a card.
  const { stripe } = deps.config.payments;
  const cards = deps.cards ?? (stripe ? createStripeCards(stripe) : null);
  registerCheckoutRoutes(app, {
    db: deps.db,
    rate: deps.rate,
    shipping,
    processors,
    cards,
    payments: deps.config.payments,
    now,
  });
  registerOrderRoutes(app, {
    db: deps.db,
    payments: deps.config.payments,
    now,
  });
  // FC 028 F1 (ADR 0013): routes only queue mail; the dispatcher sends it after the answer has
  // left (onResponse) and on its sweep. Without an SMTP account or the identity keys there is
  // no dispatcher, and the outbox keeps every message.
  const { auth, mail } = deps.config;
  const dispatcher =
    auth && mail
      ? createOutboxDispatcher({
          db: deps.db,
          totpKey: auth.totpKey,
          authSecret: auth.secret,
          apiUrl: deps.config.payments.apiUrl,
          piiKey: deps.config.payments.checkout?.piiKey ?? null,
          siteUrl: deps.config.payments.siteUrl,
          send: deps.sendMail ?? smtpSender(mail),
          forgetCustomer: cards?.deleteCustomer,
          now,
          log: app.log,
        })
      : null;
  app.decorateRequest('outboxQueued', false);
  // Callback-style hooks: both only start work and wait for nothing.
  app.addHook('onResponse', (request, _reply, done) => {
    if (request.outboxQueued) dispatcher?.kick();
    done();
  });
  if (dispatcher) {
    app.addHook('onReady', (done) => {
      dispatcher.start();
      done();
    });
    app.addHook('onClose', async () => {
      dispatcher.stop();
      await dispatcher.drain();
    });
  }
  // FC 028: sign-up and sign-in (public, rate limited), the signed-in account and the panel,
  // whose every answered request goes to the audit trail. Orders are read-only (405 to writes).
  registerAuthRoutes(app, {
    db: deps.db,
    auth,
    mailReady: dispatcher !== null,
    now,
    wait: deps.wait,
    breach: (password) => breachVerdict(password, deps.pwnedFetch),
  });
  registerAccountRoutes(app, {
    db: deps.db,
    now,
    piiKey: deps.config.payments.checkout?.piiKey ?? null,
    cards,
    siteUrl: deps.config.payments.siteUrl,
    processors,
  });
  // FC 079: the change of password, the open sessions and the remembered devices.
  registerAccountSecurityRoutes(app, {
    db: deps.db,
    now,
    auth: deps.config.auth,
    breach: (password) => breachVerdict(password, deps.pwnedFetch),
  });
  // FC 080: the copy of one's data, the consent to marketing mail and the cancellation.
  registerAccountPrivacyRoutes(app, {
    db: deps.db,
    now,
    auth: deps.config.auth,
    piiKey: deps.config.payments.checkout?.piiKey ?? null,
  });
  // FC 093: the wishlist and the back-in-stock alerts of the account.
  registerEngagementRoutes(app, { db: deps.db, now });
  // FC 094: the verified-purchase reviews, their moderation and the public list of a product.
  registerReviewRoutes(app, { db: deps.db, now, auth: deps.config.auth });
  // FC 095: the legal retention of orders, for the owner alone (orders:retention).
  registerRetentionRoutes(app, { db: deps.db, now });
  registerAccountFiscalRoutes(app, {
    db: deps.db,
    now,
    piiKey: deps.config.payments.checkout?.piiKey ?? null,
  });
  registerAdminRoutes(app, {
    db: deps.db,
    now,
    processors,
    mode: deps.config.payments.mode,
    secrets: deps.config.payments.checkout,
  });
  // FC 076: the point of sale, the till (pos:shift) and the sale (pos:sell).
  registerPosRoutes(app, {
    db: deps.db,
    now,
    checkout: deps.config.payments.checkout,
    mode: deps.config.payments.mode,
  });
  // FC 075 F2: the payments mode switch, an approval the start of the API demands.
  registerAdminPaymentRoutes(app, {
    db: deps.db,
    now,
    auth: deps.config.auth,
    mode: deps.config.payments.mode,
  });
  // FC 099 F1: the maintenance window, its public status and the deploy's own window.
  registerMaintenanceRoutes(app, {
    db: deps.db,
    now,
    auth: deps.config.auth,
    deployToken: deps.config.maintenanceDeployToken ?? null,
    watch: maintenance,
  });
  // FC 102 F0: the mail panel, every kind of mail with its preview (mail:templates).
  registerMailTemplateRoutes(app, { db: deps.db, now });
  // FC 044 F1: the owner's console of administrators.
  // FC 072 F1: the staff, the roles and the matrix of permissions (sellers:manage, roles:manage).
  registerStaffUserRoutes(app, { db: deps.db, auth: deps.config.auth, now });
  registerAdminRoleRoutes(app, { db: deps.db, now });
  // FC 068 F1: prepare, ship and deliver a paid order (orders:manage).
  // FC 086 F1: settle a late payment in review, as paid or with a refund for four eyes.
  registerAdminOrderRoutes(app, { db: deps.db, now });
  // FC 071 F1: returns and refunds, with the board and four eyes (returns:*).
  registerReturnRoutes(app, {
    db: deps.db,
    now,
    processors,
    secrets: deps.config.payments.checkout,
    cancelledCardCash: deps.config.cancelledCardCash,
  });
  // FC 077 F2: the requests for invoices, from the account and from the staff.
  registerInvoiceRequestRoutes(app, {
    db: deps.db,
    now,
    secrets: deps.config.payments.checkout,
  });
  // FC 077 F3: the upload of the invoices, their delivery and their downloads.
  registerAdminInvoiceRoutes(app, {
    db: deps.db,
    now,
    fiscalRfc: deps.config.fiscalRfc,
  });
  // FC 061 F1: the shipping console (strategy, free shipping and the rate of each state).
  registerAdminShippingRoutes(app, { db: deps.db, now });
  // FC 127 F0: the stores and which one the online store sells from (locations:manage).
  registerAdminLocationRoutes(app, { db: deps.db, now });
  // FC 084 F1: the stock of every product and its append-only ledger (inventory:*).
  registerAdminInventoryRoutes(app, { db: deps.db, now });
  // FC 131 F0: the transfers between stores (inventory:*); editing or erasing one is a 405.
  registerAdminTransferRoutes(app, { db: deps.db, now });
  // FC 085 F1: scheduled offers and discount coupons (pricing:*); erasing them is a 405.
  registerAdminPricingRoutes(app, { db: deps.db, now });
  // FC 087 F1: the CRM (crm:*): directory, card, notes and tags; erasing them is a 405.
  registerAdminCrmRoutes(app, {
    db: deps.db,
    now,
    piiKey: deps.config.payments.checkout?.piiKey ?? null,
  });
  // FC 088 F1: e-mail campaigns (campaigns:*), launched through the outbox; erasing one is a 405.
  registerAdminCampaignRoutes(app, {
    db: deps.db,
    now,
    mailReady: dispatcher !== null,
    dns: deps.dns ?? systemDns(),
    mailDomain:
      (mail && senderDomain(mail.from)) ??
      new URL(deps.config.payments.siteUrl).hostname,
  });
  // FC 029 F2: the catalog backoffice, idempotent and audited, with DELETE refused.
  const publish = publishPortOf(deps.config, deps.catalogSync ?? null);
  registerCatalogAdminRoutes(app, {
    db: deps.db,
    now,
    publish,
    publishStatus:
      deps.publishStatus ??
      createPublishStatus({ db: deps.db, port: publish, now }),
    autoPublish: deps.autoPublish ?? null,
    supplierMedia: deps.supplierMedia ?? createSupplierMedia(),
  });
  registerOrderWriteRefusals(app);
  app.addHook('onResponse', auditTrail(deps.db));
  await registerWebhookRoutes(app, {
    db: deps.db,
    processors,
    payments: deps.config.payments,
    cards,
    now,
  });
  // FC 088 F1: the one-click unsubscribe of campaign mail, public and rate limited.
  await registerCampaignsPublicRoutes(app, {
    db: deps.db,
    authSecret: auth?.secret ?? null,
    now,
  });
  return app;
}
