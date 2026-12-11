/**
 * The outbox dispatcher (FC 028 F1, ADR 0013, 277_AN V3): the only module of the API that talks
 * SMTP (scripts/checkPlatformGuards.ts), and no route imports it. It sends what the routes
 * queued in `outbox_events`, never inside a request (T2.4a).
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
import { evaluateCancelBlockedNotice } from '../lib/retentionGates';
import { decryptTotpSecret } from './authCrypto';
import { decryptPii } from './checkoutCrypto';
import { issueStockAlertToken, issueUnsubscribeToken } from './campaignTokens';
import {
  type CampaignMail,
  type CampaignMailEvent,
  campaignMailOf,
  closeDelivery,
  type DeliveryOutcome,
} from './campaigns';
import type { Db, Transactional, TxQuery } from './db';
import {
  assertMultipart,
  type EmailContent,
  type MailLocale,
  type OrderBlock,
  renderEmail,
  pickMailLocale,
} from './emailTemplate';
import { emailOf } from './identity';
import { CAMPAIGN_EMAIL, CUSTOMER_DELETION, type MailEvent } from './outbox';

/** Where a mail tells the person to write when a change was not theirs (FC 042 Enmienda 3). */
const SUPPORT_EMAIL = 'contacto@yekora.mx';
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

/** One message as the SMTP transport receives it. */
interface MailMessage {
  to: string;
  subject: string;
  /** Plain-text body, with the same information as the HTML one (FC 065 T2.3). */
  text: string;
  /** HTML body of the brand template. */
  html?: string;
  /** Files that travel with the message (FC 077: the XML and the PDF of an invoice). */
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  /** Extra headers: the RFC 8058 unsubscribe pair of a campaign mail (FC 088 T0.2). */
  headers?: Record<string, string>;
}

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

/** The queued confirmation of a cancelled account. */
type CancellationEvent = Extract<MailEvent, { type: 'ACCOUNT_CANCELLED' }>;

/** The alert of a product that is back in stock (FC 093). */
type StockAlertEvent = Extract<MailEvent, { type: 'STOCK_BACK_IN_STOCK' }>;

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

/**
 * The reset link of a token (FC 042 T1.1): the account page reads the token from the query and
 * drops it from the address bar at once. One link, in the language of the message (FC 065 T2.2).
 */
function resetLink(siteUrl: string, token: string, locale: MailLocale): string {
  const area = locale === 'en' ? '/en/account/' : '/cuenta/';
  return `${siteUrl}${area}?action=reset-password&token=${token}`;
}

/** The queued invitation to the staff (FC 100 T0.1). */
type StaffInviteEvent = Extract<MailEvent, { type: 'STAFF_INVITED' }>;

/**
 * The English names of the roles the store ships with (FC 100 O10). A role the owner creates has
 * one name, written by the owner, and the mail shows it as written in both languages.
 */
const ROLE_NAMES_EN: Readonly<Record<string, string>> = {
  admin: 'Administrator',
  staff_orders: 'Seller',
  staff_catalog: 'Staff · Catalog',
};

/**
 * The words of an invitation to the staff (FC 100 T0.1, O4, O10): the store, the roles by their
 * visible names, the 24-hour single-use link that opens the welcome page, the second factor the
 * first sign-in asks for, and whom to tell when the invitation was not expected. A person who
 * already had a password is told to sign in as usual. Nothing of the owner is named.
 *
 * @param link - The invitation link, already carrying `invite=1`.
 * @param roles - Visible names of the roles given, in the language of the message.
 * @param existing - Whether the account already had a password.
 * @param locale - Language of the message.
 * @returns Subject and content.
 */
function staffInviteCopy(
  link: string,
  roles: readonly string[],
  existing: boolean,
  locale: MailLocale
): Copy {
  const named = roles.join(', ');
  if (locale === 'en') {
    return {
      subject: 'You were invited to the YĒKORA staff',
      content: {
        heading: 'Welcome to the YĒKORA staff',
        paragraphs: [
          `The YĒKORA store invited you to its staff with the role of ${named}.`,
          existing
            ? 'You already have an account: sign in with your e-mail and your usual password. If you would rather choose a new one, open the link; it expires in 24 hours and works once.'
            : 'To come in, open the link and choose your password. It expires in 24 hours and works once.',
          'When you sign in, the store will ask you to turn on two-step verification with an authenticator app on your phone.',
        ],
        button: {
          label: existing ? 'Choose a new password' : 'Choose my password',
          url: link,
        },
        notice: `If you did not expect this invitation, do not open the link and write to ${SUPPORT_EMAIL}.`,
      },
    };
  }
  return {
    subject: 'Te invitaron al personal de YĒKORA',
    content: {
      heading: 'Te damos la bienvenida al personal de YĒKORA',
      paragraphs: [
        `La tienda YĒKORA te invitó a su personal con el rol de ${named}.`,
        existing
          ? 'Ya tienes cuenta: entra con tu correo y tu contraseña de siempre. Si prefieres elegir una nueva, abre el enlace; vence en 24 horas y sirve una sola vez.'
          : 'Para entrar, abre el enlace y elige tu contraseña. Vence en 24 horas y sirve una sola vez.',
        'Al entrar, la tienda te pedirá activar la verificación en dos pasos con una app de autenticación en tu celular.',
      ],
      button: {
        label: existing
          ? 'Elegir una contraseña nueva'
          : 'Elegir mi contraseña',
        url: link,
      },
      notice: `Si no esperabas esta invitación, no abras el enlace y escríbenos a ${SUPPORT_EMAIL}.`,
    },
  };
}

/**
 * The invitation of one account (FC 100 T0.1): the token is decrypted here, in memory, and the
 * roles are named as the panel names them, in the language of the message.
 */
