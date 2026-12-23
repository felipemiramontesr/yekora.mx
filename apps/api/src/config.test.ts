import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const base = { DB_HOST: '127.0.0.1', DB_USER: 'root', DB_NAME: 'yekora_dev' };

describe('loadConfig', () => {
  it('fills safe defaults for local development', () => {
    expect(loadConfig(base)).toEqual({
      isProduction: false,
      cancelledCardCash: false,
      corsOrigins: [
        'https://yekora.mx',
        'http://localhost:3000',
        'http://localhost:3100',
      ],
      port: 3001,
      host: '0.0.0.0',
      db: {
        host: '127.0.0.1',
        port: 3306,
        user: 'root',
        password: '',
        database: 'yekora_dev',
      },
      banxicoToken: undefined,
      // FC 029 T2.5: no GitHub token, so publishing the catalog stays closed (503).
      publishToken: null,
      // FC 107: no repository and no GitHub App, so nothing is published to catalog-data.
      githubRepository: null,
      githubApp: null,
      // FC 099 T1.3: no deploy token, so the deploy's maintenance window answers 401.
      maintenanceDeployToken: null,
      // FC 077: no RFC of the store, so every upload of an invoice is refused.
      fiscalRfc: null,
      version: '0.8.6',
      sha: 'dev',
      // FC 012: sandbox by default and nothing configured, so the checkout stays closed (503).
      payments: {
        mode: 'sandbox',
        siteUrl: 'https://yekora.mx',
        apiUrl: 'https://apiv1.yekora.mx',
        stripe: null,
        mercadoPago: null,
        checkout: null,
      },
      // FC 028: no identity secrets, so /v1/auth and /v1/account stay closed (503).
      auth: null,
      // FC 028 F1: no SMTP account, so the outbox keeps every message unsent.
      mail: null,
    });
  });

  it('reads the production settings, including the deployed SHA and the Banxico token', () => {
    const config = loadConfig({
      ...base,
      NODE_ENV: 'production',
      PORT: '8080',
      DB_PASSWORD: 's3cret',
      BANXICO_TOKEN: 'token',
      GITHUB_PUBLISH_TOKEN: 'github_pat_x',
      GIT_SHA: 'abc123',
    });
    expect(config).toMatchObject({
      isProduction: true,
      port: 8080,
      banxicoToken: 'token',
      publishToken: 'github_pat_x',
      sha: 'abc123',
    });
    expect(config.db.password).toBe('s3cret');
  });

  it('keeps a deploy token of 32 characters or more, and counts a shorter one as none (FC 099 T1.3)', () => {
    const strong = 'm'.repeat(32);
    expect(
      loadConfig({ ...base, MAINTENANCE_DEPLOY_TOKEN: ` ${strong} ` })
        .maintenanceDeployToken
    ).toBe(strong);
    expect(
      loadConfig({ ...base, MAINTENANCE_DEPLOY_TOKEN: 'short' })
        .maintenanceDeployToken
    ).toBeNull();
  });

  it('fails closed in production without a database password', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(
      'DB_PASSWORD is required in production'
    );
  });

  it('accepts the Hostinger database of the account (u<id>_yekora)', () => {
    expect(
      loadConfig({ ...base, DB_NAME: 'u123456789_yekora' }).db.database
    ).toBe('u123456789_yekora');
  });

  it.each([
    ['a non-Yekora database', { ...base, DB_NAME: 'archon' }],
    [
      'another project on the same Hostinger account',
      { ...base, DB_NAME: 'u123456789_archon' },
    ],
    ['a missing host', { DB_USER: 'root', DB_NAME: 'yekora_dev' }],
  ])('refuses %s', (_case, env) => {
    expect(() => loadConfig(env)).toThrow();
  });

  it('treats an empty Banxico token as no token', () => {
    expect(
      loadConfig({ ...base, BANXICO_TOKEN: '' }).banxicoToken
    ).toBeUndefined();
  });

  it('answers only the public site in production or on Hostinger’s database (T2.2d2, 295_AN)', () => {
    const site = ['https://yekora.mx'];
    expect(
      loadConfig({ ...base, NODE_ENV: 'production', DB_PASSWORD: 'x' })
        .corsOrigins
    ).toEqual(site);
    // Without NODE_ENV, the database alone keeps the local servers out.
    expect(
      loadConfig({ ...base, DB_NAME: 'u123456789_yekora' }).corsOrigins
    ).toEqual(site);
  });
});

