/**
 * Privacy of the account (FC 080 F1, K-64d, LFPDPPP), behind `account:self` (the guard comes from
 * the contract, app.ts); every route touches only the account of its own session:
 *
 * - `GET /v1/account/privacy/export` (T1.2): the copy of one's data, five an hour per account;
 * - `GET` and `PATCH /v1/account/privacy/preferences` (T1.1): the consent to marketing mail;
 * - `POST /v1/account/privacy/cancel-account` (T1.3a, T1.3b): the cancellation, judged and applied
 *   in one transaction. Staff, and anyone with something still open, are refused; the mail, the
 *   trace and the order to forget the customer at Stripe are queued with the deletion.
 *
 * @module
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  accountCancelledSchema,
  cancelAccountRequestSchema,
  CANCELLATION_PHRASE,
  preferencesSavedSchema,
  preferencesUpdateSchema,
  privacyExportSchema,
  privacyPreferencesSchema,
} from '../../../../lib/account/privacyTypes';
import type { AuthSecrets } from '../config';
import { isPrivileged } from '../lib/permissions';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import { clearedDeviceCookie, clearedSessionCookie } from '../lib/session';
import {
  deleteAccount,
  exportAccount,
  exportsInTheLastHour,
  hasStaffHistory,
  isActiveAccount,
  lockAccount,
  pendingOperations,
  type PrivacyAccount,
  readPreferences,
  savePreferences,
  summarizeBlockedOrders,
} from '../services/accountPrivacy';
import { recordAudit } from '../services/audit';
import { encryptTotpSecret } from '../services/authCrypto';
import type { Db, Transactional, TxQuery } from '../services/db';
import type { SessionUser } from '../services/identity';
import { totpOf } from '../services/identity';
import { enqueueCustomerDeletion, enqueueMail } from '../services/outbox';
import { verifyPassword } from '../services/passwords';
import { linkedCustomer } from '../services/stripeCustomer';
import { verifySecondFactor } from '../services/totpStepUp';

/** What the privacy routes need. */
interface AccountPrivacyDeps {
  db: Db & Transactional;
  now: () => Date;
  auth: AuthSecrets | null;
  /** CHECKOUT_PII_KEY, or null while checkout is not configured. */
  piiKey: Buffer | null;
}

/** Ten answers to marketing mail a minute from one address, five tries of cancelling. */
const LIMITED = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
const CANCEL_LIMITED = {
  config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
};

/** The copies one account may ask for in an hour (T1.2 R). */
const EXPORTS_PER_HOUR = 5;

const CATEGORIES = [
  'profile',
  'addresses',
  'preferences',
  'fiscal',
  'orders',
  'returns',
  'invoices',
];

const userOf = (request: FastifyRequest) => request.user as SessionUser;

const refuse = (
  reply: FastifyReply,
  status: number,
  title: string,
  code: string,
  more: object = {}
) =>
  reply
    .code(status)
    .type(PROBLEM_TYPE)
    .send({ ...problem(status, title, code), ...more });

const inactive = (reply: FastifyReply) =>
  refuse(reply, 403, 'The account is not active', 'INACTIVE_ACCOUNT');

/** An audit entry of the account about itself. */
const audit = (
  db: TxQuery,
  request: FastifyRequest,
  action: string,
  after: unknown = null
) => {
  const { userId } = userOf(request);
  return recordAudit(db, {
    userId,
    action,
    entityType: 'user',
    entityId: userId,
    before: null,
    after,
    ip: request.ip,
  });
};