async function staffInviteOf(
  db: Db,
  keys: { totpKey: Buffer; siteUrl: string },
  event: StaffInviteEvent,
  locale: MailLocale
): Promise<Copy> {
  const token = decryptTotpSecret(
    keys.totpKey,
    event.userId,
    event.token
  ).toString('utf8');
  const rows = event.roles.length
    ? await db.query<{ id: string; name: string }>(
        'SELECT id, name FROM roles WHERE id IN (?) ORDER BY id',
        [event.roles]
      )
    : [];
  const names = rows.map((row) =>
    locale === 'en' ? (ROLE_NAMES_EN[row.id] ?? row.name) : row.name
  );
  return staffInviteCopy(
    `${resetLink(keys.siteUrl, token, locale)}&invite=1`,
    names,
    event.existing,
    locale
  );
}

/** The subject and the content of one identity message, in one language (FC 065 T1.1, T2.2). */
interface Copy {
  subject: string;
  content: Omit<EmailContent, 'locale'>;
}

/** The words of the four identity messages, in each language. */
const COPY = {
  SIGN_IN_CODE: {
    'es-MX': (code: string): Copy => ({
      subject: 'Tu código de acceso a YĒKORA',
      content: {
        heading: 'Tu código de acceso',
        paragraphs: [
          'Escribe este código para entrar a tu cuenta. Vence en 5 minutos.',
        ],
        code,
        notice:
          'Si no intentaste entrar, cambia tu contraseña: alguien la conoce.',
      },
    }),
    en: (code: string): Copy => ({
      subject: 'Your YĒKORA sign-in code',
      content: {
        heading: 'Your sign-in code',
        paragraphs: [
          'Enter this code to sign in to your account. It expires in 5 minutes.',
        ],
        code,
        notice:
          'If you did not try to sign in, change your password: someone knows it.',
      },
    }),
  },
  PASSWORD_RESET: {
    'es-MX': (link: string): Copy => ({
      subject: 'Restablece tu contraseña de YĒKORA',
      content: {
        heading: 'Elige una contraseña nueva',
        paragraphs: [
          'Para elegir una contraseña nueva, abre el enlace. Vence en 15 minutos y sirve una sola vez.',
        ],
        button: { label: 'Elegir contraseña nueva', url: link },
        notice:
          'Si no lo pediste, ignora este correo: tu contraseña no cambia.',
      },
    }),
    en: (link: string): Copy => ({
      subject: 'Reset your YĒKORA password',
      content: {
        heading: 'Choose a new password',
        paragraphs: [
          'To choose a new password, open the link. It expires in 15 minutes and works once.',
        ],
        button: { label: 'Choose a new password', url: link },
        notice:
          'If you did not ask for it, ignore this e-mail: your password does not change.',
      },
    }),
  },
  PASSWORD_CHANGED: {
    'es-MX': (): Copy => ({
      subject: 'Cambiaste tu contraseña de YĒKORA',
      content: {
        heading: 'Tu contraseña cambió',
        paragraphs: [
          'Tu contraseña cambió y cerramos las sesiones abiertas en otros lugares.',
        ],
        notice: `Si no fuiste tú, escríbenos de inmediato a ${SUPPORT_EMAIL}.`,
      },
    }),
    en: (): Copy => ({
      subject: 'You changed your YĒKORA password',
      content: {
        heading: 'Your password changed',
        paragraphs: [
          'Your password changed and we closed the sessions open elsewhere.',
        ],
        notice: `If this was not you, write to ${SUPPORT_EMAIL} right away.`,
      },
    }),
  },
  PAYMENTS_MODE_APPROVED: {
    'es-MX': (mode: string): Copy => ({
      subject: 'Aprobaste un cambio de modo de pagos en YĒKORA',
      content: {
        heading: 'Cambio de modo de pagos aprobado',
        paragraphs: [
          `Se aprobó cambiar los pagos a modo «${mode}». El cambio no ocurre solo: hay que actualizar el modo y las llaves en el servidor y volver a desplegar, dentro de las próximas 24 horas.`,
        ],
        notice: `Si nadie de tu equipo lo pidió, revisa la bitácora y cambia las llaves de pago.`,
      },
    }),
    en: (mode: string): Copy => ({
      subject: 'A payments mode change was approved on YĒKORA',
      content: {
        heading: 'Payments mode change approved',
        paragraphs: [
          `A change of the payments to «${mode}» mode was approved. It does not happen by itself: the mode and the keys must be updated on the server and the API redeployed, within the next 24 hours.`,
        ],
        notice: `If nobody on your team asked for it, check the audit log and rotate the payment keys.`,
      },
    }),
  },
  MAINTENANCE_ENABLED: {
    'es-MX': (until: string): Copy => ({
      subject: 'La tienda YĒKORA entró en mantenimiento',
      content: {
        heading: 'Modo mantenimiento activado',
        paragraphs: [
          `Se activó el modo mantenimiento desde el panel. Hasta ${until} (hora del centro de México) nadie puede comprar en la tienda ni cobrar en mostrador; los pagos ya iniciados y el panel siguen funcionando. Se apaga solo a esa hora.`,
        ],
        notice:
          'Si nadie de tu equipo lo activó, desactívalo en Operación de la tienda y revisa la bitácora.',
      },
    }),
    en: (until: string): Copy => ({
      subject: 'The YĒKORA store went into maintenance',
      content: {
        heading: 'Maintenance mode turned on',
        paragraphs: [
          `Maintenance mode was turned on from the panel. Until ${until} (Mexico City time) nobody can buy in the store nor sell at the counter; payments already started and the panel keep working. It turns itself off at that time.`,
        ],
        notice:
          'If nobody on your team turned it on, turn it off in Store operations and check the audit log.',
      },
    }),
  },
  MAINTENANCE_DISABLED: {
    'es-MX': (): Copy => ({
      subject: 'La tienda YĒKORA salió de mantenimiento',
      content: {
        heading: 'Modo mantenimiento desactivado',
        paragraphs: [
          'Se desactivó el modo mantenimiento desde el panel. La tienda y el mostrador vuelven a vender.',
        ],
        notice:
          'Si nadie de tu equipo lo desactivó, revisa la bitácora en Operación de la tienda.',
      },
    }),
    en: (): Copy => ({
      subject: 'The YĒKORA store left maintenance',
      content: {
        heading: 'Maintenance mode turned off',
        paragraphs: [
          'Maintenance mode was turned off from the panel. The store and the counter sell again.',
        ],
        notice:
          'If nobody on your team turned it off, check the audit log in Store operations.',
      },
    }),
  },
  PAYMENTS_PROBE_FAILED: {
    'es-MX': (processor: string): Copy => ({
      subject: 'Un procesador de pagos no respondió',
      content: {
        heading: 'Un procesador de pagos no respondió',
        paragraphs: [
          `La revisión de salud no pudo conectar con ${processor}. Revisa su panel y las llaves configuradas.`,
        ],
        notice:
          'Este aviso se envía como máximo una vez por hora y por procesador.',
      },
    }),
    en: (processor: string): Copy => ({
      subject: 'A payment processor did not answer',
      content: {
        heading: 'A payment processor did not answer',
        paragraphs: [
          `The health check could not reach ${processor}. Check its dashboard and the configured keys.`,
        ],
        notice: 'This notice is sent at most once an hour for each processor.',
      },
    }),
  },
  WEBHOOK_SIGNATURE_ANOMALY: {
    'es-MX': (processor: string): Copy => ({
      subject: 'Avisos de pago con firma inválida',
      content: {
        heading: 'Avisos de pago con firma inválida',
        paragraphs: [
          `En los últimos 10 minutos llegaron 10 o más avisos de ${processor} con una firma que no es válida. Puede ser un secreto de webhook desactualizado o un intento de suplantación.`,
        ],
        notice:
          'Revisa el secreto del webhook en el panel del procesador y en el servidor.',
      },
    }),
    en: (processor: string): Copy => ({
      subject: 'Payment notices with a bad signature',
      content: {
        heading: 'Payment notices with a bad signature',
        paragraphs: [
          `In the last 10 minutes, 10 or more notices from ${processor} arrived with a signature that is not valid. It may be an outdated webhook secret or an attempt to impersonate the processor.`,
        ],
        notice:
          'Check the webhook secret in the dashboard of the processor and on the server.',
      },
    }),
  },
  TOTP_DISABLED: {
    'es-MX': (): Copy => ({
      subject: 'La verificación en dos pasos se desactivó en YĒKORA',
      content: {
        heading: 'Verificación en dos pasos desactivada',
        paragraphs: [
          'Tu cuenta ya no pide el código de la app de autenticación al entrar.',
        ],
        notice: `Si no fuiste tú, escríbenos de inmediato a ${SUPPORT_EMAIL}.`,
      },
    }),
    en: (): Copy => ({
      subject: 'Two-step verification was turned off on YĒKORA',
      content: {
        heading: 'Two-step verification is off',
        paragraphs: [
          'Your account no longer asks for the authenticator code when you sign in.',
        ],
        notice: `If this was not you, write to ${SUPPORT_EMAIL} right away.`,
      },
    }),
  },
  TOTP_BACKUP_CODES_REGENERATED: {
    'es-MX': (): Copy => ({
      subject: 'Se generaron nuevos códigos de respaldo en YĒKORA',
      content: {
        heading: 'Nuevos códigos de respaldo',
        paragraphs: ['Los códigos de respaldo anteriores dejaron de servir.'],
        notice: `Si no fuiste tú, escríbenos de inmediato a ${SUPPORT_EMAIL}.`,
      },
    }),
    en: (): Copy => ({
      subject: 'New backup codes were created on YĒKORA',
      content: {
        heading: 'New backup codes',
        paragraphs: ['The previous backup codes no longer work.'],
        notice: `If this was not you, write to ${SUPPORT_EMAIL} right away.`,
      },
    }),
  },
  TOTP_RECOVERED: {
    'es-MX': (): Copy => ({
      subject: 'Restablecimos tu verificación en dos pasos en YĒKORA',
      content: {
        heading: 'Verificación en dos pasos restablecida',
        paragraphs: [
          'A solicitud de recuperación, desactivamos la verificación en dos pasos de tu cuenta y cerramos tus sesiones.',
          'Entra con tu contraseña y configúrala de nuevo en la sección de seguridad.',
        ],
        notice: `Si no lo pediste, escríbenos de inmediato a ${SUPPORT_EMAIL}.`,
      },
    }),
    en: (): Copy => ({
      subject: 'We reset your two-step verification on YĒKORA',
      content: {
        heading: 'Two-step verification reset',
        paragraphs: [
          'Following a recovery request, we turned off two-step verification on your account and closed your sessions.',
          'Sign in with your password and set it up again in the security section.',
        ],
        notice: `If you did not ask for this, write to ${SUPPORT_EMAIL} right away.`,
      },
    }),
  },
  TOTP_ENABLED: {
    'es-MX': (): Copy => ({
      subject: 'Activaste la verificación en dos pasos en YĒKORA',
      content: {
        heading: 'Verificación en dos pasos activada',
        paragraphs: [
          'Tu cuenta ahora pide el código de tu app de autenticación al entrar.',
        ],
        notice: `Si no fuiste tú, escríbenos de inmediato a ${SUPPORT_EMAIL}.`,
      },
    }),
    en: (): Copy => ({
      subject: 'You turned on two-step verification on YĒKORA',
      content: {
        heading: 'Two-step verification is on',
        paragraphs: [
          'Your account now asks for the code of your authenticator app when you sign in.',
        ],
        notice: `If this was not you, write to ${SUPPORT_EMAIL} right away.`,
      },
    }),
  },
} as const;

