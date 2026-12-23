/**
 * API configuration from the environment (FC 008), validated once at startup.
 *
 * Production fails closed (ADR 0006, R4): missing database settings stop the process before it
 * listens, instead of running half-configured. Secrets are read here and never logged.
 *
 * Payments (FC 012, 092_AN §2): PAYMENTS_MODE is declared, never inferred. In `sandbox` only
 * test keys are accepted and in `live` only live keys, so a mixed set stops the start instead
 * of charging with the wrong account. A processor needs both of its secrets or none, and the
 * checkout needs its three secrets (personal-data key and two peppers) or none. Without them
 * the checkout answers 503: closed, never half-open (T1.1 K).
 *
 * Mercado Pago (FC 019): its test credentials may also start with `APP_USR-`, the live prefix,
 * so the prefix alone no longer tells the accounts apart. In `sandbox` such a token needs the
 * operator's MP_SANDBOX_IS_TEST_ACCOUNT=true here, and `start` then asks Mercado Pago whether
 * the account really is a test one (in `live`, that it is not) before listening.
 *
 * Identity (FC 028): AUTH_SECRET (session and one-time code keys) and TOTP_ENCRYPTION_KEY (TOTP
 * secrets at rest, 277_AN V2) come together or not at all; each is 32 random bytes in base64.
 * Without them every /v1/auth and /v1/account route answers 503: closed, never half-open.
 *
 * GitHub (FC 107): GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID and GITHUB_APP_PRIVATE_KEY come
 * together or not at all, and need GITHUB_REPOSITORY (`owner/name`). The key is rebuilt into
 * canonical PEM whatever way it was pasted (Hostinger's field keeps it on one line); a key that is
 * not a usable RSA key stops the start, and no message repeats any part of it.
 *
 * Mail (FC 028 F1, ADR 0013): SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and MAIL_FROM come
 * together or not at all. Without them nothing is sent, the outbox keeps every message, and a
 * sign-in that needs the e-mail code answers 503 MAIL_UNAVAILABLE.
 *
 * @module
 */
import { z } from 'zod';
import { parseAuthKey } from './services/authCrypto';
import { parsePiiKey } from './services/checkoutCrypto';
import {
  type GitHubAppCredentials,
  isRepository,
  normalizePrivateKey,
} from './services/githubApp';
import type { MercadoPagoSecrets } from './services/mercadoPagoAdapter';
import type { StripeSecrets } from './services/stripeAdapter';
import { webhookSecretsOf } from './services/webhookSecrets';

/** The public site: the only origin a production deployment answers to. */
const SITE_ORIGIN = 'https://yekora.mx';
/** The local servers (dev and E2E), allowed only next to a local database. */
const LOCAL_ORIGINS = ['http://localhost:3000', 'http://localhost:3100'];

/**
 * Origins allowed by CORS (FC 028 T2.2d2, 295_AN): only the public site in production. The two
 * local servers are allowed only when the database is a local one (`yekora_…`), so a deployment
 * on Hostinger's database (`u<id>_yekora…`) never answers them, even without NODE_ENV.
 */
function corsOrigins(isProduction: boolean, database: string): string[] {
  const local = !isProduction && database.startsWith('yekora_');
  return local ? [SITE_ORIGIN, ...LOCAL_ORIGINS] : [SITE_ORIGIN];
}

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().nonnegative().default(3001),
  HOST: z.string().default('0.0.0.0'),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().default(''),
  // Same rule as scripts/lib/migrations.ts::isYekoraDatabase: `yekora_…` locally, Hostinger's
  // `u<digits>_yekora[_…]` in production; never another project's database.
  DB_NAME: z
    .string()
    .regex(
      /^(?:u\d+_yekora(?:_[a-z0-9_]+)?|yekora_[a-z0-9_]+)$/,
      'must be a Yekora database'
    ),
  BANXICO_TOKEN: z.string().optional(),
  GITHUB_PUBLISH_TOKEN: z.string().optional(),
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_INSTALLATION_ID: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  GITHUB_REPOSITORY: z.string().optional(),
  MAINTENANCE_DEPLOY_TOKEN: z.string().optional(),
  YEKORA_FISCAL_RFC: z.string().optional(),
  API_VERSION: z.string().default('0.8.6'),
  GIT_SHA: z.string().default('dev'),
  PAYMENTS_MODE: z.enum(['sandbox', 'live']).default('sandbox'),
  SITE_URL: z.url().default('https://yekora.mx'),
  API_PUBLIC_URL: z.url().default('https://apiv1.yekora.mx'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  MP_ACCESS_TOKEN: z.string().optional(),
  MP_WEBHOOK_SECRET: z.string().optional(),
  MP_SANDBOX_IS_TEST_ACCOUNT: z.enum(['true', 'false']).default('false'),
  TERMINAL_CANCELLED_CARD_CASH_ENABLED: z
    .enum(['true', 'false'])
    .default('false'),
  CHECKOUT_PII_KEY: z.string().optional(),
  CUSTOMER_EMAIL_HMAC_PEPPER: z.string().optional(),
  ORDER_TOKEN_PEPPER: z.string().optional(),
  AUTH_SECRET: z.string().optional(),
  TOTP_ENCRYPTION_KEY: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().optional(),
});

