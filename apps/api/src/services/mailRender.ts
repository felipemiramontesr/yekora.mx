/**
 * The words and the bodies of every mail the API sends (FC 100 F3, T1.3): the copy of each of the
 * 25 kinds in `es-MX` and `en`, read from the database and decrypted in memory only when a message
 * is about to leave, and always rendered by the brand template (`renderEmail`) and checked by
 * `assertMultipart`. It opens no connection and sends nothing: the outbox dispatcher hands what it
 * returns to the SMTP transport, and `scripts/renderEmailGallery.ts` writes it to a local page for
 * review, so neither can drift from the other.
 *
 * @module
 */
import { evaluateCancelBlockedNotice } from '../lib/retentionGates';
import { decryptTotpSecret } from './authCrypto';
import { decryptPii } from './checkoutCrypto';
import { issueStockAlertToken, issueUnsubscribeToken } from './campaignTokens';
import type { CampaignMail } from './campaigns';
import type { Db } from './db';
import {
  assertMultipart,
  type EmailContent,
  type MailLocale,
  type OrderBlock,
  renderEmail,
  pickMailLocale,
} from './emailTemplate';
import { emailOf } from './identity';
import type { MailEvent } from './outbox';

/** Where a mail tells the person to write when a change was not theirs (FC 042 Enmienda 3). */
const SUPPORT_EMAIL = 'contacto@yekora.mx';