/**
 * The words of one message in its language. Secrets are decrypted here, in memory, and go only
 * into the body that is about to be sent (FC 065 T2.4).
 */
function copyOf(
  keys: { totpKey: Buffer; siteUrl: string },
  event: Exclude<
    MailEvent,
    | OrderEvent
    | InvoiceEvent
    | CancellationEvent
    | StockAlertEvent
    | StaffInviteEvent
  >,
  locale: MailLocale
): Copy {
  switch (event.type) {
    case 'SIGN_IN_CODE': {
      const code = decryptTotpSecret(
        keys.totpKey,
        event.challengeId,
        event.code
      ).toString('utf8');
      return COPY.SIGN_IN_CODE[locale](code);
    }
    case 'PASSWORD_RESET': {
      const token = decryptTotpSecret(
        keys.totpKey,
        event.userId,
        event.token
      ).toString('utf8');
      return COPY.PASSWORD_RESET[locale](
        resetLink(keys.siteUrl, token, locale)
      );
    }
    case 'PASSWORD_CHANGED':
      return COPY.PASSWORD_CHANGED[locale]();
    case 'TOTP_ENABLED':
      return COPY.TOTP_ENABLED[locale]();
    case 'TOTP_RECOVERED':
      return COPY.TOTP_RECOVERED[locale]();
    case 'TOTP_DISABLED':
      return COPY.TOTP_DISABLED[locale]();
    case 'TOTP_BACKUP_CODES_REGENERATED':
      return COPY.TOTP_BACKUP_CODES_REGENERATED[locale]();
    case 'PAYMENTS_MODE_APPROVED':
      return COPY.PAYMENTS_MODE_APPROVED[locale](event.targetMode);
    case 'MAINTENANCE_ENABLED':
      return COPY.MAINTENANCE_ENABLED[locale](
        momentLabel(event.endsAt, locale)
      );
    case 'MAINTENANCE_DISABLED':
      return COPY.MAINTENANCE_DISABLED[locale]();
    case 'PAYMENTS_PROBE_FAILED':
      return COPY.PAYMENTS_PROBE_FAILED[locale](event.processor);
    case 'WEBHOOK_SIGNATURE_ANOMALY':
      return COPY.WEBHOOK_SIGNATURE_ANOMALY[locale](event.processor);
  }
}