describe('loadConfig · payments (FC 012, 092_AN §2)', () => {
  const pii = Buffer.alloc(32, 7).toString('base64');
  const pepper = 'p'.repeat(32);
  const checkout = {
    CHECKOUT_PII_KEY: pii,
    CUSTOMER_EMAIL_HMAC_PEPPER: pepper,
    ORDER_TOKEN_PEPPER: `${pepper}x`,
  };
  const sandboxKeys = {
    STRIPE_SECRET_KEY: 'sk_test_1',
    STRIPE_WEBHOOK_SECRET: 'whsec_1',
    MP_ACCESS_TOKEN: 'TEST-1',
    MP_WEBHOOK_SECRET: 'mp_1',
  };

  it('reads a full sandbox: both processors and the checkout secrets', () => {
    const { payments } = loadConfig({
      ...base,
      ...sandboxKeys,
      ...checkout,
      SITE_URL: 'https://yekora.mx/',
      API_PUBLIC_URL: 'https://apiv1.yekora.mx/',
    });
    expect(payments).toEqual({
      mode: 'sandbox',
      siteUrl: 'https://yekora.mx',
      apiUrl: 'https://apiv1.yekora.mx',
      stripe: { apiKey: 'sk_test_1', webhookSecret: 'whsec_1' },
      mercadoPago: { accessToken: 'TEST-1', webhookSecret: 'mp_1' },
      checkout: {
        piiKey: Buffer.alloc(32, 7),
        emailPepper: pepper,
        tokenPepper: `${pepper}x`,
      },
    });
  });

  it('accepts live keys only in live mode, and restricted Stripe keys too', () => {
    const { payments } = loadConfig({
      ...base,
      PAYMENTS_MODE: 'live',
      STRIPE_SECRET_KEY: 'rk_live_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_1',
      MP_ACCESS_TOKEN: 'APP_USR-1',
      MP_WEBHOOK_SECRET: 'mp_1',
    });
    expect(payments.mode).toBe('live');
    expect(payments.stripe?.apiKey).toBe('rk_live_1');
    expect(payments.mercadoPago?.accessToken).toBe('APP_USR-1');
  });

  it('keeps cash for a cancelled card switched off unless it says true (FC 126 T2.4)', () => {
    const SWITCH = 'TERMINAL_CANCELLED_CARD_CASH_ENABLED';
    expect(loadConfig(base).cancelledCardCash).toBe(false);
    expect(loadConfig({ ...base, [SWITCH]: 'false' }).cancelledCardCash).toBe(
      false
    );
    expect(loadConfig({ ...base, [SWITCH]: 'true' }).cancelledCardCash).toBe(
      true
    );
    expect(() => loadConfig({ ...base, [SWITCH]: '1' })).toThrow(
      'Invalid option'
    );
  });

  it('accepts an APP_USR- token in sandbox once the operator confirms a test account (FC 019)', () => {
    const { payments } = loadConfig({
      ...base,
      MP_ACCESS_TOKEN: 'APP_USR-1',
      MP_WEBHOOK_SECRET: 'mp_1',
      MP_SANDBOX_IS_TEST_ACCOUNT: 'true',
    });
    expect(payments.mode).toBe('sandbox');
    expect(payments.mercadoPago).toEqual({
      accessToken: 'APP_USR-1',
      webhookSecret: 'mp_1',
    });
  });

  it.each([
    [
      'a live Stripe key in sandbox',
      { STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_WEBHOOK_SECRET: 'whsec_w' },
      'STRIPE_SECRET_KEY does not match PAYMENTS_MODE',
    ],
    [
      'a test Mercado Pago token in live',
      {
        PAYMENTS_MODE: 'live',
        MP_ACCESS_TOKEN: 'TEST-1',
        MP_WEBHOOK_SECRET: 'w',
      },
      'MP_ACCESS_TOKEN does not match PAYMENTS_MODE',
    ],
    [
      'an APP_USR- token in sandbox without the operator confirmation',
      { MP_ACCESS_TOKEN: 'APP_USR-1', MP_WEBHOOK_SECRET: 'w' },
      'MISSING_APP_USR_CONFIRMATION',
    ],
    [
      'an APP_USR- token in sandbox the operator marks as not a test account',
      {
        MP_ACCESS_TOKEN: 'APP_USR-1',
        MP_WEBHOOK_SECRET: 'w',
        MP_SANDBOX_IS_TEST_ACCOUNT: 'false',
      },
      'MISSING_APP_USR_CONFIRMATION',
    ],
    [
      'a Mercado Pago token of no known kind in sandbox',
      {
        MP_ACCESS_TOKEN: 'abc',
        MP_WEBHOOK_SECRET: 'w',
        MP_SANDBOX_IS_TEST_ACCOUNT: 'true',
      },
      'MP_ACCESS_TOKEN does not match PAYMENTS_MODE',
    ],
    [
      'a confirmation that is not true or false',
      { MP_SANDBOX_IS_TEST_ACCOUNT: 'yes' },
      'Invalid option',
    ],
    [
      'half of Stripe',
      { STRIPE_SECRET_KEY: 'sk_test_1' },
      'Stripe needs both of its secrets or none',
    ],
    [
      'half of Mercado Pago',
      { MP_WEBHOOK_SECRET: 'w' },
      'Mercado Pago needs both of its secrets or none',
    ],
    [
      'the key without peppers',
      { CHECKOUT_PII_KEY: pii },
      'The checkout needs its three secrets or none',
    ],
    [
      'peppers without the key',
      { CUSTOMER_EMAIL_HMAC_PEPPER: pepper, ORDER_TOKEN_PEPPER: pepper },
      'The checkout needs its three secrets or none',
    ],
    [
      'one pepper only',
      { CHECKOUT_PII_KEY: pii, ORDER_TOKEN_PEPPER: pepper },
      'The checkout needs both of its secrets or none',
    ],
    [
      'a short pepper',
      { ...checkout, ORDER_TOKEN_PEPPER: 'short' },
      'Checkout peppers must be at least 32 characters',
    ],
    [
      'a malformed personal-data key',
      { ...checkout, CHECKOUT_PII_KEY: 'abc' },
      'CHECKOUT_PII_KEY must be 32 random bytes',
    ],
    ['an unknown mode', { PAYMENTS_MODE: 'demo' }, 'Invalid option'],
  ])('refuses to start with %s', (_case, env, message) => {
    expect(() => loadConfig({ ...base, ...env })).toThrow(message);
  });
});

