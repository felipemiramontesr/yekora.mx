/**
 * The outbox (FC 028 F1, ADR 0013, T1.3 T, T2.4b): a route never sends mail, it queues it in
 * `outbox_events` inside the same transaction as the change it reports, then marks the request
 * so app.ts wakes the dispatcher once the answer has left. This module has no SMTP client; only
 * services/outboxDispatcher.ts does (scripts/checkPlatformGuards.ts).
 *
 * A payload carries ids and ciphertext only: the recipient's address is looked up when the
 * message is sent, a sign-in code waits encrypted under TOTP_ENCRYPTION_KEY, and an order mail
 * carries just the order id (FC 066 T2.2).
 *
 * @module
 */
import type { TxQuery } from './db';
import type { MailLocale } from './emailTemplate';
import type { MailKind } from './mailSamples';

/**
 * The mail the API sends. Every event may name the language of its message (`locale`, FC 065
 * T1.1): `en` asks for English; anything else, or nothing, is Mexican Spanish. A message is
 * never written in both.
 */
export type MailEvent = (
  | {
      /** The 6-digit sign-in code of an `EMAIL` challenge. */
      type: 'SIGN_IN_CODE';
      userId: string;
      challengeId: string;
      /** `v1:` ciphertext of the code, bound to the challenge id. */
      code: string;
    }
  | {
      /** Security alert: the authenticator was turned on for the account. */
      type: 'TOTP_ENABLED';
      userId: string;
    }
  | {
      /** Security alert: the second factor was turned off, by the person or by the owner (FC 079). */
      type: 'TOTP_DISABLED';
      userId: string;
    }
  | {
      /** Security alert: the owner turned off the second factor the person lost (FC 079 T1.5). */
      type: 'TOTP_RECOVERED';
      userId: string;
    }
  | {
      /** Security alert: new backup codes replaced the old ones (FC 079). */
      type: 'TOTP_BACKUP_CODES_REGENERATED';
      userId: string;
    }
  | {
      /** The account was cancelled by its holder (FC 080, ARCO). */
      type: 'ACCOUNT_CANCELLED';
      userId: string;
      /** `v1:` ciphertext of `{ email, name }`, bound to the id of the account that is gone. */
      contact: string;
      /**
       * How many orders the cancellation blocked and the day their term ends (FC 096, LFPDPPP art.
       * 24). A mail queued before this field existed carries neither.
       */
      blockedOrdersCount?: number;
      blockedUntilIso?: string | null;
    }
  | {
      /** The 15-minute link of «¿Olvidaste tu contraseña?» (FC 042 T1.1). */
      type: 'PASSWORD_RESET';
      userId: string;
      /** `v1:` ciphertext of the link's token, bound to the user id. */
      token: string;
    }
  | {
      /**
       * The invitation to the staff (FC 100 T0.1): its own 24-hour link and its own words, never
       * the mail of «¿Olvidaste tu contraseña?».
       */
      type: 'STAFF_INVITED';
      userId: string;
      /** `v1:` ciphertext of the link's token, bound to the user id. */
      token: string;
      /** Slugs of the staff roles given; the mail shows their names. */
      roles: readonly string[];
      /** Whether the account already had a password (a buyer brought into the staff). */
      existing: boolean;
    }
  | {
      /** Security alert: the password changed through a reset link (FC 042 T2.3). */
      type: 'PASSWORD_CHANGED';
      userId: string;
    }
  | {
      /** The owner approved a change of the payments mode (FC 075, K-75). */
      type: 'PAYMENTS_MODE_APPROVED';
      userId: string;
      targetMode: 'sandbox' | 'live';
    }
  | {
      /** The owner or an administrator opened a maintenance window (FC 099 F1). */
      type: 'MAINTENANCE_ENABLED';
      userId: string;
      /** When it ends by itself, ISO 8601. */
      endsAt: string;
    }
  | {
      /** The owner or an administrator closed the maintenance window (FC 099 F1). */
      type: 'MAINTENANCE_DISABLED';
      userId: string;
    }
  | {
      /** A processor did not answer the health probe (FC 075). */
      type: 'PAYMENTS_PROBE_FAILED';
      userId: string;
      processor: string;
    }
  | {
      /** Ten or more webhooks with a bad signature arrived in ten minutes (FC 075). */
      type: 'WEBHOOK_SIGNATURE_ANOMALY';
      userId: string;
      processor: string;
    }
  | {
      /** The invoice of an order was uploaded (FC 077): its files travel attached. */
      type: 'INVOICE_DELIVERED';
      /** `invoice_requests.id`: the address and the files are read only when the mail is sent. */
      requestId: number;
      orderId: number;
    }
  | {
      /** The receipt of a counter sale the buyer asked to get by e-mail (FC 076, K-79). */
      type: 'POS_RECEIPT_EMAIL';
      orderId: number;
    }
  | {
      /** The payment of an order was confirmed (FC 066, K-88). */
      type: 'ORDER_CONFIRMED';
      /** `orders.id`: the buyer's data is read and decrypted only when the mail is sent. */
      orderId: number;
    }
  | {
      /** The reservation of an order lapsed unpaid (FC 066). */
      type: 'ORDER_EXPIRED';
      orderId: number;
    }
  | {
      /** An order was cancelled because its payment page could not be opened (FC 066). */
      type: 'ORDER_CANCELLED';
      orderId: number;
    }
  | {
      /** An operator started preparing a paid order (FC 068, K-48). */
      type: 'ORDER_PREPARED';
      orderId: number;
    }
  | {
      /** The whole payment of an order was refunded at the processor (FC 069, K-76). */
      type: 'ORDER_REFUNDED';
      orderId: number;
    }
  | {
      /** A return was refunded, whole or in part (FC 071, K-80). */
      type: 'RETURN_REFUNDED';
      orderId: number;
      /** What went back, MXN cents. */
      refundMxnCents: number;
    }
  | {
      /** An operator shipped a paid order and registered its parcel (FC 068, K-48). */
      type: 'ORDER_SHIPPED';
      orderId: number;
    }
  | {
      /** A product the account asked about is back in stock (FC 093, K-39). */
      type: 'STOCK_BACK_IN_STOCK';
      userId: string;
      /** `products.id`: its name and link are read when the mail is sent. */
      productId: number;
    }
  | MailTemplateTest
) & {
  /** The language the message asks for, if any. */
  locale?: string;
};