/** The three order events, which carry an order id instead of an account. */
type InvoiceEvent = Extract<MailEvent, { type: 'INVOICE_DELIVERED' }>;
type OrderEvent = Exclude<
  Extract<MailEvent, { orderId: number }>,
  InvoiceEvent
>;

/** What the words of an order message are made of. */
interface OrderContext {
  /** The buyer's name. */
  name: string;
  /** Public order number. */
  number: string;
  /** The site's address, for links. */
  site: string;
  /** The carrier, once the order shipped. */
  carrier: string | null;
  /** The tracking number, once the order shipped. */
  trackingNumber: string | null;
  /** The link to follow the parcel, when the carrier gave one and it is http or https. */
  trackingUrl: string | null;
  /** What a return refunded, as an amount with its currency, for the refund message (FC 071). */
  refund: string | null;
}

/** The columns of an order a message needs, as MariaDB returns them. */
interface OrderData {
  order_number: string;
  /** The language of the order, where the buyer bought (FC 067). */
  order_locale: string;
  /** The language its account chose, or null for a guest (FC 067). */
  account_locale: string | null;
  created_at: Date;
  method_es: string;
  method_en: string;
  items_total_mxn_cents: number;
  shipping_total_mxn_cents: number;
  items_tax_mxn_cents: number;
  shipping_tax_mxn_cents: number;
  total_mxn_cents: number;
  carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  customer_name_enc: Buffer;
  customer_email_enc: Buffer;
  shipping_address_enc: Buffer;
}

/** A line of an order as MariaDB returns it. */
interface OrderItemData {
  sku: string;
  quantity: number;
  unit_price_mxn_cents: number;
  line_total_mxn_cents: number;
  name_es: string;
  name_en: string;
}

/** The delivery address as the checkout sealed it. */
interface SealedAddress {
  street: string;
  exteriorNumber: string;
  interiorNumber?: string;
  neighborhood: string;
  municipality: string;
  stateCode: string;
  postalCode: string;
  references?: string;
  /** Set instead of an address when the sale was made at the counter (FC 076). */
  counter?: string;
}