/**
 * Key prefixes each mode accepts (Stripe secret or restricted keys; Mercado Pago tokens).
 * `APP_USR-` in sandbox is not proof of a test account: see `loadPayments` (FC 019).
 */
const KEY_PREFIXES = {
  sandbox: {
    stripe: ['sk_test_', 'rk_test_'],
    mercadoPago: ['TEST-', 'APP_USR-'],
  },
  live: { stripe: ['sk_live_', 'rk_live_'], mercadoPago: ['APP_USR-'] },
} as const;

/** The checkout's own secrets (FC 012), all three or none. */
export interface CheckoutSecrets {
  /** AES-256-GCM key of personal data (CHECKOUT_PII_KEY, 32 bytes). */
  piiKey: Buffer;
  /** Pepper of the e-mail lookup HMAC (CUSTOMER_EMAIL_HMAC_PEPPER). */
  emailPepper: string;
  /** Pepper of the order access token HMAC (ORDER_TOKEN_PEPPER). */
  tokenPepper: string;
}

/** Payment settings of this deployment. */
export interface PaymentsConfig {
  /** Declared mode: test keys only in `sandbox`, live keys only in `live`. */
  mode: 'sandbox' | 'live';
  /** Public site, for the processors' return URLs. */
  siteUrl: string;
  /** Public API, for the processors' webhook URLs. */
  apiUrl: string;
  /** Stripe account, or null when not configured. */
  stripe: StripeSecrets | null;
  /** Mercado Pago application, or null when not configured. */
  mercadoPago: MercadoPagoSecrets | null;
  /** Checkout secrets, or null when not configured. */
  checkout: CheckoutSecrets | null;
}

/** The identity secrets (FC 028), both or none. */
export interface AuthSecrets {
  /** AUTH_SECRET: keys the one-time code hashes. */
  secret: Buffer;
  /** TOTP_ENCRYPTION_KEY: encrypts TOTP secrets at rest. */
  totpKey: Buffer;
}

/** The SMTP account of the outbox (FC 028), all five settings or none. */
export interface MailConfig {
  /** SMTP server, e.g. smtp.hostinger.com. */
  host: string;
  /** 465 (implicit TLS) or 587 (STARTTLS). */
  port: number;
  /** Mailbox user, e.g. no-reply@yekora.mx. */
  user: string;
  /** Mailbox password. */
  password: string;
  /** Sender as shown, e.g. `YĒKORA <no-reply@yekora.mx>`. */
  from: string;
}

/** Database connection settings. */
export interface DbConfig {
  /** MariaDB host. */
  host: string;
  /** MariaDB port. */
  port: number;
  /** Database user. */
  user: string;
  /** Database password (empty only for local XAMPP root). */
  password: string;
  /** Database name; always Yekora's (`yekora_…` or Hostinger's `u<id>_yekora…`). */
  database: string;
}