/** The copy of one's data, as a file to keep (T1.2). */
async function download(
  deps: AccountPrivacyDeps,
  request: FastifyRequest,
  reply: FastifyReply
) {
  const { userId } = userOf(request);
  if (!(await isActiveAccount(deps.db, userId))) return inactive(reply);
  if ((await exportsInTheLastHour(deps.db, userId)) >= EXPORTS_PER_HOUR) {
    return refuse(
      reply,
      429,
      'Too many downloads this hour',
      'EXPORT_RATE_LIMIT_EXCEEDED'
    );
  }
  let copy;
  try {
    // Without the key of the sealed data there is nothing it could open.
    copy = privacyExportSchema.parse(
      await exportAccount(deps.db, deps.piiKey as Buffer, userId, deps.now())
    );
  } catch (error) {
    request.log.error({ err: error }, 'account export failed');
    return refuse(
      reply,
      500,
      'The copy could not be built',
      'EXPORT_ASSEMBLY_FAILED'
    );
  }
  await audit(deps.db, request, 'PERSONAL_DATA_EXPORTED', {
    format: 'json',
    data_categories: CATEGORIES,
  });
  return reply
    .header(
      'content-disposition',
      `attachment; filename="yekora-datos-personales-${userId}.json"`
    )
    .header('cache-control', 'no-store')
    .send(copy);
}

/** Stores the answer to marketing mail (T1.1). */
async function answerMarketing(
  deps: AccountPrivacyDeps,
  request: FastifyRequest,
  reply: FastifyReply
) {
  const { userId } = userOf(request);
  if (!(await isActiveAccount(deps.db, userId))) return inactive(reply);
  const body = preferencesUpdateSchema.safeParse(request.body);
  if (!body.success) {
    return refuse(reply, 400, 'Invalid', 'INVALID_PREFERENCE_PAYLOAD');
  }
  const { marketingOptIn } = body.data;
  try {
    const saved = await deps.db.transaction(async (tx) => {
      await savePreferences(tx, { userId, marketingOptIn, ip: request.ip });
      await audit(tx, request, 'PRIVACY_PREFERENCES_UPDATED', {
        marketingOptIn,
      });
      return readPreferences(tx, userId);
    });
    return preferencesSavedSchema.parse({ success: true, ...saved });
  } catch (error) {
    request.log.error({ err: error }, 'privacy preference not stored');
    return refuse(
      reply,
      500,
      'Your answer could not be stored',
      'PREFERENCE_PERSISTENCE_FAILED'
    );
  }
}

/** A refusal of the cancellation; thrown, so the transaction undoes whatever it had done. */
class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
    readonly code: string,
    readonly more: object = {}
  ) {
    super(code);
  }
}

type Asked = ReturnType<typeof cancelAccountRequestSchema.parse>;

/** T1.3a: a customer who never acted as staff and has nothing open. */
async function assertEligible(tx: TxQuery, request: FastifyRequest) {
  const { userId, roles } = userOf(request);
  if (isPrivileged(roles) || (await hasStaffHistory(tx, userId))) {
    throw new Refusal(
      403,
      'A staff account is not cancelled here',
      'STAFF_ACCOUNT_CANCELLATION_FORBIDDEN'
    );
  }
  const open = await pendingOperations(tx, userId);
  if (Object.values(open).some(Boolean)) {
    throw new Refusal(
      400,
      'Something of this account is still open',
      'PENDING_OPERATIONS_ACTIVE',
      open
    );
  }
}

/** T1.3b: the password, the second factor if the account has one, and the typed words. */
async function assertConfirmed(
  tx: TxQuery,
  deps: AccountPrivacyDeps,
  userId: string,
  account: PrivacyAccount,
  asked: Asked
) {
  if (!(await verifyPassword(account.password_hash, asked.currentPassword))) {
    throw new Refusal(
      400,
      'The current password is not correct',
      'INVALID_CURRENT_PASSWORD'
    );
  }
  const totp = await totpOf(tx, userId);
  if (totp?.enabled) {
    const passed =
      asked.totpCode !== undefined &&
      (await verifySecondFactor(tx, {
        userId,
        code: asked.totpCode,
        encrypted: totp.encrypted,
        auth: deps.auth as AuthSecrets,
        now: deps.now(),
      }));
    if (!passed) {
      throw new Refusal(400, 'Invalid code', 'INVALID_2FA_CODE');
    }
  }
  if (asked.confirmationPhrase !== CANCELLATION_PHRASE) {
    throw new Refusal(
      400,
      'The confirmation words do not match',
      'INVALID_CONFIRMATION_PHRASE'
    );
  }
}