describe('loadConfig · identity (FC 028, 277_AN V2)', () => {
  const secret = Buffer.alloc(32, 1).toString('base64');
  const totp = Buffer.alloc(32, 2).toString('base64');

  it('reads both identity keys as 32-byte buffers', () => {
    const { auth } = loadConfig({
      ...base,
      AUTH_SECRET: secret,
      TOTP_ENCRYPTION_KEY: totp,
    });
    expect(auth?.secret).toEqual(Buffer.alloc(32, 1));
    expect(auth?.totpKey).toEqual(Buffer.alloc(32, 2));
  });

  it.each([
    [
      'only AUTH_SECRET',
      { AUTH_SECRET: secret },
      'Identity needs both of its secrets or none',
    ],
    [
      'only TOTP_ENCRYPTION_KEY',
      { TOTP_ENCRYPTION_KEY: totp },
      'Identity needs both of its secrets or none',
    ],
    [
      'a short AUTH_SECRET',
      { AUTH_SECRET: 'c2hvcnQ=', TOTP_ENCRYPTION_KEY: totp },
      'AUTH_SECRET must be 32 random bytes in base64',
    ],
    [
      'a short TOTP key',
      { AUTH_SECRET: secret, TOTP_ENCRYPTION_KEY: 'c2hvcnQ=' },
      'TOTP_ENCRYPTION_KEY must be 32 random bytes in base64',
    ],
  ])('refuses to start with %s', (_case, env, message) => {
    expect(() => loadConfig({ ...base, ...env })).toThrow(message);
  });
});

describe('loadConfig · mail (FC 028 F1, ADR 0013)', () => {
  const mail = {
    SMTP_HOST: 'smtp.hostinger.com',
    SMTP_PORT: '465',
    SMTP_USER: 'no-reply@yekora.mx',
    SMTP_PASSWORD: 'mailbox password',
    MAIL_FROM: 'YĒKORA <no-reply@yekora.mx>',
  };

  it('reads the SMTP account of the outbox', () => {
    expect(loadConfig({ ...base, ...mail }).mail).toEqual({
      host: 'smtp.hostinger.com',
      port: 465,
      user: 'no-reply@yekora.mx',
      password: 'mailbox password',
      from: 'YĒKORA <no-reply@yekora.mx>',
    });
  });

  it('refuses to start with only part of the account', () => {
    expect(() =>
      loadConfig({ ...base, ...mail, SMTP_PASSWORD: undefined })
    ).toThrow('Mail needs all of its settings or none');
  });
});

