/**
 * The outbox dispatcher (FC 028 F1, ADR 0013, 277_AN V3): the only module of the API that talks
 * SMTP (scripts/checkPlatformGuards.ts), and no route imports it. It sends what the routes
 * queued in `outbox_events`, never inside a request (T2.4a). What each message says, and its
 * brand template, come from `mailRender.ts`, which sends nothing (FC 100 F3).
 *
 * Two wake-ups, because LiteSpeed may suspend an idle process and a timer alone could leave a
 * sign-in code waiting (T1.3 S):
 * - `kick()`, from app.ts's `onResponse` hook, right after a route queued mail;
 * - a sweep every minute, and one at start, for retries and anything a suspension left behind.
 *
 * Each run takes at most {@link BATCH} due messages and sends them one by one, {@link GAP_MS}
 * apart, so a burst never exceeds the cadence Hostinger's SMTP accepts. Transactional mail goes
 * first; campaign mail (FC 088 T2.2) keeps its own pace of one every {@link CAMPAIGN_GAP_MS},
 * across runs, and a run of campaign mail yields to a kick, so a sign-in code never waits behind
 * a campaign. Each campaign mail is checked again right before it leaves, carries the RFC 8058
 * unsubscribe headers, and closes its delivery in the same transaction that marks the event. A message is claimed
 * with a conditional UPDATE before it is sent, so two runs (or two processes) never send it
 * twice; a claim left by a crash expires after {@link LEASE_MS}. A failed send waits with
 * capped exponential backoff and is marked FAILED after its `max_retries`.
 *
 * @module
 */
import nodemailer from 'nodemailer';
import { retryDelaySeconds } from '../../../../scripts/lib/outboxValidation';
import type { MailConfig } from '../config';
import {
  type CampaignMailEvent,
  campaignMailOf,
  closeDelivery,
  type DeliveryOutcome,
} from './campaigns';
import type { Db, Transactional, TxQuery } from './db';
import {
  campaignMessage,
  type MailMessage,
  renderMail,
  testMessageOf,
} from './mailRender';
import { renderSample } from './mailSamples';
import { readStoredOverrides } from './mailWords';
import { CAMPAIGN_EMAIL, CUSTOMER_DELETION, type MailEvent } from './outbox';

/** Messages one run sends at most. */
const BATCH = 10;
/** Pause between two messages of a run. */
const GAP_MS = 1000;
/** Pause between two campaign messages, in a run or across runs (FC 088 T0.3, 813_AN). */
const CAMPAIGN_GAP_MS = 4000;
/** How long a claimed message stays PROCESSING before a sweep may take it again. */
const LEASE_MS = 5 * 60_000;
/** Interval of the sweep. */
const SWEEP_MS = 60_000;

/** Sends one message, or throws. */
export type SendMail = (message: MailMessage) => Promise<void>;

/** The dispatcher of one application. */
interface OutboxDispatcher {
  /** Starts a run now, or one more right after the current run. */
  kick(): void;
  /** Resolves when no run is in progress. */
  drain(): Promise<void>;
  /** Starts the sweep and runs once. */
  start(): void;
  /** Stops the sweep. */
  stop(): void;
}

/** A due row of `outbox_events`. */
interface OutboxRow {
  id: number;
  event_type:
    MailEvent['type'] | typeof CUSTOMER_DELETION | typeof CAMPAIGN_EMAIL;
  payload: string;
  retry_count: number;
  max_retries: number;
}

/**
 * The SMTP sender of the configured mailbox (implicit TLS on 465, STARTTLS otherwise).
 *
 * @param mail - SMTP account.
 * @returns A {@link SendMail} that sends from `MAIL_FROM`.
 */
export function smtpSender(mail: MailConfig): SendMail {
  const transport = nodemailer.createTransport({
    host: mail.host,
    port: mail.port,
    secure: mail.port === 465,
    auth: { user: mail.user, pass: mail.password },
  });
  return async (message) => {
    await transport.sendMail({ from: mail.from, ...message });
  };
}