/** Judges and applies the cancellation inside one transaction. */
async function applyCancellation(
  tx: TxQuery,
  deps: AccountPrivacyDeps,
  request: FastifyRequest,
  asked: Asked
) {
  const { userId } = userOf(request);
  const account = await lockAccount(tx, userId);
  if (account === null || Number(account.is_active) !== 1) {
    throw new Refusal(403, 'The account is not active', 'INACTIVE_ACCOUNT');
  }
  await assertEligible(tx, request);
  await assertConfirmed(tx, deps, userId, account, asked);
  const { totpKey } = deps.auth as AuthSecrets;
  // LFPDPPP art. 24: the mail says what stays blocked and until when, read before the account goes.
  const blocked = await summarizeBlockedOrders(tx, userId);
  // The account will be gone when the mail leaves: the address travels sealed in the queue.
  await enqueueMail(tx, {
    type: 'ACCOUNT_CANCELLED',
    userId,
    contact: encryptTotpSecret(
      totpKey,
      userId,
      Buffer.from(
        JSON.stringify({ email: account.email, name: account.full_name })
      )
    ),
    locale: account.preferred_locale,
    ...blocked,
  });
  await audit(tx, request, 'ACCOUNT_CANCELLED_ARCO', {
    reason: 'ARCO_CANCELLATION',
  });
  const customer = await linkedCustomer(tx, userId);
  if (customer !== null) await enqueueCustomerDeletion(tx, customer);
  await deleteAccount(tx, userId);
}

/** The cancellation of the account of the session, and the end of its cookies. */
async function cancelAccount(
  deps: AccountPrivacyDeps,
  request: FastifyRequest,
  reply: FastifyReply
) {
  const body = cancelAccountRequestSchema.safeParse(request.body);
  if (!body.success) {
    return refuse(reply, 400, 'Invalid request', 'INVALID_REQUEST');
  }
  try {
    await deps.db.transaction((tx) =>
      applyCancellation(tx, deps, request, body.data)
    );
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    if (error.code === 'INVALID_CURRENT_PASSWORD') {
      await audit(deps.db, request, 'ACCOUNT_CANCELLATION_REFUSED');
    }
    return refuse(reply, error.status, error.title, error.code, error.more);
  }
  request.outboxQueued = true;
  return reply
    .header('set-cookie', [clearedSessionCookie(), clearedDeviceCookie()])
    .send(
      accountCancelledSchema.parse({
        success: true,
        message: 'ACCOUNT_CANCELLED_SUCCESSFULLY',
      })
    );
}

/**
 * Registers the privacy routes of the account.
 *
 * @param app - The application.
 * @param deps - Database, clock, identity secrets and the key of the sealed data.
 */
export function registerAccountPrivacyRoutes(
  app: FastifyInstance,
  deps: AccountPrivacyDeps
): void {
  app.get('/v1/account/privacy/export', LIMITED, (request, reply) =>
    download(deps, request, reply)
  );
  app.get('/v1/account/privacy/preferences', async (request, reply) => {
    const { userId } = userOf(request);
    if (!(await isActiveAccount(deps.db, userId))) return inactive(reply);
    return privacyPreferencesSchema.parse(
      await readPreferences(deps.db, userId)
    );
  });
  app.patch('/v1/account/privacy/preferences', LIMITED, (request, reply) =>
    answerMarketing(deps, request, reply)
  );
  app.post(
    '/v1/account/privacy/cancel-account',
    CANCEL_LIMITED,
    (request, reply) => cancelAccount(deps, request, reply)
  );
}