/** The words of the three order messages, in each language. */
const ORDER_COPY = {
  POS_RECEIPT_EMAIL: {
    'es-MX': ({ number, site }: OrderContext): Copy => ({
      subject: `Tu comprobante de compra ${number}`,
      content: {
        heading: 'Gracias por tu compra en la tienda',
        paragraphs: [
          `Este es el comprobante de tu compra ${number}. Consérvalo para cualquier devolución dentro de los 60 días naturales.`,
        ],
        button: { label: 'Ir a YĒKORA', url: `${site}/` },
      },
    }),
    en: ({ number, site }: OrderContext): Copy => ({
      subject: `Your receipt ${number}`,
      content: {
        heading: 'Thank you for shopping at the store',
        paragraphs: [
          `This is the receipt of your purchase ${number}. Keep it for any return within 60 calendar days.`,
        ],
        button: { label: 'Go to YĒKORA', url: `${site}/en/` },
      },
    }),
  },
  ORDER_CONFIRMED: {
    'es-MX': ({ name, number, site }: OrderContext): Copy => ({
      subject: `Confirmamos tu pedido ${number} en YĒKORA`,
      content: {
        heading: 'Gracias por tu compra',
        paragraphs: [
          `Hola ${name}: recibimos tu pago y tu pedido ${number} está confirmado. Este es el resumen.`,
        ],
        button: {
          label: 'Ver mi pedido',
          url: `${site}/cuenta/${number}/`,
        },
        notice: `Si no reconoces esta compra, escríbenos de inmediato a ${SUPPORT_EMAIL}.`,
      },
    }),
    en: ({ name, number, site }: OrderContext): Copy => ({
      subject: `We confirmed your order ${number} at YĒKORA`,
      content: {
        heading: 'Thank you for your purchase',
        paragraphs: [
          `Hello ${name}: we received your payment and your order ${number} is confirmed. Here is the summary.`,
        ],
        button: {
          label: 'View my order',
          url: `${site}/en/account/${number}/`,
        },
        notice: `If you do not recognize this purchase, write to ${SUPPORT_EMAIL} right away.`,
      },
    }),
  },
  ORDER_EXPIRED: {
    'es-MX': ({ name, number, site }: OrderContext): Copy => ({
      subject: `Tu pedido ${number} venció sin pago`,
      content: {
        heading: 'Tu pedido venció',
        paragraphs: [
          `Hola ${name}: no recibimos el pago de tu pedido ${number} a tiempo, así que liberamos los productos que reservamos. No se hizo ningún cargo.`,
        ],
        button: { label: 'Volver a la tienda', url: `${site}/catalogo/` },
      },
    }),
    en: ({ name, number, site }: OrderContext): Copy => ({
      subject: `Your order ${number} expired unpaid`,
      content: {
        heading: 'Your order expired',
        paragraphs: [
          `Hello ${name}: we did not receive the payment for your order ${number} in time, so we released the products we held. You were not charged.`,
        ],
        button: { label: 'Back to the store', url: `${site}/en/catalog/` },
      },
    }),
  },
  ORDER_CANCELLED: {
    'es-MX': ({ name, number, site }: OrderContext): Copy => ({
      subject: `Cancelamos tu pedido ${number}`,
      content: {
        heading: 'Cancelamos tu pedido',
        paragraphs: [
          `Hola ${name}: no pudimos abrir la página de pago de tu pedido ${number}, así que lo cancelamos y liberamos los productos. No se hizo ningún cargo. Puedes intentar tu compra de nuevo.`,
        ],
        button: { label: 'Volver a la tienda', url: `${site}/catalogo/` },
      },
    }),
    en: ({ name, number, site }: OrderContext): Copy => ({
      subject: `We cancelled your order ${number}`,
      content: {
        heading: 'We cancelled your order',
        paragraphs: [
          `Hello ${name}: we could not open the payment page of your order ${number}, so we cancelled it and released the products. You were not charged. You can try your purchase again.`,
        ],
        button: { label: 'Back to the store', url: `${site}/en/catalog/` },
      },
    }),
  },
  ORDER_REFUNDED: {
    'es-MX': ({ name, number, site }: OrderContext): Copy => ({
      subject: `Reembolsamos tu pedido ${number}`,
      content: {
        heading: 'Reembolsamos tu pedido',
        paragraphs: [
          `Hola ${name}: reembolsamos el pago completo de tu pedido ${number}. El dinero regresa a tu método de pago; según tu banco puede tardar unos días en verse reflejado.`,
        ],
        button: {
          label: 'Ver mi pedido',
          url: `${site}/cuenta/${number}/`,
        },
      },
    }),
    en: ({ name, number, site }: OrderContext): Copy => ({
      subject: `We refunded your order ${number}`,
      content: {
        heading: 'We refunded your order',
        paragraphs: [
          `Hello ${name}: we refunded the full payment of your order ${number}. The money goes back to your payment method; depending on your bank it may take a few days to show.`,
        ],
        button: {
          label: 'View my order',
          url: `${site}/en/account/${number}/`,
        },
      },
    }),
  },
  RETURN_REFUNDED: {
    'es-MX': ({ name, number, site, refund }: OrderContext): Copy => ({
      subject: `Reembolsamos tu devolución del pedido ${number}`,
      content: {
        heading: 'Reembolsamos tu devolución',
        paragraphs: [
          `Hola ${name}: reembolsamos ${refund} por la devolución de tu pedido ${number}. El dinero regresa a tu método de pago; según tu banco puede tardar unos días en verse reflejado.`,
        ],
        button: {
          label: 'Ver mi pedido',
          url: `${site}/cuenta/${number}/`,
        },
      },
    }),
    en: ({ name, number, site, refund }: OrderContext): Copy => ({
      subject: `We refunded your return of order ${number}`,
      content: {
        heading: 'We refunded your return',
        paragraphs: [
          `Hello ${name}: we refunded ${refund} for the return of your order ${number}. The money goes back to your payment method; depending on your bank it may take a few days to show.`,
        ],
        button: {
          label: 'View my order',
          url: `${site}/en/account/${number}/`,
        },
      },
    }),
  },
  ORDER_PREPARED: {
    'es-MX': ({ name, number, site }: OrderContext): Copy => ({
      subject: `Estamos preparando tu pedido ${number}`,
      content: {
        heading: 'Estamos preparando tu pedido',
        paragraphs: [
          `Hola ${name}: tu pedido ${number} ya está en preparación. Te avisaremos en cuanto salga.`,
        ],
        button: {
          label: 'Ver mi pedido',
          url: `${site}/cuenta/${number}/`,
        },
      },
    }),
    en: ({ name, number, site }: OrderContext): Copy => ({
      subject: `We are preparing your order ${number}`,
      content: {
        heading: 'We are preparing your order',
        paragraphs: [
          `Hello ${name}: your order ${number} is being prepared. We will let you know as soon as it ships.`,
        ],
        button: {
          label: 'View my order',
          url: `${site}/en/account/${number}/`,
        },
      },
    }),
  },
  ORDER_SHIPPED: {
    'es-MX': ({
      name,
      number,
      site,
      carrier,
      trackingNumber,
      trackingUrl,
    }: OrderContext): Copy => ({
      subject: `Tu pedido ${number} va en camino`,
      content: {
        heading: 'Tu pedido va en camino',
        paragraphs: [
          `Hola ${name}: tu pedido ${number} salió con ${carrier}. Tu guía de rastreo es ${trackingNumber}.`,
        ],
        button: {
          label: 'Rastrear mi envío',
          url: trackingUrl ?? `${site}/cuenta/${number}/`,
        },
      },
    }),
    en: ({
      name,
      number,
      site,
      carrier,
      trackingNumber,
      trackingUrl,
    }: OrderContext): Copy => ({
      subject: `Your order ${number} is on its way`,
      content: {
        heading: 'Your order is on its way',
        paragraphs: [
          `Hello ${name}: your order ${number} shipped with ${carrier}. Your tracking number is ${trackingNumber}.`,
        ],
        button: {
          label: 'Track my shipment',
          url: trackingUrl ?? `${site}/en/account/${number}/`,
        },
      },
    }),
  },
} as const;

/** An amount in MXN with its currency code, like the site shows it. */
function money(cents: number, locale: MailLocale): string {
  const amount = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'MXN',
    currencyDisplay: 'narrowSymbol',
  }).format(cents / 100);
  return `${amount} MXN`;
}