describe('FC 070 T1.1 · PaymentGatewayConfigurationGate(K, P, M) at start-up', () => {
  const STRIPE = {
    STRIPE_SECRET_KEY: 'sk_test_1',
    STRIPE_WEBHOOK_SECRET: 'whsec_w',
  };
  const MERCADO_PAGO = { MP_ACCESS_TOKEN: 'TEST-1', MP_WEBHOOK_SECRET: 'm' };

  it('K ⊤ P ⊤ M ⊤: GATEWAY_CONFIGURED_200, with a secret or a restricted test key in sandbox', () => {
    for (const key of ['sk_test_1', 'rk_test_1']) {
      const { payments } = loadConfig({
        ...base,
        STRIPE_SECRET_KEY: key,
        STRIPE_WEBHOOK_SECRET: 'whsec_w',
      });
      expect(payments.stripe?.apiKey).toBe(key);
    }
  });

  it('FC 075 T1.2: takes the new and the old webhook secret separated by a comma', () => {
    const { payments } = loadConfig({
      ...base,
      STRIPE_SECRET_KEY: 'sk_test_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_new,whsec_old',
    });
    expect(payments.stripe?.webhookSecret).toBe('whsec_new,whsec_old');
  });

  it.each([
    ['a secret without the whsec_ prefix', 'whsec_new,old'],
    ['no secret at all', ' , '],
  ])('FC 075 T1.2: refuses %s at start-up', (_name, secret) => {
    expect(() =>
      loadConfig({
        ...base,
        STRIPE_SECRET_KEY: 'sk_test_1',
        STRIPE_WEBHOOK_SECRET: secret,
      })
    ).toThrow('STRIPE_WEBHOOK_SECRET must be one or more whsec_ secrets');
  });

  it('FC 075 T1.2: refuses a Mercado Pago secret variable with no secret in it', () => {
    expect(() =>
      loadConfig({
        ...base,
        MP_ACCESS_TOKEN: 'TEST-1',
        MP_WEBHOOK_SECRET: ' , ',
      })
    ).toThrow('MP_WEBHOOK_SECRET holds no secret');
  });

  it.each([
    ['sk_live_1', 'sandbox'],
    ['rk_live_1', 'sandbox'],
    ['sk_test_1', 'live'],
    ['rk_test_1', 'live'],
  ])('K ⊤ P ⊤ M ⊥: %s in %s is GATEWAY_MODE_MISMATCH_ABORT', (key, mode) => {
    expect(() =>
      loadConfig({
        ...base,
        PAYMENTS_MODE: mode,
        STRIPE_SECRET_KEY: key,
        STRIPE_WEBHOOK_SECRET: 'whsec_w',
      })
    ).toThrow('STRIPE_SECRET_KEY does not match PAYMENTS_MODE');
  });

  it.each([
    ['a key without its webhook secret', { STRIPE_SECRET_KEY: 'sk_test_1' }],
    ['a webhook secret without its key', { STRIPE_WEBHOOK_SECRET: 'whsec_w' }],
    ['a token without its webhook secret', { MP_ACCESS_TOKEN: 'TEST-1' }],
    ['a webhook secret without its token', { MP_WEBHOOK_SECRET: 'm' }],
  ])('K ⊤ P ⊥: %s is GATEWAY_INCOMPLETE_ABORT', (_name, env) => {
    expect(() => loadConfig({ ...base, ...env })).toThrow(
      'needs both of its secrets or none'
    );
  });

  it('K ⊥: a processor with neither secret is PROCESSOR_ABSENT_OMITTED and the other keeps working', () => {
    const onlyStripe = loadConfig({ ...base, ...STRIPE }).payments;
    expect(onlyStripe.mercadoPago).toBeNull();
    expect(onlyStripe.stripe?.apiKey).toBe('sk_test_1');
    const onlyMercadoPago = loadConfig({ ...base, ...MERCADO_PAGO }).payments;
    expect(onlyMercadoPago.stripe).toBeNull();
    expect(onlyMercadoPago.mercadoPago?.accessToken).toBe('TEST-1');
  });

  it('K ⊥ for both: no processor is configured and the app still starts, with the checkout closed', () => {
    const { payments } = loadConfig(base);
    expect(payments.stripe).toBeNull();
    expect(payments.mercadoPago).toBeNull();
    expect(payments.checkout).toBeNull();
  });
});