/** Marks an event done; one that sent nothing keeps no send time, so it spends no daily quota. */
async function markDone(
  db: Pick<Db, 'query'>,
  id: number,
  sentAt: Date | null
): Promise<void> {
  await db.query(
    "UPDATE outbox_events SET status = 'SENT', sent_at = ?, error_message = NULL WHERE id = ?",
    [sentAt, id]
  );
}

/**
 * Builds the dispatcher of one application.
 *
 * @param deps - Database, the key of queued codes and links, the key of the buyer's sealed data,
 *   the site's address (for links),
 *   the sender, clock, logger and, for tests, the pause.
 * @returns The dispatcher; nothing runs until {@link OutboxDispatcher.start} or a kick.
 */
export function createOutboxDispatcher(deps: {
  db: Db & Transactional;
  totpKey: Buffer;
  /** AUTH_SECRET, which keys the unsubscribe tokens of campaign mail (FC 088). */
  authSecret: Buffer;
  /** The API's public address, for the one-click unsubscribe header (FC 088). */
  apiUrl: string;
  /** Key of the buyer's sealed data; null while checkout is not configured (FC 066 T2.2). */
  piiKey: Buffer | null;
  siteUrl: string;
  send: SendMail;
  /** Forgets a customer at Stripe; absent while Stripe has no key (FC 080). */
  forgetCustomer?: (customerId: string) => Promise<void>;
  now: () => Date;
  log: {
    error(details: object, message: string): void;
    /** Where a mail that falls back to its default words is told (FC 102 T1.2). */
    warn(details: object, message: string): void;
  };
  wait?: (ms: number) => Promise<void>;
}): OutboxDispatcher {
  const { db } = deps;
  const wait =
    deps.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  let running: Promise<void> | null = null;
  let again = false;
  let timer: NodeJS.Timeout | undefined;
  /** When the last campaign mail left: their pace holds across runs. */
  let lastCampaignAt = Number.NEGATIVE_INFINITY;

  /**
   * Sends one campaign mail at its pace, unless the check right before it says the delivery ends
   * without one (T2.2).
   */
  async function sendCampaign(
    event: CampaignMailEvent,
    now: Date
  ): Promise<DeliveryOutcome> {
    const mail = await campaignMailOf(db, event);
    if (typeof mail === 'string') return mail;
    const message = campaignMessage(deps, mail, now);
    const elapsed = deps.now().getTime() - lastCampaignAt;
    if (elapsed < CAMPAIGN_GAP_MS) await wait(CAMPAIGN_GAP_MS - elapsed);
    try {
      await deps.send(message);
    } finally {
      lastCampaignAt = deps.now().getTime();
    }
    return 'SENT';
  }

  /** Sends the mail of a row, or does the one thing queued that is not mail. */
  async function carryOut(row: OutboxRow): Promise<void> {
    if (row.event_type !== CUSTOMER_DELETION) {
      const event = {
        type: row.event_type,
        ...JSON.parse(row.payload),
      } as MailEvent;
      if (event.type === 'MAIL_TEMPLATE_TEST') {
        // FC 102 F2: the sample of the kind, with the store's current words, to the asker only.
        const stored = await readStoredOverrides(db, event.kind, deps.log);
        const sample = await renderSample(
          event.kind,
          event.locale,
          stored[event.locale]
        );
        await deps.send(await testMessageOf(db, sample.message, event));
        return;
      }
      // FC 102 T1.2: the store's words, judged again; any doubt sends the defaults.
      const overrides = await readStoredOverrides(db, event.type, deps.log);
      await deps.send(await renderMail(db, deps, event, deps.now(), overrides));
      return;
    }
    if (!deps.forgetCustomer) throw new Error('STRIPE_NOT_CONFIGURED');
    const { customerId } = JSON.parse(row.payload) as { customerId: string };
    await deps.forgetCustomer(customerId);
  }

  async function deliver(row: OutboxRow): Promise<void> {
    const now = deps.now();
    const claim: unknown = await db.query(
      "UPDATE outbox_events SET status = 'PROCESSING', next_retry_at = ? WHERE id = ? AND status = 'PENDING'",
      [new Date(now.getTime() + LEASE_MS), row.id]
    );
    // Another run took it first.
    if ((claim as { affectedRows: number }).affectedRows !== 1) return;
    const campaign =
      row.event_type === CAMPAIGN_EMAIL
        ? (JSON.parse(row.payload) as CampaignMailEvent)
        : null;
    try {
      if (campaign === null) {
        await carryOut(row);
        await markDone(db, row.id, now);
        return;
      }
      const outcome = await sendCampaign(campaign, now);
      await db.transaction(async (tx) => {
        await markDone(tx, row.id, outcome === 'SENT' ? now : null);
        await closeDelivery(tx, campaign, outcome, now);
      });
    } catch (error) {
      await retryLater(row, campaign, now, error);
    }
  }

  /** Puts a failed row back with its backoff; its last retry fails it, and its delivery too. */
  async function retryLater(
    row: OutboxRow,
    campaign: CampaignMailEvent | null,
    now: Date,
    error: unknown
  ): Promise<void> {
    const attempts = Number(row.retry_count) + 1;
    const final = attempts >= Number(row.max_retries);
    const reason = error instanceof Error ? error.message : String(error);
    const mark = (tx: TxQuery) =>
      tx.query(
        'UPDATE outbox_events SET status = ?, retry_count = ?, next_retry_at = ?, error_message = ? WHERE id = ?',
        [
          final ? 'FAILED' : 'PENDING',
          attempts,
          new Date(now.getTime() + retryDelaySeconds(attempts) * 1000),
          reason.slice(0, 500),
          row.id,
        ]
      );
    if (final && campaign !== null) {
      await db.transaction(async (tx) => {
        await mark(tx);
        await closeDelivery(tx, campaign, 'FAILED', now);
      });
    } else {
      await mark(db);
    }
    deps.log.error({ outboxId: row.id, attempts }, 'outbox send failed');
  }

  /**
   * Sends the rows of a run from `index` on: transactional mail {@link GAP_MS} apart, campaign
   * mail at its own pace. A kick during a run of campaign mail ends the run, so the next one
   * starts with whatever transactional mail the kick was for.
   */
  async function sendFrom(rows: OutboxRow[], index: number): Promise<void> {
    const row = rows.at(index);
    if (row === undefined) return;
    if (row.event_type === CAMPAIGN_EMAIL) {
      if (again) return;
    } else if (index > 0) {
      await wait(GAP_MS);
    }
    await deliver(row);
    await sendFrom(rows, index + 1);
  }

  /** One run: frees expired claims, then sends the due messages in order. */
  async function runOnce(): Promise<number> {
    const now = deps.now();
    // Housekeeping of migration 005: spent anti-bot challenges are useless once expired.
    await db.query('DELETE FROM auth_challenge_nonces WHERE expires_at < ?', [
      now,
    ]);
    await db.query(
      "UPDATE outbox_events SET status = 'PENDING' WHERE status = 'PROCESSING' AND next_retry_at < ?",
      [now]
    );
    // Transactional mail first (FC 088): a sign-in code never waits behind a campaign.
    const due = await db.query<OutboxRow>(
      "SELECT id, event_type, payload, retry_count, max_retries FROM outbox_events WHERE status = 'PENDING' AND next_retry_at <= ? ORDER BY event_type = 'CAMPAIGN_EMAIL', id LIMIT ?",
      [now, BATCH]
    );
    await sendFrom(due, 0);
    return due.length;
  }

  function kick(): void {
    if (running) {
      again = true;
      return;
    }
    running = runOnce()
      .catch((error: unknown) => {
        deps.log.error({ err: error }, 'outbox run failed');
        return 0;
      })
      .then((sent) => {
        running = null;
        // A full batch may have left more behind; a kick during the run asked for another.
        if (again || sent === BATCH) {
          again = false;
          kick();
        }
      });
  }

  const drain = (): Promise<void> =>
    running ? running.then(drain) : Promise.resolve();

  return {
    kick,
    drain,
    start() {
      timer = setInterval(kick, SWEEP_MS);
      timer.unref();
      kick();
    },
    stop() {
      clearInterval(timer);
    },
  };
}