/** Everything the API needs to start. */
export interface ApiConfig {
  /** Whether this is the production deployment. */
  isProduction: boolean;
  /** Origins CORS answers to, credentials included. */
  corsOrigins: string[];
  /** Port to listen on (Hostinger sets PORT). */
  port: number;
  /** Interface to bind. */
  host: string;
  /** Database settings. */
  db: DbConfig;
  /**
   * The RFC the shop invoices with (FC 077): an uploaded CFDI must be issued by it; without it
   * every upload is refused.
   */
  fiscalRfc: string | null;
  /** Banxico SIE token; without it the API serves the last stored FIX only. */
  banxicoToken: string | undefined;
  /**
   * Fine-grained GitHub token (Actions: write on yekora.mx only) that lets
   * `POST /v1/admin/catalog/publish` dispatch deploy.yml (FC 029 T2.5); without it the route is
   * closed (503).
   */
  publishToken: string | null;
  /** This repository as `owner/name` (GITHUB_REPOSITORY), or null when not configured. */
  githubRepository: string | null;
  /**
   * The GitHub App `yekora-catalog-publisher` (FC 107): it publishes the catalog snapshot and
   * the commit status `yekora/api-release`. Null when not configured.
   */
  githubApp: GitHubAppCredentials | null;
  /**
   * Bearer token of the deploy's maintenance window (FC 099 T1.3). A value shorter than 32
   * characters counts as missing: the internal routes then answer 401 to everyone (fail-closed).
   */
  maintenanceDeployToken: string | null;
  /** Released version, reported by /health. */
  version: string;
  /** Deployed commit, reported by /health and checked by the deploy smoke test. */
  sha: string;
  /**
   * Whether a terminal sale may be refunded in cash when its card was cancelled (FC 126 T1.3).
   * False unless `TERMINAL_CANCELLED_CARD_CASH_ENABLED=true`, which needs the bank's written
   * authorization.
   */
  cancelledCardCash: boolean;
  /** Payment processors and checkout secrets (FC 012). */
  payments: PaymentsConfig;
  /** Identity secrets, or null when not configured (FC 028). */
  auth: AuthSecrets | null;
  /** SMTP account of the outbox, or null when not configured (FC 028). */
  mail: MailConfig | null;
}

/** A bearer token of at least 32 characters, or null: a short one is as good as none. */
function strongToken(value?: string): string | null {
  const token = value?.trim() ?? '';
  return token.length >= 32 ? token : null;
}

/** A pair of secrets that must be configured together, or null when both are absent. */
function pair(name: string, a?: string, b?: string): [string, string] | null {
  if (!a && !b) return null;
  if (!a || !b) throw new Error(`${name} needs both of its secrets or none`);
  return [a, b];
}

/** Refuses a key whose prefix does not belong to the declared mode (092_AN §2). */
function checkMode(
  name: string,
  key: string,
  prefixes: readonly string[]
): void {
  if (!prefixes.some((prefix) => key.startsWith(prefix))) {
    throw new Error(`${name} does not match PAYMENTS_MODE`);
  }
}

function loadPayments(parsed: z.infer<typeof schema>): PaymentsConfig {
  const mode = parsed.PAYMENTS_MODE;
  const prefixes = KEY_PREFIXES[mode];
  const stripe = pair(
    'Stripe',
    parsed.STRIPE_SECRET_KEY,
    parsed.STRIPE_WEBHOOK_SECRET
  );
  if (stripe) {
    checkMode('STRIPE_SECRET_KEY', stripe[0], prefixes.stripe);
    // FC 075 T1.2: one secret, or the new and the old one while Stripe's is rotated.
    const secrets = webhookSecretsOf(stripe[1]);
    if (
      secrets.length === 0 ||
      !secrets.every((secret) => secret.startsWith('whsec_'))
    ) {
      throw new Error(
        'STRIPE_WEBHOOK_SECRET must be one or more whsec_ secrets'
      );
    }
  }
  const mercadoPago = pair(
    'Mercado Pago',
    parsed.MP_ACCESS_TOKEN,
    parsed.MP_WEBHOOK_SECRET
  );
  if (mercadoPago) {
    if (webhookSecretsOf(mercadoPago[1]).length === 0) {
      throw new Error('MP_WEBHOOK_SECRET holds no secret');
    }
    checkMode('MP_ACCESS_TOKEN', mercadoPago[0], prefixes.mercadoPago);
    // A live-looking token in sandbox needs the operator's word first (FC 019 T1.1 C); the
    // account itself is checked against Mercado Pago when the API starts (T1.1 V).
    if (
      mode === 'sandbox' &&
      mercadoPago[0].startsWith('APP_USR-') &&
      parsed.MP_SANDBOX_IS_TEST_ACCOUNT !== 'true'
    ) {
      throw new Error(
        'MISSING_APP_USR_CONFIRMATION: MP_ACCESS_TOKEN with APP_USR- in sandbox requires explicit MP_SANDBOX_IS_TEST_ACCOUNT=true'
      );
    }
  }
  const key = parsed.CHECKOUT_PII_KEY;
  const peppers = pair(
    'The checkout',
    parsed.CUSTOMER_EMAIL_HMAC_PEPPER,
    parsed.ORDER_TOKEN_PEPPER
  );
  if (Boolean(key) !== Boolean(peppers)) {
    throw new Error('The checkout needs its three secrets or none');
  }
  if (peppers?.some((pepper) => pepper.length < 32)) {
    throw new Error('Checkout peppers must be at least 32 characters');
  }
  return {
    mode,
    siteUrl: parsed.SITE_URL.replace(/\/$/, ''),
    apiUrl: parsed.API_PUBLIC_URL.replace(/\/$/, ''),
    stripe: stripe && { apiKey: stripe[0], webhookSecret: stripe[1] },
    mercadoPago: mercadoPago && {
      accessToken: mercadoPago[0],
      webhookSecret: mercadoPago[1],
    },
    checkout:
      key && peppers
        ? {
            piiKey: parsePiiKey(key),
            emailPepper: peppers[0],
            tokenPepper: peppers[1],
          }
        : null,
  };
}