describe('loadConfig · GitHub App (FC 107 T2.2)', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs1 = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const app = (key: string) => ({
    ...base,
    GITHUB_APP_ID: '6272922',
    GITHUB_APP_INSTALLATION_ID: '194225266',
    GITHUB_APP_PRIVATE_KEY: key,
    GITHUB_REPOSITORY: 'owner/repo.name',
  });
  /** Hostinger's one-line field: the line breaks became spaces. */
  const oneLine = (pem: string) => pem.trim().split('\n').join(' ');
  /** The breaks written out as `\n`. */
  const escaped = (pem: string) =>
    pem
      .trim()
      .split('\n')
      .join(String.raw`\n`);

  it.each([
    ['PKCS#1 with line breaks', pkcs1, pkcs1],
    ['PKCS#1 on one line with spaces (Hostinger)', oneLine(pkcs1), pkcs1],
    ['PKCS#1 with \\n written out', escaped(pkcs1), pkcs1],
    ['PKCS#8 with line breaks', pkcs8, pkcs8],
    ['PKCS#8 on one line with spaces (Hostinger)', oneLine(pkcs8), pkcs8],
    ['PKCS#8 with \\n written out', escaped(pkcs8), pkcs8],
    ['PKCS#1 with Windows line breaks', pkcs1.replaceAll('\n', '\r\n'), pkcs1],
  ])('rebuilds %s into the canonical PEM', (_case, pasted, canonical) => {
    expect(loadConfig(app(pasted)).githubApp).toEqual({
      appId: '6272922',
      installationId: '194225266',
      privateKey: canonical,
      repository: 'owner/repo.name',
    });
  });

  it('keeps GITHUB_REPOSITORY alone for the legacy token, without the App', () => {
    const config = loadConfig({ ...base, GITHUB_REPOSITORY: ' owner/repo ' });
    expect(config.githubRepository).toBe('owner/repo');
    expect(config.githubApp).toBeNull();
  });

  it.each([
    ['owner'],
    ['owner/repo/extra'],
    ['owner/../repo'],
    ['https://github.com/owner/repo'],
    ['owner/repo?x=1'],
    ['owner/repo#x'],
  ])('refuses the repository %s', (repository) => {
    expect(() =>
      loadConfig({ ...base, GITHUB_REPOSITORY: repository })
    ).toThrow('GITHUB_REPOSITORY must be owner/name');
  });

  it.each([
    ['without the key', { GITHUB_APP_PRIVATE_KEY: undefined }],
    ['without the installation', { GITHUB_APP_INSTALLATION_ID: '' }],
    ['without the repository', { GITHUB_REPOSITORY: undefined }],
  ])('refuses the App %s: all four or none', (_case, missing) => {
    expect(() => loadConfig({ ...app(pkcs1), ...missing })).toThrow(
      'The GitHub App needs its id, installation, key and GITHUB_REPOSITORY, or none'
    );
  });

  it('refuses ids that are not numbers', () => {
    expect(() => loadConfig({ ...app(pkcs1), GITHUB_APP_ID: 'abc' })).toThrow(
      'GITHUB_APP_ID and GITHUB_APP_INSTALLATION_ID must be numbers'
    );
  });

  const body = pkcs1.split('\n')[1];
  it.each([
    [
      'a value that is not PEM',
      body,
      'GITHUB_APP_PRIVATE_KEY is not a PEM private key',
    ],
    [
      'a header and a footer that disagree',
      pkcs1.replace('END RSA PRIVATE KEY', 'END PRIVATE KEY'),
      'GITHUB_APP_PRIVATE_KEY is not a PEM private key',
    ],
    [
      'a body that is not base64',
      pkcs1.replace(body, `${body.slice(0, 20)}!${body.slice(21)}`),
      'GITHUB_APP_PRIVATE_KEY has a malformed body',
    ],
    [
      'a body that is not a key',
      pkcs1.replace(body, 'AAAA'),
      'GITHUB_APP_PRIVATE_KEY is not a usable RSA key',
    ],
    [
      'a key that is not RSA',
      generateKeyPairSync('ed25519')
        .privateKey.export({ type: 'pkcs8', format: 'pem' })
        .toString(),
      'GITHUB_APP_PRIVATE_KEY is not a usable RSA key',
    ],
  ])('fails closed on %s, repeating none of it', (_case, key, message) => {
    let error: unknown;
    try {
      loadConfig(app(key));
    } catch (caught) {
      error = caught;
    }
    expect((error as Error).message).toBe(message);
    // A09: not even a fragment of the pasted key reaches the message.
    expect((error as Error).message).not.toContain(body.slice(0, 16));
  });
});