/** The delivery address as the lines a person reads. */
function addressLines(address: SealedAddress, state: string): string[] {
  // A counter sale ships nothing: its sealed copy only names the counter.
  if (address.counter !== undefined) return [address.counter];
  const number = [address.exteriorNumber, address.interiorNumber]
    .filter((part) => part !== undefined && part !== '')
    .join(' int. ');
  return [
    `${address.street} ${number}`,
    address.neighborhood,
    `${address.municipality}, ${state} ${address.postalCode}`,
    ...(address.references ? [address.references] : []),
  ];
}

/**
 * The message of one order event (FC 066): the order is read when the mail is sent, and the
 * buyer's name, e-mail and address are decrypted here, in memory, and only into the message
 * (T2.2). Nothing personal is written back, logged or queued.
 */
async function renderOrder(
  db: Db,
  keys: { piiKey: Buffer | null; siteUrl: string },
  event: OrderEvent
): Promise<MailMessage> {
  if (keys.piiKey === null) throw new Error('CHECKOUT_PII_KEY is not set');
  const [order] = await db.query<OrderData>(
    'SELECT o.order_number, o.locale AS order_locale, u.preferred_locale AS account_locale, o.carrier, o.tracking_number, o.tracking_url, o.created_at, m.name_es AS method_es, m.name_en AS method_en, o.items_total_mxn_cents, o.shipping_total_mxn_cents, o.items_tax_mxn_cents, o.shipping_tax_mxn_cents, o.total_mxn_cents, o.customer_name_enc, o.customer_email_enc, o.shipping_address_enc FROM orders o JOIN payment_methods m ON m.id = o.payment_method_id LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?',
    [event.orderId]
  );
  if (order === undefined) throw new Error('Order not found');
  const [items, [zone]] = await Promise.all([
    db.query<OrderItemData>(
      'SELECT i.sku, i.quantity, i.unit_price_mxn_cents, i.line_total_mxn_cents, p.name_es, p.name_en FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = ? ORDER BY i.id',
      [event.orderId]
    ),
    db.query<{ name_es: string; name_en: string }>(
      'SELECT z.name_es, z.name_en FROM orders o JOIN shipping_zones z ON z.id = o.shipping_zone_id WHERE o.id = ?',
      [event.orderId]
    ),
  ]);
  // FC 067 T1.1: what the event asked for, then the account's preference, then the guest's order.
  const locale = pickMailLocale(
    event.locale,
    order.account_locale,
    order.order_locale
  );
  const number = order.order_number;
  const name = decryptPii(
    keys.piiKey,
    number,
    'customer_name',
    order.customer_name_enc
  );
  const to = decryptPii(
    keys.piiKey,
    number,
    'customer_email',
    order.customer_email_enc
  );
  const address = JSON.parse(
    decryptPii(
      keys.piiKey,
      number,
      'shipping_address',
      order.shipping_address_enc
    )
  ) as SealedAddress;
  const english = locale === 'en';
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  }).format(order.created_at);
  // The link of a carrier goes into a button only if it is http or https (FC 068 T2.3).
  const trackingUrl =
    order.tracking_url && /^https?:\/\//i.test(order.tracking_url)
      ? order.tracking_url
      : null;
  const { subject, content } = ORDER_COPY[event.type][locale]({
    name,
    number,
    site: keys.siteUrl,
    carrier: order.carrier,
    trackingNumber: order.tracking_number,
    trackingUrl,
    refund:
      event.type === 'RETURN_REFUNDED'
        ? money(event.refundMxnCents, locale)
        : null,
  });
  const block: OrderBlock = {
    number,
    date,
    method: english ? order.method_en : order.method_es,
    lines: items.map((item) => ({
      name: english ? item.name_en : item.name_es,
      sku: item.sku,
      quantity: item.quantity,
      unitPrice: money(item.unit_price_mxn_cents, locale),
      lineTotal: money(item.line_total_mxn_cents, locale),
    })),
    itemsTotal: money(order.items_total_mxn_cents, locale),
    shipping: money(order.shipping_total_mxn_cents, locale),
    tax: money(
      Number(order.items_tax_mxn_cents) + Number(order.shipping_tax_mxn_cents),
      locale
    ),
    total: money(order.total_mxn_cents, locale),
    address: addressLines(address, english ? zone.name_en : zone.name_es),
    ...(order.carrier && order.tracking_number
      ? {
          parcel: {
            carrier: order.carrier,
            trackingNumber: order.tracking_number,
          },
        }
      : {}),
  };
  const { html, text } = renderEmail(
    { ...content, locale, order: block },
    keys.siteUrl
  );
  assertMultipart(html, text);
  return { to, subject, text, html };
}

/** The words of the mail that delivers an invoice, in each language. */
const INVOICE_COPY = {
  'es-MX': (number: string): Copy => ({
    subject: `Tu factura del pedido ${number}`,
    content: {
      heading: 'Tu factura',
      paragraphs: [
        `Van adjuntos el XML y el PDF de la factura del pedido ${number}.`,
        'Si algún dato no es correcto, escríbenos y la revisamos.',
      ],
    },
  }),
  en: (number: string): Copy => ({
    subject: `Your invoice for order ${number}`,
    content: {
      heading: 'Your invoice',
      paragraphs: [
        `The XML and the PDF of the invoice of order ${number} are attached.`,
        'If something in it is wrong, write to us and we will review it.',
      ],
    },
  }),
};

/** One active invoice as the mail reads it. */
interface DeliveredInvoice {
  order_number: string;
  order_locale: string | null;
  email_for_invoice_enc: Buffer;
  xml_filename: string;
  xml_data: Buffer;
  pdf_filename: string;
  pdf_data: Buffer;
}

/**
 * The mail of one invoice (FC 077 T2.6): the queue carries ids only; the address is decrypted and
 * the files are read here, in memory, when the message is about to leave. An invoice cancelled
 * before that is never sent.
 */
