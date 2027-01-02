/**
 * OWASP A01 evidence (FC 010, FC 028): the API's surface is a closed inventory, anything outside
 * it is a 404 problem, the signed-in routes (/v1/account, /v1/admin) answer only behind the
 * session guard, and orders are read-only: every write on an order path is a 405 (T2.6a).
 * A07 left its reserved slot with FC 028: its evidence is routes/auth.test.ts.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import type { Db, Transactional } from '../services/db';

// The whole public surface. A new route, method or prefix changes this text and fails the test,
// so nothing is exposed without updating the inventory in the same commit.
const INVENTORY = [
  '├── /health (GET, HEAD)',
  // FC 091 R2: crawler rules; product images open, nothing else (public, read-only text).
  '├── /robots.txt (GET, HEAD)',
  '├── /v1/catalog (GET, HEAD)',
  '│   ├── /live (GET, HEAD)',
  // FC 094: the published reviews of a product, public.
  '│   ├── /products/:slug/reviews (GET, HEAD)',
  '│   └── /:slug (GET, HEAD)',
  '├── /v1/cart/quote (POST)',
  // FC 088: the one-click unsubscribe of campaign mail.
  '├── /v1/campaigns/unsubscribe (POST)',
  // FC 012: guest checkout and the buyer's order view (token-protected, no account).
  '├── /v1/checkout (POST)',
  // FC 029 F1: product images by the SHA-256 of their bytes (public, read-only).
  '├── /v1/media/:sha256 (GET, HEAD)',
  '├── /v1/exchange-rate (GET, HEAD)',
  // FC 028 T2.6a: every order path also declares the writes, only to refuse them with 405.
  '├── /v1/orders/:order_number (GET, HEAD, POST, PUT, PATCH, DELETE)',
  // FC 028: sign-up and sign-in (public, rate limited), the account and the panel (guarded).
  // FC 028 Enmienda 1: the anti-bot challenge, public and rate limited.
  '├── /v1/auth/bot-challenge (GET, HEAD)',
  '├── /v1/auth/register (POST)',
  // FC 042: the password reset, public and rate limited (10/min per IP, and per e-mail).
  '├── /v1/auth/reset-password (POST)',
  // Enmienda 2: names the account of a live link without spending it (10/min per IP).
  '│   └── /check (POST)',
  '├── /v1/auth/forgot-password (POST)',
  '├── /v1/auth/login (POST)',
  '├── /v1/auth/totp/enroll (POST)',
  '├── /v1/auth/totp/confirm (POST)',
  '├── /v1/auth/verify (POST)',
  '├── /v1/account/me (GET, HEAD)',
  '├── /v1/account/profile (PATCH)',
  // FC 080: the copy of one's data, the consent to marketing mail and the cancellation.
  '├── /v1/account/privacy/export (GET, HEAD)',
  '├── /v1/account/privacy/preferences (GET, HEAD, PATCH)',
  '├── /v1/account/privacy/cancel-account (POST)',
  '├── /v1/account/payment-methods (GET, HEAD)',
  '│   ├── /setup (POST)',
  '│   ├── /settle (POST)',
  '│   └── /:id (DELETE)',
  // FC 079: the change of password from a session.
  '├── /v1/account/password (POST)',
  '├── /v1/account/addresses (GET, HEAD, POST)',
  '│   └── /:id (PATCH, DELETE)',
  '├── /v1/account/forget-device (POST)',
  '├── /v1/account/fiscal-profile (GET, HEAD, PUT)',
  '├── /v1/account/logout (POST)',
  '├── /v1/account/orders (GET, HEAD, POST, PUT, PATCH, DELETE)',
  '│   └── /:order_number (GET, HEAD, POST, PUT, PATCH, DELETE)',
  // FC 086: the buyer cancels a pending order once the processor closed its charge.
  '│       ├── /cancel (POST)',
  // FC 071: the buyer asks to return units of a delivered order.
  '│       ├── /returns (POST)',
  // FC 077: asking for the invoice of an order, from the account and from the staff.
  '│       ├── /invoice-request (POST, GET, HEAD)',
  '│       ├── /invoice/xml (GET, HEAD)',
  '│       └── /invoice/pdf (GET, HEAD)',
  // FC 079: the open sessions and the remembered devices of the account.
  '├── /v1/account/sessions (GET, HEAD, DELETE)',
  '│   └── /:id (DELETE)',
  // FC 093: the alerts of the account.
  '├── /v1/account/stock-alerts (GET, HEAD)',
  '│   └── /:slug (PUT, DELETE)',
  // FC 079: the second factor of the account.
  '├── /v1/account/2fa (GET, HEAD)',
  '│   ├── /totp/setup (POST)',
  '│   ├── /totp/enable (POST)',
  '│   ├── /totp/disable (POST)',
  '│   └── /backup-codes/regenerate (POST)',
  '├── /v1/account/devices (GET, HEAD, DELETE)',
  '│   └── /:id (DELETE)',
  // FC 093: the wishlist of the account.
  '├── /v1/account/wishlist (GET, HEAD)',
  '│   └── /:slug (PUT, DELETE)',
  // FC 094: the reviews of the account, written from a delivered order.
  '├── /v1/account/reviews (GET, HEAD, POST)',
  '│   └── /:id (PATCH)',
  // FC 134: the buyer reads their own returns.
  '├── /v1/account/returns (GET, HEAD)',
  // FC 072: the staff of the panel; FC 079: the owner's recovery of a customer's second factor.
  // Fastify prints the branch where its first route was registered.
  // FC 100: resend the invitation of an account that has not finished joining.
  '├── /v1/admin/users (GET, HEAD, POST)',
  '│   ├── /recover-2fa (POST)',
  '│   └── /:id (PATCH)',
  '│       └── /resend-invite (POST)',
  // FC 094: the moderation of the reviews (reviews:moderate).
  '├── /v1/admin/reviews (GET, HEAD)',
  // FC 125: up to 50 pending reviews published at once (reviews:moderate).
  '│   ├── /bulk-approve (POST)',
  '│   └── /:id/moderate (PATCH)',
  // FC 095: the legal retention of orders (orders:retention, the owner's alone).
  '├── /v1/admin/retention/preview (GET, HEAD)',
  '├── /v1/admin/retention/purge (POST)',
  '├── /v1/admin/retention/orders/:order_number/legal-hold (PATCH)',
  // FC 071: the board of returns (returns:view), prepared (returns:prepare) and confirmed by
  // another person (returns:confirm).
  '├── /v1/admin/returns (GET, HEAD)',
  '│   ├── /pos (POST)',
  // FC 145: the order the counter looks up to receive its return, with no personal data.
  '│   │   └── /orders/:order_number (GET, HEAD)',
  '│   ├── /:id/prepare (POST)',
  '│   └── /:id/confirm (POST)',
  // FC 072: the roles of the panel «Usuarios, roles y permisos».
  '├── /v1/admin/roles (GET, HEAD, POST)',
  '│   └── /:id (PATCH)',
  '├── /v1/admin/orders (GET, HEAD, POST, PUT, PATCH, DELETE)',
  '│   └── /:order_number (GET, HEAD, POST, PUT, PATCH, DELETE)',
  // FC 068: the three steps of the fulfillment (orders:manage); PUT, PATCH and DELETE on the
  // order itself keep answering 405 ORDERS_READ_ONLY.
  '│       ├── /prepare (POST)',
  '│       ├── /ship (POST)',
  '│       ├── /deliver (POST)',
  // FC 086: a late payment in review is approved as paid or its refund prepared for four eyes.
  '│       └── /resolve-review (POST)',
  // FC 070: the payments probe (orders:read, second factor); the public /health is untouched.
  '├── /v1/admin/payments/health (GET, HEAD)',
  // FC 075: the payments mode switch (users:manage: the owner and the administrators).
  // FC 099 F0: the history of the switch, for the operations console (users:manage).
  '├── /v1/admin/payments/mode/history (GET, HEAD)',
  '├── /v1/admin/payments/mode/prepare (POST)',
  '├── /v1/admin/payments/mode/confirm (POST)',
  // FC 076: the till of the point of sale (pos:shift).
  '├── /v1/admin/pos/shifts/current (GET, HEAD)',
  '├── /v1/admin/pos/shifts/open (POST)',
  '├── /v1/admin/pos/shifts/movements (POST)',
  '├── /v1/admin/pos/shifts/:id/close (POST)',
  '├── /v1/admin/pos/products (GET, HEAD)',
  '├── /v1/admin/pos/checkout (POST)',
  '├── /v1/admin/pos/orders/:order_number/receipt (GET, HEAD)',
  // FC 085: scheduled offers and coupons (pricing:*); erasing one is a 405.
  '├── /v1/admin/pricing/promotions (GET, HEAD, POST, DELETE)',
  '│   └── /:id (PATCH, DELETE)',
  '├── /v1/admin/pricing/coupons (GET, HEAD, POST, DELETE)',
  '│   └── /:id (PATCH, DELETE)',
  // FC 099 F1: the maintenance window of the store (users:manage), with the second factor.
  '├── /v1/admin/maintenance (GET, HEAD)',
  '│   ├── /enable (POST)',
  '│   └── /disable (POST)',
  // FC 102: the mail panel (mail:templates), with the second factor; F1 saves, previews and
  // restores (Enmienda 3: a POST command, never a DELETE); F2 sends a test to the asker (T1.3).
  '├── /v1/admin/mail/templates (GET, HEAD)',
  '│   └── /:event_type/:locale (PUT)',
  '│       ├── /preview (POST)',
  '│       ├── /reset (POST)',
  '│       └── /test-send (POST)',
  // FC 077: the queue of invoice requests (invoices:read) and the staff asking (invoices:request).
  '├── /v1/admin/invoices/requests (POST, GET, HEAD)',
  // FC 077 F3: upload, reject and cancel (invoices:upload), and the files for the staff.
  '│   ├── /:id/upload (POST)',
  '│   ├── /:id/reject (POST)',
  '│   └── /:id/cancel (POST)',
  '├── /v1/admin/invoices/:order_number/download/xml (GET, HEAD)',
  '├── /v1/admin/invoices/:order_number/download/pdf (GET, HEAD)',
  // FC 084: the stock and its ledger (inventory:*); every change of a movement is a 405.
  '├── /v1/admin/inventory/summary (GET, HEAD)',
  '├── /v1/admin/inventory/movements (GET, HEAD, POST, PUT, PATCH, DELETE)',
  '│   └── /:id (PUT, PATCH, DELETE)',
  // FC 148: the merchandise of a whole grid, all of it or none (inventory:write).
  '├── /v1/admin/inventory/adjustments/batch (POST)',
  // FC 131: the transfers between stores; editing or erasing one is a 405.
  '├── /v1/admin/inventory/transfers (GET, HEAD, POST, PUT, PATCH, DELETE)',
  '│   └── /:id (GET, HEAD, PUT, PATCH, DELETE)',
  '│       ├── /receive (POST)',
  '│       ├── /dispatch (POST)',
  '│       └── /cancel (POST)',
  // FC 061: the shipping console (shipping:manage); FC 110 adds the weight brackets.
  '├── /v1/admin/shipping (GET, HEAD)',
  '│   ├── /config (PUT)',
  '│   ├── /rules (PUT)',
  '│   └── /weight-rules (PUT)',
  // FC 127: the stores (inventory:read to look, locations:manage to change).
  '├── /v1/admin/locations (GET, HEAD, POST)',
  '│   ├── /directory (GET, HEAD)',
  '│   └── /:id (PATCH)',
  // FC 087: the CRM (crm:read to look, crm:write to change); erasing a note or a tag is a 405,
  // and taking a tag off a customer is a POST (804_AN).
  '├── /v1/admin/crm/customers (GET, HEAD)',
  '│   └── /:id (GET, HEAD)',
  '│       ├── /notes (POST)',
  '│       │   └── /:note_id (DELETE)',
  '│       └── /tags (POST)',
  '│           └── /:tag_id/remove (POST)',
  '├── /v1/admin/crm/tags (GET, HEAD, POST)',
  '│   └── /:id (PATCH, DELETE)',
  // FC 088: the e-mail campaigns; erasing one is a 405.
  '├── /v1/admin/campaigns (GET, HEAD, POST)',
  '│   ├── /deliverability (GET, HEAD)',
  '│   ├── /audience-preview (POST)',
  '│   └── /:id (DELETE)',
  '│       ├── /launch (POST)',
  '│       └── /cancel (POST)',
  // FC 029 F2: the catalog backoffice (catalog:write). Its DELETE /v1/admin/catalog/* refusal
  // is a wildcard this view does not print; routes/catalogAdmin.test.ts proves its 405.
  '├── /v1/admin/catalog/media (POST)',
  // FC 115: a photo from a supplier's link, read through the API.
  '│   ├── /supplier-photos (POST)',
  '│   └── /fetch-supplier (POST)',
  '├── /v1/admin/catalog/brands (GET, HEAD, POST)',
  '│   └── /:id (PATCH)',
  '├── /v1/admin/catalog/facets (GET, HEAD)',
  '├── /v1/admin/catalog/facet-groups (POST)',
  '│   └── /:id (PATCH)',
  '│       └── /values (POST)',
  '├── /v1/admin/catalog/facet-values/:id (PATCH)',
  // FC 148: families of products, born with their variants or made out of loose ones.
  '├── /v1/admin/catalog/families (GET, HEAD, POST)',
  '│   ├── /merge (POST)',
  '│   └── /:id (PATCH)',
  '│       └── /variants (POST)',
  '├── /v1/admin/catalog/product-types (GET, HEAD, POST)',
  '│   └── /:id (PATCH)',
  '├── /v1/admin/catalog/products (GET, HEAD, POST)',
  '│   └── /:id (GET, HEAD, PATCH)',
  '│       └── /media (PATCH)',
  '├── /v1/admin/catalog/publish (POST)',
  // FC 116: the real state of the publication.
  '│   └── /status (GET, HEAD)',
  '├── * (OPTIONS)',
  // FC 099 F1: whether the store is in maintenance, public and never cached.
  '├── /v1/status (GET, HEAD)',
  // FC 093: the one-click unsubscribe of the back-in-stock alerts.
  '├── /v1/stock-alerts/unsubscribe (POST)',
  // FC 099 F1: the deploy's maintenance window, only with MAINTENANCE_DEPLOY_TOKEN (401 otherwise).
  '├── /v1/internal/maintenance/deploy-start (POST)',
  '├── /v1/internal/maintenance/deploy-end (POST)',
  // FC 012: payment notifications, accepted only with the processor's signature.
  '├── /v1/webhooks/stripe (POST)',
  '└── /v1/webhooks/mercadopago (POST)',
  '',
].join('\n');

// Fastify plugins that would bring cookies, sessions or credentials into the API.
const AUTH_PLUGINS = [
  '@fastify/cookie',
  '@fastify/session',
  '@fastify/secure-session',
  '@fastify/jwt',
  '@fastify/auth',
  '@fastify/basic-auth',
  '@fastify/bearer-auth',
  '@fastify/passport',
  '@fastify/oauth2',
];

const emptyDb: Db & Transactional = {
  query: async <Row>() => [] as Row[],
  ping: async () => undefined,
  // Runs the work on this same fake: no real transaction is needed in memory.
  transaction(work) {
    return work(this);
  },
  close: async () => undefined,
};

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    config: loadConfig({
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
    }),
    db: emptyDb,
    rate: async () => null,
    logger: false,
  });
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app.close();
});

describe('A01 closed route inventory', () => {
  it('OWASP-A01 · exposes exactly the public routes, the sign-in routes, the account, the panel and the payment webhooks', () => {
    expect(app.printRoutes({ commonPrefix: false })).toBe(INVENTORY);
  });

  it('OWASP-A01 · answers 404 problem+json to unknown and privileged-looking paths', async () => {
    for (const url of [
      '/admin',
      '/v1/login',
      '/api/users',
      '/v1/orders',
      '/.env',
    ]) {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toContain(
        'application/problem+json'
      );
      expect(response.json()).toMatchObject({
        status: 404,
        title: 'Not found',
      });
    }
  });

  it('OWASP-A01 · answers 404 problem+json to a method the route does not declare', async () => {
    const attempts = [
      { method: 'PUT', url: '/v1/catalog' },
      { method: 'DELETE', url: '/v1/catalog/tienda-expedicion' },
      { method: 'PATCH', url: '/v1/exchange-rate' },
      { method: 'POST', url: '/health' },
      { method: 'GET', url: '/v1/cart/quote' },
      { method: 'DELETE', url: '/v1/cart/quote' },
    ] as const;
    for (const attempt of attempts) {
      const response = await app.inject(attempt);
      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toContain(
        'application/problem+json'
      );
    }
  });

  it('OWASP-A01 · grants cross-origin reads to the site only', async () => {
    const site = await app.inject({
      url: '/health',
      headers: { origin: 'https://yekora.mx' },
    });
    expect(site.headers['access-control-allow-origin']).toBe(
      'https://yekora.mx'
    );
    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/v1/cart/quote',
      headers: {
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
      },
    });
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('OWASP-A01 · answers no local server in production, credentials or not (T2.2d2, 295_AN)', async () => {
    const production = await buildApp({
      config: loadConfig({
        DB_HOST: '127.0.0.1',
        DB_USER: 'u123456789_yekora',
        DB_NAME: 'u123456789_yekora',
      }),
      db: emptyDb,
      rate: async () => null,
      logger: false,
    });
    try {
      for (const origin of ['http://localhost:3000', 'http://localhost:3100']) {
        const preflight = await production.inject({
          method: 'OPTIONS',
          url: '/v1/account/me',
          headers: { origin, 'access-control-request-method': 'GET' },
        });
        expect(
          preflight.headers['access-control-allow-origin']
        ).toBeUndefined();
      }
      const site = await production.inject({
        url: '/health',
        headers: { origin: 'https://yekora.mx' },
      });
      expect(site.headers['access-control-allow-origin']).toBe(
        'https://yekora.mx'
      );
      expect(site.headers['access-control-allow-credentials']).toBe('true');
    } finally {
      await production.close();
    }
  });
});

describe('A01 signed-in surface behind the guard (FC 028)', () => {
  it('OWASP-A01 · answers no /v1/account or /v1/admin route without the identity secrets (503), never its data', async () => {
    for (const request of [
      { method: 'GET', url: '/v1/account/me' },
      { method: 'POST', url: '/v1/account/logout' },
      { method: 'GET', url: '/v1/account/orders' },
      { method: 'GET', url: '/v1/admin/orders' },
      { method: 'GET', url: '/v1/admin/orders/YEK-2026-AB12CD34' },
    ] as const) {
      const response = await app.inject(request);
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ detail: 'AUTH_UNAVAILABLE' });
    }
  });

  it('OWASP-A01 · keeps the panel to read-only orders, the administrators console and the catalog: no other /admin or /v1/admin route exists', () => {
    const panel = app
      .printRoutes({ commonPrefix: false })
      .split('\n')
      .filter((line) => /\/admin\b/.test(line));
    expect(panel).toEqual([
      '├── /v1/admin/users (GET, HEAD, POST)',
      '├── /v1/admin/reviews (GET, HEAD)',
      '├── /v1/admin/retention/preview (GET, HEAD)',
      '├── /v1/admin/retention/purge (POST)',
      '├── /v1/admin/retention/orders/:order_number/legal-hold (PATCH)',
      '├── /v1/admin/returns (GET, HEAD)',
      '├── /v1/admin/roles (GET, HEAD, POST)',
      '├── /v1/admin/orders (GET, HEAD, POST, PUT, PATCH, DELETE)',
      '├── /v1/admin/payments/health (GET, HEAD)',
      // FC 075: the payments mode switch (users:manage: the owner and the administrators).
      '├── /v1/admin/payments/mode/history (GET, HEAD)',
      '├── /v1/admin/payments/mode/prepare (POST)',
      '├── /v1/admin/payments/mode/confirm (POST)',
      // FC 076: the till of the point of sale (pos:shift).
      '├── /v1/admin/pos/shifts/current (GET, HEAD)',
      '├── /v1/admin/pos/shifts/open (POST)',
      '├── /v1/admin/pos/shifts/movements (POST)',
      '├── /v1/admin/pos/shifts/:id/close (POST)',
      '├── /v1/admin/pos/products (GET, HEAD)',
      '├── /v1/admin/pos/checkout (POST)',
      '├── /v1/admin/pos/orders/:order_number/receipt (GET, HEAD)',
      // FC 085: scheduled offers and coupons.
      '├── /v1/admin/pricing/promotions (GET, HEAD, POST, DELETE)',
      '├── /v1/admin/pricing/coupons (GET, HEAD, POST, DELETE)',
      // FC 099 F1: the maintenance window (users:manage).
      '├── /v1/admin/maintenance (GET, HEAD)',
      '├── /v1/admin/mail/templates (GET, HEAD)',
      '├── /v1/admin/invoices/requests (POST, GET, HEAD)',
      '├── /v1/admin/invoices/:order_number/download/xml (GET, HEAD)',
      '├── /v1/admin/invoices/:order_number/download/pdf (GET, HEAD)',
      // FC 084: the stock and its append-only ledger.
      '├── /v1/admin/inventory/summary (GET, HEAD)',
      '├── /v1/admin/inventory/movements (GET, HEAD, POST, PUT, PATCH, DELETE)',
      '├── /v1/admin/inventory/adjustments/batch (POST)',
      '├── /v1/admin/inventory/transfers (GET, HEAD, POST, PUT, PATCH, DELETE)',
      '├── /v1/admin/shipping (GET, HEAD)',
      '├── /v1/admin/locations (GET, HEAD, POST)',
      // FC 087: the CRM.
      '├── /v1/admin/crm/customers (GET, HEAD)',
      '├── /v1/admin/crm/tags (GET, HEAD, POST)',
      // FC 088: the e-mail campaigns.
      '├── /v1/admin/campaigns (GET, HEAD, POST)',
      '├── /v1/admin/catalog/media (POST)',
      '├── /v1/admin/catalog/brands (GET, HEAD, POST)',
      '├── /v1/admin/catalog/facets (GET, HEAD)',
      '├── /v1/admin/catalog/facet-groups (POST)',
      '├── /v1/admin/catalog/facet-values/:id (PATCH)',
      '├── /v1/admin/catalog/families (GET, HEAD, POST)',
      '├── /v1/admin/catalog/product-types (GET, HEAD, POST)',
      '├── /v1/admin/catalog/products (GET, HEAD, POST)',
      '├── /v1/admin/catalog/publish (POST)',
    ]);
    // The one DELETE under the catalog is the wildcard refusal (FC 029 T2.3b). Since FC 087 the
    // tree shares the «c» of /crm and /catalog, and since FC 088 the «ca» of /campaigns, so the
    // catalog node prints as «talog/».
    expect(app.printRoutes({ method: 'DELETE' })).toMatch(
      /[─ ](?:c?a)?talog\/\n.*└── \* \(DELETE\)/
    );
  });

  it('OWASP-A01 · reads its one cookie by hand: no cookie, session or credential plugin', () => {
    const manifest = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../package.json', import.meta.url)),
        'utf8'
      )
    ) as { dependencies?: Record<string, string> };
    const installed = Object.keys(manifest.dependencies ?? {});
    expect(installed.filter((name) => AUTH_PLUGINS.includes(name))).toEqual([]);
  });
});