/** One message as the SMTP transport receives it. */
export interface MailMessage {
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

/**
 * The words a person reads in one message, apart from the fixed parts of the template (FC 102
 * F0): its subject, the heading and the paragraphs of its body. Buttons, links, the order summary
 * and the footer are never part of them.
 */
interface MailWords {
  subject: string;
  heading: string;
  paragraphs: string[];
}

/**
 * Words that replace those of the code in one message (FC 102 F0): each field given wins, each
 * field left out keeps the code's. They are already checked and resolved by whoever passes them.
 */
export type MailWordsOverride = Partial<MailWords>;

/** One message with the words it was written with (FC 102 F0), for the mail panel. */
export interface RenderedMail {
  message: MailMessage;
  words: MailWords;
}

/** The queued confirmation of a cancelled account. */
type CancellationEvent = Extract<MailEvent, { type: 'ACCOUNT_CANCELLED' }>;

/** The alert of a product that is back in stock (FC 093). */
type StockAlertEvent = Extract<MailEvent, { type: 'STOCK_BACK_IN_STOCK' }>;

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

/**
 * The copy of one message with the words of an override in place of the code's (FC 102 F0). The
 * button, the notice and every other fixed part stay as the code wrote them.
 */
function withOverride(copy: Copy, override: MailWordsOverride = {}): Copy {
  return {
    subject: override.subject ?? copy.subject,
    content: {
      ...copy.content,
      heading: override.heading ?? copy.content.heading,
      paragraphs: override.paragraphs ?? copy.content.paragraphs,
    },
  };
}

/** The words a person reads in one copy. */
function wordsOf({ subject, content }: Copy): MailWords {
  return {
    subject,
    heading: content.heading,
    paragraphs: [...content.paragraphs],
  };
}

/** A payments mode as the approval mail names it. */
type PaymentsMode = Extract<
  MailEvent,
  { type: 'PAYMENTS_MODE_APPROVED' }
>['targetMode'];

/** The two payments modes in the words of each language, never the raw value (FC 100 F3). */
const MODE_NAMES: Readonly<Record<MailLocale, Record<PaymentsMode, string>>> = {
  'es-MX': { sandbox: 'modo de prueba', live: 'modo real (cobros reales)' },
  en: { sandbox: 'test mode', live: 'live mode (real charges)' },
};

/** The words of the identity, security and operation messages, in each language. */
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
    'es-MX': (mode: PaymentsMode): Copy => ({
      subject: 'Se aprobó un cambio de modo de pagos en YĒKORA',
      content: {
        heading: 'Cambio de modo de pagos aprobado',
        paragraphs: [
          `Se aprobó cambiar los pagos al ${MODE_NAMES['es-MX'][mode]}. El cambio no ocurre solo: hay que actualizar el modo y las llaves en el servidor y volver a desplegar, dentro de las próximas 24 horas.`,
        ],
        notice: `Si nadie de tu equipo lo pidió, revisa la bitácora y cambia las llaves de pago.`,
      },
    }),
    en: (mode: PaymentsMode): Copy => ({
      subject: 'A payments mode change was approved on YĒKORA',
      content: {
        heading: 'Payments mode change approved',
        paragraphs: [
          `A change of the payments to ${MODE_NAMES.en[mode]} was approved. It does not happen by itself: the mode and the keys must be updated on the server and the API redeployed, within the next 24 hours.`,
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
          `Se activó el modo mantenimiento desde el panel. Hasta el ${until} (hora del centro de México) nadie puede comprar en la tienda ni cobrar en mostrador; los pagos ya iniciados y el panel siguen funcionando. Se apaga solo a esa hora.`,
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
      subject: 'Un procesador de pagos de YĒKORA no respondió',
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
      subject: 'A YĒKORA payment processor did not answer',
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
      subject: 'Avisos de pago con firma inválida en YĒKORA',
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
      subject: 'Payment notices with a bad signature at YĒKORA',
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
        paragraphs: [
          'Generamos códigos de respaldo nuevos para tu cuenta; los anteriores dejaron de servir.',
        ],
        notice: `Si no fuiste tú, escríbenos de inmediato a ${SUPPORT_EMAIL}.`,
      },
    }),
    en: (): Copy => ({
      subject: 'New backup codes were created on YĒKORA',
      content: {
        heading: 'New backup codes',
        paragraphs: [
          'New backup codes were created for your account; the previous ones no longer work.',
        ],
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
          `Hola, ${name}: recibimos tu pago y tu pedido ${number} está confirmado. Este es el resumen.`,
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
          `Hello, ${name}: we received your payment and your order ${number} is confirmed. Here is the summary.`,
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
          `Hola, ${name}: no recibimos el pago de tu pedido ${number} a tiempo, así que liberamos los productos que reservamos. No se hizo ningún cargo.`,
        ],
        button: { label: 'Volver a la tienda', url: `${site}/catalogo/` },
      },
    }),
    en: ({ name, number, site }: OrderContext): Copy => ({
      subject: `Your order ${number} expired unpaid`,
      content: {
        heading: 'Your order expired',
        paragraphs: [
          `Hello, ${name}: we did not receive the payment for your order ${number} in time, so we released the products we held. You were not charged.`,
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
          `Hola, ${name}: no pudimos abrir la página de pago de tu pedido ${number}, así que lo cancelamos y liberamos los productos. No se hizo ningún cargo. Puedes intentar tu compra de nuevo.`,
        ],
        button: { label: 'Volver a la tienda', url: `${site}/catalogo/` },
      },
    }),
    en: ({ name, number, site }: OrderContext): Copy => ({
      subject: `We cancelled your order ${number}`,
      content: {
        heading: 'We cancelled your order',
        paragraphs: [
          `Hello, ${name}: we could not open the payment page of your order ${number}, so we cancelled it and released the products. You were not charged. You can try your purchase again.`,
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
          `Hola, ${name}: reembolsamos el pago completo de tu pedido ${number}. El dinero regresa a tu método de pago; según tu banco puede tardar unos días en verse reflejado.`,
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
          `Hello, ${name}: we refunded the full payment of your order ${number}. The money goes back to your payment method; depending on your bank it may take a few days to show.`,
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
          `Hola, ${name}: reembolsamos ${refund} por la devolución de tu pedido ${number}. El dinero regresa a tu método de pago; según tu banco puede tardar unos días en verse reflejado.`,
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
          `Hello, ${name}: we refunded ${refund} for the return of your order ${number}. The money goes back to your payment method; depending on your bank it may take a few days to show.`,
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
          `Hola, ${name}: tu pedido ${number} ya está en preparación. Te avisaremos en cuanto salga.`,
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
          `Hello, ${name}: your order ${number} is being prepared. We will let you know as soon as it ships.`,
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
          `Hola, ${name}: tu pedido ${number} salió con ${carrier}. Tu guía de rastreo es ${trackingNumber}.`,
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
          `Hello, ${name}: your order ${number} shipped with ${carrier}. Your tracking number is ${trackingNumber}.`,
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
  event: OrderEvent,
  override?: MailWordsOverride
): Promise<RenderedMail> {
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
  const copy = withOverride(
    ORDER_COPY[event.type][locale]({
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
    }),
    override
  );
  const { subject, content } = copy;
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
  return { message: { to, subject, text, html }, words: wordsOf(copy) };
}

/** The words of the mail that delivers an invoice, in each language. */
const INVOICE_COPY = {
  'es-MX': (number: string): Copy => ({
    subject: `Tu factura del pedido ${number}`,
    content: {
      heading: 'Tu factura',
      paragraphs: [
        `Van adjuntos el XML y el PDF de la factura del pedido ${number}.`,
        `Si algún dato no es correcto, escríbenos a ${SUPPORT_EMAIL} y la revisamos.`,
      ],
    },
  }),
  en: (number: string): Copy => ({
    subject: `Your invoice for order ${number}`,
    content: {
      heading: 'Your invoice',
      paragraphs: [
        `The XML and the PDF of the invoice of order ${number} are attached.`,
        `If something in it is wrong, write to ${SUPPORT_EMAIL} and we will review it.`,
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
  event: InvoiceEvent,
  override?: MailWordsOverride
): Promise<RenderedMail> {
  if (keys.piiKey === null) throw new Error('CHECKOUT_PII_KEY is not set');
  const [invoice] = await db.query<DeliveredInvoice>(
    "SELECT o.order_number, o.locale AS order_locale, r.email_for_invoice_enc, i.xml_filename, i.xml_data, i.pdf_filename, i.pdf_data FROM invoice_requests r JOIN orders o ON o.id = r.order_id JOIN order_invoices i ON i.invoice_request_id = r.id AND i.status = 'ACTIVE' WHERE r.id = ?",
    [event.requestId]
  );
  if (invoice === undefined) throw new Error('No active invoice to deliver');
  const locale = pickMailLocale(event.locale, invoice.order_locale);
  const copy = withOverride(
    INVOICE_COPY[locale](invoice.order_number),
    override
  );
  const { subject, content } = copy;
  const { html, text } = renderEmail({ ...content, locale }, keys.siteUrl);
  assertMultipart(html, text);
  const message: MailMessage = {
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
  return { message, words: wordsOf(copy) };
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
        `Hola, ${name}: cancelamos tu cuenta como lo pediste.`,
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
        `Hello, ${name}: we cancelled your account as you asked.`,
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
): RenderedMail {
  const { email, name } = JSON.parse(
    decryptTotpSecret(keys.totpKey, event.userId, event.contact).toString()
  ) as { email: string; name: string };
  const locale = pickMailLocale(event.locale);
  const copy = CANCELLATION_COPY[locale](name, event);
  const { subject, content } = copy;
  const { html, text } = renderEmail({ ...content, locale }, keys.siteUrl);
  assertMultipart(html, text);
  return { message: { to: email, subject, text, html }, words: wordsOf(copy) };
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
  now: Date,
  override?: MailWordsOverride
): Promise<RenderedMail> {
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
  const copy = withOverride(
    STOCK_ALERT_COPY[locale](name, keys.siteUrl, product.slug),
    override
  );
  const { subject, content } = copy;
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
  const message: MailMessage = {
    to,
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${keys.apiUrl}/v1/stock-alerts/unsubscribe?token=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
  return { message, words: wordsOf(copy) };
}

/** The keys and addresses a message needs: to open its secrets and to write its links. */
interface MailKeys {
  /** TOTP_ENCRYPTION_KEY, which seals the codes and links of the queue. */
  totpKey: Buffer;
  /** CHECKOUT_PII_KEY, which seals the buyer's data; null while checkout is not configured. */
  piiKey: Buffer | null;
  /** The site's address, for links and the logo. */
  siteUrl: string;
  /** AUTH_SECRET, which keys the unsubscribe tokens. */
  authSecret: Buffer;
  /** The API's public address, for the one-click unsubscribe header. */
  apiUrl: string;
}

/**
 * The message of one queued event and the words it was written with (FC 102 F0): both bodies, in
 * one language, addressed to the account's current e-mail. It reads and decrypts what it needs
 * and sends nothing. The words of an override replace the code's; the fixed parts never change.
 *
 * @param db - Database port, read only.
 * @param keys - The keys and addresses of the message.
 * @param event - The event as the queue holds it.
 * @param now - When it is sent, for the unsubscribe token of an alert.
 * @param override - Words that replace the code's, already checked; none keeps the code's.
 * @returns The message, its HTML from the brand template and its plain text, and its words.
 */
export async function renderMailParts(
  db: Db,
  keys: MailKeys,
  event: MailEvent,
  now: Date,
  override?: MailWordsOverride
): Promise<RenderedMail> {
  if (event.type === 'INVOICE_DELIVERED')
    return renderInvoice(db, keys, event, override);
  if (event.type === 'ACCOUNT_CANCELLED')
    return renderCancellation(keys, event);
  if (event.type === 'STOCK_BACK_IN_STOCK') {
    return renderStockAlert(db, keys, event, now, override);
  }
  if ('orderId' in event) return renderOrder(db, keys, event, override);
  const to = await emailOf(db, event.userId);
  // FC 067 T1.1: what the event asked for, then the account's preference.
  const [account] = await db.query<{ preferred_locale: string }>(
    'SELECT preferred_locale FROM users WHERE id = ?',
    [event.userId]
  );
  const locale = pickMailLocale(event.locale, account?.preferred_locale);
  const copy = withOverride(
    event.type === 'STAFF_INVITED'
      ? await staffInviteOf(db, keys, event, locale)
      : copyOf(keys, event, locale),
    override
  );
  const { subject, content } = copy;
  const { html, text } = renderEmail({ ...content, locale }, keys.siteUrl);
  assertMultipart(html, text);
  return { message: { to, subject, text, html }, words: wordsOf(copy) };
}

/**
 * The message of one queued event: both bodies, in one language, addressed to the account's
 * current e-mail. It reads and decrypts what it needs and sends nothing.
 *
 * @param db - Database port, read only.
 * @param keys - The keys and addresses of the message.
 * @param event - The event as the queue holds it.
 * @param now - When it is sent, for the unsubscribe token of an alert.
 * @returns The message, its HTML from the brand template and its plain text.
 */
export async function renderMail(
  db: Db,
  keys: MailKeys,
  event: MailEvent,
  now: Date
): Promise<MailMessage> {
  return (await renderMailParts(db, keys, event, now)).message;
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
 *
 * @param keys - The unsubscribe secret and the addresses of the site and the API.
 * @param mail - The campaign as its recipient reads it, checked right before sending.
 * @param now - When it is sent, for the unsubscribe token.
 * @returns The message, with its headers.
 */
export function campaignMessage(
  keys: CampaignKeys,
  mail: CampaignMail,
  now: Date
): MailMessage {
  return campaignParts(keys, mail, now).message;
}

/**
 * The message of one campaign recipient and the words it was written with (FC 102 F0), for the
 * mail panel. A campaign is written in its own screen and is never overridden here.
 *
 * @param keys - The unsubscribe secret and the addresses of the site and the API.
 * @param mail - The campaign as its recipient reads it.
 * @param now - When it is sent, for the unsubscribe token.
 * @returns The message, with its headers, and its words.
 */
export function campaignParts(
  keys: CampaignKeys,
  mail: CampaignMail,
  now: Date
): RenderedMail {
  const locale = pickMailLocale(mail.preferredLocale);
  const english = locale === 'en';
  const subject = english ? mail.subjectEn : mail.subjectEs;
  const label = english ? mail.ctaLabelEn : mail.ctaLabelEs;
  const token = issueUnsubscribeToken(keys.authSecret, mail.userId, now);
  const page = english ? '/en/unsubscribe/' : '/desuscribir/';
  const paragraphs = (english ? mail.bodyEn : mail.bodyEs)
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const { html, text } = renderEmail(
    {
      locale,
      heading: subject,
      paragraphs,
      ...(mail.ctaUrl !== null && label !== null
        ? { button: { label, url: mail.ctaUrl } }
        : {}),
      unsubscribeUrl: `${keys.siteUrl}${page}?token=${token}`,
    },
    keys.siteUrl
  );
  assertMultipart(html, text);
  const message: MailMessage = {
    to: mail.to,
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${keys.apiUrl}/v1/campaigns/unsubscribe?token=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
  return { message, words: { subject, heading: subject, paragraphs } };
}