async function renderInvoice(
  db: Db,
  keys: { piiKey: Buffer | null; siteUrl: string },
  event: InvoiceEvent
): Promise<MailMessage> {
  if (keys.piiKey === null) throw new Error('CHECKOUT_PII_KEY is not set');
  const [invoice] = await db.query<DeliveredInvoice>(
    "SELECT o.order_number, o.locale AS order_locale, r.email_for_invoice_enc, i.xml_filename, i.xml_data, i.pdf_filename, i.pdf_data FROM invoice_requests r JOIN orders o ON o.id = r.order_id JOIN order_invoices i ON i.invoice_request_id = r.id AND i.status = 'ACTIVE' WHERE r.id = ?",
    [event.requestId]
  );
  if (invoice === undefined) throw new Error('No active invoice to deliver');
  const locale = pickMailLocale(event.locale, invoice.order_locale);
  const { subject, content } = INVOICE_COPY[locale](invoice.order_number);
  const { html, text } = renderEmail({ ...content, locale }, keys.siteUrl);
  assertMultipart(html, text);
  return {
    to: decryptPii(
      keys.piiKey,
      invoice.order_number,
      'invoice_email',
      invoice.email_for_invoice_enc
    ),
    subject,
    text,
    html,
    attachments: [
      {
        filename: invoice.xml_filename,
        content: invoice.xml_data,
        contentType: 'application/xml',
      },
      {
        filename: invoice.pdf_filename,
        content: invoice.pdf_data,
        contentType: 'application/pdf',
      },
    ],
  };
}

/** A moment as the staff reads it: day and hour in Mexico City, in their language. */
function momentLabel(iso: string, locale: MailLocale): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-MX', {
    timeZone: 'America/Mexico_City',
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date(iso));
}

/** The day a blocked term ends, written as the holder reads it: in Mexico City, in their language. */
function blockedUntilLabel(iso: string, locale: 'es-MX' | 'en'): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-MX', {
    timeZone: 'America/Mexico_City',
    dateStyle: 'long',
  }).format(new Date(iso));
}

/**
 * What the cancellation mail says about the orders (FC 096, LFPDPPP art. 24): that they are
 * blocked, why, and until when, or that there was nothing to block. A mail queued before the
 * count existed names the legal term instead of a date.
 */
const CANCELLATION_BLOCKED = {
  'es-MX': (event: CancellationEvent): string => {
    if (event.blockedOrdersCount === undefined)
      return 'Tus pedidos y facturas anteriores quedan bloqueados, sin cuenta: nadie los ve en el día a día y solo se conservan por obligación legal durante diez años, conforme al Código de Comercio.';
    return evaluateCancelBlockedNotice({
      blockedOrdersCount: event.blockedOrdersCount,
    }).withBlockedPeriod
      ? `Tus pedidos y facturas anteriores quedan bloqueados, sin cuenta: nadie los ve en el día a día y solo se conservan por obligación legal (Código de Comercio) hasta el ${blockedUntilLabel(event.blockedUntilIso as string, 'es-MX')}, cuando se suprimen definitivamente, salvo que haya una devolución, reseña o controversia abierta.`
      : 'No tenías pedidos, así que no hay nada bloqueado.';
  },
  en: (event: CancellationEvent): string => {
    if (event.blockedOrdersCount === undefined)
      return 'Your past orders and invoices are now blocked, without an account: nobody sees them day to day and they are kept only as the law requires, for ten years under the Commercial Code.';
    return evaluateCancelBlockedNotice({
      blockedOrdersCount: event.blockedOrdersCount,
    }).withBlockedPeriod
      ? `Your past orders and invoices are now blocked, without an account: nobody sees them day to day and they are kept only as the law requires (Commercial Code) until ${blockedUntilLabel(event.blockedUntilIso as string, 'en')}, when they are permanently deleted, unless a return, review or dispute is still open.`
      : 'You had no orders, so there is nothing blocked.';
  },
} as const;

/** The words of the mail that confirms a cancelled account (FC 080, FC 096). */
const CANCELLATION_COPY = {
  'es-MX': (name: string, event: CancellationEvent): Copy => ({
    subject: 'Tu cuenta de YĒKORA se canceló',
    content: {
      heading: 'Cuenta cancelada',
      paragraphs: [
        `Hola, ${name}. Cancelamos tu cuenta como lo pediste.`,
        'Borramos tus datos de acceso, tus domicilios, tus preferencias y tus datos fiscales guardados.',
        CANCELLATION_BLOCKED['es-MX'](event),
      ],
      notice: `Si no fuiste tú, escríbenos de inmediato a ${SUPPORT_EMAIL}.`,
    },
  }),
  en: (name: string, event: CancellationEvent): Copy => ({
    subject: 'Your YĒKORA account was cancelled',
    content: {
      heading: 'Account cancelled',
      paragraphs: [
        `Hello, ${name}. We cancelled your account as you asked.`,
        'We deleted your sign-in data, your addresses, your preferences and your saved tax data.',
        CANCELLATION_BLOCKED.en(event),
      ],
      notice: `If this was not you, write to ${SUPPORT_EMAIL} right away.`,
    },
  }),
} as const;

/** The mail of a cancelled account: its address is opened from the queue, there is no row left. */
function renderCancellation(
  keys: { totpKey: Buffer; siteUrl: string },
  event: CancellationEvent
): MailMessage {
  const { email, name } = JSON.parse(
    decryptTotpSecret(keys.totpKey, event.userId, event.contact).toString()
  ) as { email: string; name: string };
  const locale = pickMailLocale(event.locale);
  const { subject, content } = CANCELLATION_COPY[locale](name, event);
  const { html, text } = renderEmail({ ...content, locale }, keys.siteUrl);
  assertMultipart(html, text);
  return { to: email, subject, text, html };
}

/**
 * The words of the back-in-stock alert (FC 093, 859_AN §3.2): the product, a link to it and the
 * note that availability and price are those of the inventory at the moment of buying (LFPC), as
 * nothing is reserved and no price is frozen.
 */