/**
 * Parses and validates the environment.
 *
 * @param env - Usually `process.env`.
 * @returns The validated configuration.
 * @throws When a required setting is missing, or production has an empty DB password.
 */
export function loadConfig(env: Record<string, string | undefined>): ApiConfig {
  const parsed = schema.parse(env);
  const isProduction = parsed.NODE_ENV === 'production';
  if (isProduction && parsed.DB_PASSWORD === '') {
    throw new Error('DB_PASSWORD is required in production');
  }
  return {
    isProduction,
    corsOrigins: corsOrigins(isProduction, parsed.DB_NAME),
    port: parsed.PORT,
    host: parsed.HOST,
    db: {
      host: parsed.DB_HOST,
      port: parsed.DB_PORT,
      user: parsed.DB_USER,
      password: parsed.DB_PASSWORD,
      database: parsed.DB_NAME,
    },
    banxicoToken: parsed.BANXICO_TOKEN || undefined,
    publishToken: parsed.GITHUB_PUBLISH_TOKEN || null,
    ...loadGitHub(parsed),
    maintenanceDeployToken: strongToken(parsed.MAINTENANCE_DEPLOY_TOKEN),
    fiscalRfc: parsed.YEKORA_FISCAL_RFC?.trim().toUpperCase() || null,
    version: parsed.API_VERSION,
    sha: parsed.GIT_SHA,
    cancelledCardCash: parsed.TERMINAL_CANCELLED_CARD_CASH_ENABLED === 'true',
    payments: loadPayments(parsed),
    auth: loadAuth(parsed),
    mail: loadMail(parsed),
  };
}

function loadGitHub(
  parsed: z.infer<typeof schema>
): Pick<ApiConfig, 'githubRepository' | 'githubApp'> {
  const repository = parsed.GITHUB_REPOSITORY?.trim() || null;
  if (repository !== null && !isRepository(repository)) {
    throw new Error('GITHUB_REPOSITORY must be owner/name');
  }
  const { GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID, GITHUB_APP_PRIVATE_KEY } =
    parsed;
  const settings = [
    GITHUB_APP_ID,
    GITHUB_APP_INSTALLATION_ID,
    GITHUB_APP_PRIVATE_KEY,
  ];
  const given = settings.filter(Boolean).length;
  if (given === 0) return { githubRepository: repository, githubApp: null };
  if (given < settings.length || repository === null) {
    throw new Error(
      'The GitHub App needs its id, installation, key and GITHUB_REPOSITORY, or none'
    );
  }
  const ids = [GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID].map((id) =>
    String(id).trim()
  );
  if (!ids.every((id) => /^\d+$/.test(id))) {
    throw new Error(
      'GITHUB_APP_ID and GITHUB_APP_INSTALLATION_ID must be numbers'
    );
  }
  return {
    githubRepository: repository,
    githubApp: {
      appId: ids[0],
      installationId: ids[1],
      privateKey: normalizePrivateKey(String(GITHUB_APP_PRIVATE_KEY)),
      repository,
    },
  };
}

function loadMail(parsed: z.infer<typeof schema>): MailConfig | null {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM } = parsed;
  const settings = [SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM];
  const given = settings.filter(Boolean).length;
  if (given === 0) return null;
  if (given < settings.length) {
    throw new Error('Mail needs all of its settings or none');
  }
  return {
    host: String(SMTP_HOST),
    port: Number(SMTP_PORT),
    user: String(SMTP_USER),
    password: String(SMTP_PASSWORD),
    from: String(MAIL_FROM),
  };
}

function loadAuth(parsed: z.infer<typeof schema>): AuthSecrets | null {
  const secrets = pair(
    'Identity',
    parsed.AUTH_SECRET,
    parsed.TOTP_ENCRYPTION_KEY
  );
  return (
    secrets && {
      secret: parseAuthKey('AUTH_SECRET', secrets[0]),
      totpKey: parseAuthKey('TOTP_ENCRYPTION_KEY', secrets[1]),
    }
  );
}