/**
 * A test of one mail of the catalog, asked from the mail panel (FC 102 F2, T1.3). It wraps a
 * {@link MailKind} and is not one: the catalog stays closed at 25 kinds. It renders that kind's
 * sample, with made-up data and the store's current words, and goes only to the account that
 * asked for it, its subject marked as a test.
 */
export interface MailTemplateTest {
  type: 'MAIL_TEMPLATE_TEST';
  /** The kind of mail to show. */
  kind: MailKind;
  /** The language of the sample. */
  locale: MailLocale;
  /** Who asked for it: the only recipient, looked up when the message is sent. */
  userId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by a route that queued mail, so app.ts wakes the dispatcher after the answer. */
    outboxQueued: boolean;
  }
}

/**
 * Queues one message, in the caller's transaction.
 *
 * @param tx - The transaction of the change the message reports.
 * @param event - What to send.
 */
export async function enqueueMail(
  tx: TxQuery,
  event: MailEvent
): Promise<void> {
  const { type, ...payload } = event;
  await tx.query(
    'INSERT INTO outbox_events (event_type, payload) VALUES (?, ?)',
    [type, JSON.stringify(payload)]
  );
}

/**
 * The queued mail of one campaign recipient (FC 088 T2.2), `{ campaignId, deliveryId, userId }`.
 * The launch queues all of them at once with one INSERT ... SELECT (services/campaigns.ts), and the
 * dispatcher sends them at their own, slower pace and closes each delivery.
 */
export const CAMPAIGN_EMAIL = 'CAMPAIGN_EMAIL';

/** The queued order to forget a customer at Stripe: not mail, but it shares the retries. */
export const CUSTOMER_DELETION = 'STRIPE_CUSTOMER_DELETED';

/**
 * Queues, in the transaction that deletes an account, forgetting its customer at Stripe and the
 * card it kept there (FC 080 T2.2): never a network call inside that transaction.
 *
 * @param tx - The transaction.
 * @param customerId - Stripe's id of the customer (`cus_…`), which names no person.
 */
export async function enqueueCustomerDeletion(
  tx: TxQuery,
  customerId: string
): Promise<void> {
  await tx.query(
    'INSERT INTO outbox_events (event_type, payload) VALUES (?, ?)',
    [CUSTOMER_DELETION, JSON.stringify({ customerId })]
  );
}