const STOCK_ALERT_COPY = {
  'es-MX': (name: string, site: string, slug: string): Copy => ({
    subject: `${name} volvió a estar disponible en YĒKORA`,
    content: {
      heading: 'Volvió a estar disponible',
      paragraphs: [
        `${name}, que pediste que te avisáramos, ya tiene existencias.`,
        'La disponibilidad y el precio corresponden al inventario vigente al momento de tu compra.',
      ],
      button: { label: 'Ver el producto', url: `${site}/catalogo/${slug}/` },
    },
  }),
  en: (name: string, site: string, slug: string): Copy => ({
    subject: `${name} is back in stock at YĒKORA`,
    content: {
      heading: 'It is back in stock',
      paragraphs: [
        `${name}, which you asked us to tell you about, is available again.`,
        'Availability and price are subject to current inventory at the time of purchase.',
      ],
      button: {
        label: 'View the product',
        url: `${site}/en/catalog/${slug}/`,
      },
    },
  }),
} as const;

/**
 * The message of one back-in-stock alert (FC 093): in the language of the account, with the link
 * that removes all its alerts at once in the footer and the RFC 8058 headers.
 */
async function renderStockAlert(
  db: Db,
  keys: { authSecret: Buffer; siteUrl: string; apiUrl: string },
  event: StockAlertEvent,
  now: Date
): Promise<MailMessage> {
  const to = await emailOf(db, event.userId);
  const [account] = await db.query<{ preferred_locale: string }>(
    'SELECT preferred_locale FROM users WHERE id = ?',
    [event.userId]
  );
  const [product] = await db.query<{
    slug: string;
    name_es: string;
    name_en: string | null;
  }>('SELECT slug, name_es, name_en FROM products WHERE id = ?', [
    event.productId,
  ]);
  if (!product) throw new Error('STOCK_ALERT_PRODUCT_GONE');
  const locale = pickMailLocale(event.locale, account?.preferred_locale);
  const name =
    locale === 'en' ? (product.name_en ?? product.name_es) : product.name_es;
  const { subject, content } = STOCK_ALERT_COPY[locale](
    name,
    keys.siteUrl,
    product.slug
  );
  const token = issueStockAlertToken(keys.authSecret, event.userId, now);
  const page = locale === 'en' ? '/en/unsubscribe/' : '/desuscribir/';
  const { html, text } = renderEmail(
    {
      ...content,
      locale,
      unsubscribeKind: 'stock-alerts',
      unsubscribeUrl: `${keys.siteUrl}${page}?kind=stock-alerts&token=${token}`,
    },
    keys.siteUrl
  );
  assertMultipart(html, text);
  return {
    to,
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${keys.apiUrl}/v1/stock-alerts/unsubscribe?token=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

/**
 * The message of one queued event: both bodies, in one language, addressed to the account's
 * current e-mail.
 */
async function render(
  db: Db,
  keys: {
    totpKey: Buffer;
    piiKey: Buffer | null;
    siteUrl: string;
    authSecret: Buffer;
    apiUrl: string;
  },
  row: OutboxRow,
  now: Date
): Promise<MailMessage> {
  const event = {
    type: row.event_type,
    ...JSON.parse(row.payload),
  } as MailEvent;
  if (event.type === 'INVOICE_DELIVERED') return renderInvoice(db, keys, event);
  if (event.type === 'ACCOUNT_CANCELLED')
    return renderCancellation(keys, event);
  if (event.type === 'STOCK_BACK_IN_STOCK') {
    return renderStockAlert(db, keys, event, now);
  }
  if ('orderId' in event) return renderOrder(db, keys, event);
  const to = await emailOf(db, event.userId);
  // FC 067 T1.1: what the event asked for, then the account's preference.
  const [account] = await db.query<{ preferred_locale: string }>(
    'SELECT preferred_locale FROM users WHERE id = ?',
    [event.userId]
  );
  const locale = pickMailLocale(event.locale, account?.preferred_locale);
  const { subject, content } =
    event.type === 'STAFF_INVITED'
      ? await staffInviteOf(db, keys, event, locale)
      : copyOf(keys, event, locale);
  const { html, text } = renderEmail({ ...content, locale }, keys.siteUrl);
  assertMultipart(html, text);
  return { to, subject, text, html };
}

/** Where a campaign mail sends its links and its unsubscribe header. */
interface CampaignKeys {
  /** AUTH_SECRET, which keys the unsubscribe tokens. */
  authSecret: Buffer;
  /** The site's address, for the unsubscribe page and the logo. */
  siteUrl: string;
  /** The API's public address, for the one-click header. */
  apiUrl: string;
}

/**
 * The message of one campaign recipient (FC 088 T2.2): one language, the body's paragraphs, the
 * button when the campaign has one, the unsubscribe link in the footer and the RFC 8058 headers.
 */
function campaignMessage(
  keys: CampaignKeys,
  mail: CampaignMail,
  now: Date
): MailMessage {
  const locale = pickMailLocale(mail.preferredLocale);
  const english = locale === 'en';
  const subject = english ? mail.subjectEn : mail.subjectEs;
  const label = english ? mail.ctaLabelEn : mail.ctaLabelEs;
  const token = issueUnsubscribeToken(keys.authSecret, mail.userId, now);
  const page = english ? '/en/unsubscribe/' : '/desuscribir/';
  const { html, text } = renderEmail(
    {
      locale,
      heading: subject,
      paragraphs: (english ? mail.bodyEn : mail.bodyEs)
        .split(/\n\s*\n/)
        .map((part) => part.trim())
        .filter((part) => part !== ''),
      ...(mail.ctaUrl !== null && label !== null
        ? { button: { label, url: mail.ctaUrl } }
        : {}),
      unsubscribeUrl: `${keys.siteUrl}${page}?token=${token}`,
    },
    keys.siteUrl
  );
  assertMultipart(html, text);
  return {
    to: mail.to,
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${keys.apiUrl}/v1/campaigns/unsubscribe?token=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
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
  log: { error(details: object, message: string): void };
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
      await deps.send(await render(db, deps, row, deps.now()));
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
