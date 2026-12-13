/**
 * The 25 kinds of mail the API sends, each rendered with made-up data through the same code that
 * renders the real ones (`mailRender.ts`), in `es-MX` and `en` (FC 100 F3, T1.3, T2.5). The outbox
 * tests audit every one of them, `scripts/renderEmailGallery.ts` writes them to a local page for
 * review, and the mail panel shows them to the staff (FC 102 F0), with the words of the store's
 * own version in place of the code's when there is one.
 *
 * Nothing here can send: there is no transport, no SMTP client and no real key. The database is a
 * read-only table of fictitious rows kept in memory, and the keys are fixed bytes that only seal
 * and open the samples themselves.
 *
 * @module
 */
import { encryptTotpSecret } from './authCrypto';
import type { CampaignMail } from './campaigns';
import { encryptPii } from './checkoutCrypto';
import type { Db } from './db';
import type { MailLocale } from './emailTemplate';
import {
  campaignParts,
  type MailWordsOverride,
  type RenderedMail,
  renderMailParts,
} from './mailRender';
import type { MailEvent } from './outbox';

/** The closed catalog of the mail the API sends (FC 100 T2.5): 24 outbox events and campaigns. */
export const MAIL_KINDS = [
  'SIGN_IN_CODE',
  'PASSWORD_RESET',
  'PASSWORD_CHANGED',
  'TOTP_ENABLED',
  'TOTP_RECOVERED',
  'TOTP_DISABLED',
  'TOTP_BACKUP_CODES_REGENERATED',
  'STAFF_INVITED',
  'ORDER_CONFIRMED',
  'ORDER_PREPARED',
  'ORDER_SHIPPED',
  'ORDER_CANCELLED',
  'ORDER_EXPIRED',
  'ORDER_REFUNDED',
  'RETURN_REFUNDED',
  'INVOICE_DELIVERED',
  'ACCOUNT_CANCELLED',
  'STOCK_BACK_IN_STOCK',
  'POS_RECEIPT_EMAIL',
  'CAMPAIGN_EMAIL',
  'PAYMENTS_MODE_APPROVED',
  'MAINTENANCE_ENABLED',
  'MAINTENANCE_DISABLED',
  'PAYMENTS_PROBE_FAILED',
  'WEBHOOK_SIGNATURE_ANOMALY',
] as const;

/** One kind of mail of the catalog. */
export type MailKind = (typeof MAIL_KINDS)[number];

/** The two languages every mail is written in. */
export const MAIL_LOCALES: readonly MailLocale[] = ['es-MX', 'en'];

/** The address of every sample: a reserved domain that never receives mail (RFC 2606). */
const SAMPLE_RECIPIENT = 'ana.lopez@example.test';

/** Fixed sample bytes: they seal and open the samples only, and are no key of any environment. */
const SAMPLE_KEY = Buffer.alloc(32, 7);

/** The keys and addresses of the samples. */
const KEYS: Parameters<typeof renderMailParts>[1] = {
  totpKey: SAMPLE_KEY,
  piiKey: SAMPLE_KEY,
  siteUrl: 'https://yekora.mx',
  authSecret: SAMPLE_KEY,
  apiUrl: 'https://apiv1.yekora.mx',
};

/** When every sample is rendered. */
const SAMPLE_NOW = new Date('2026-12-12T18:00:00Z');

const USER = '00000000-0000-4000-8000-0000000000a1';
const CHALLENGE = '00000000-0000-4000-8000-0000000000c1';
const ORDER_NUMBER = 'YEK-2026-000123';
const COUNTER_NUMBER = 'YEK-2026-000124';

/**
 * The order of a sample as the database would return it, its personal data sealed. A counter sale
 * names the counter instead of an address, and only a shipped order has a parcel.
 */
function orderRow(locale: MailLocale, kind: MailKind) {
  const counter = kind === 'POS_RECEIPT_EMAIL';
  const shipped = kind === 'ORDER_SHIPPED';
  const number = counter ? COUNTER_NUMBER : ORDER_NUMBER;
  const address = counter
    ? { counter: 'Mostrador YĒKORA, Zacatecas' }
    : {
        street: 'Av. Hidalgo',
        exteriorNumber: '120',
        interiorNumber: '4',
        neighborhood: 'Centro',
        municipality: 'Zacatecas',
        stateCode: 'ZAC',
        postalCode: '98000',
      };
  return {
    order_number: number,
    order_locale: locale,
    account_locale: locale,
    created_at: new Date('2026-12-10T17:30:00Z'),
    method_es: 'Tarjeta de crédito o débito',
    method_en: 'Credit or debit card',
    items_total_mxn_cents: 485000,
    shipping_total_mxn_cents: 15000,
    items_tax_mxn_cents: 66897,
    shipping_tax_mxn_cents: 2069,
    total_mxn_cents: 500000,
    carrier: shipped ? 'DHL' : null,
    tracking_number: shipped ? '1234567890' : null,
    tracking_url: shipped
      ? 'https://www.dhl.com/mx-es/home/rastreo.html'
      : null,
    customer_name_enc: encryptPii(
      SAMPLE_KEY,
      number,
      'customer_name',
      'Ana López'
    ),
    customer_email_enc: encryptPii(
      SAMPLE_KEY,
      number,
      'customer_email',
      SAMPLE_RECIPIENT
    ),
    shipping_address_enc: encryptPii(
      SAMPLE_KEY,
      number,
      'shipping_address',
      JSON.stringify(address)
    ),
  };
}

/** The made-up rows each statement of the renderer reads, chosen by what it selects. */
function sampleDb(locale: MailLocale, kind: MailKind): Db {
  const answers: [string, () => unknown[]][] = [
    ['invoice_requests', () => [invoiceRow(locale)]],
    ['SELECT o.order_number', () => [orderRow(locale, kind)]],
    ['SELECT i.sku', () => [orderLine]],
    [
      'SELECT z.name_es',
      () => [{ name_es: 'Zacatecas', name_en: 'Zacatecas' }],
    ],
    ['SELECT email FROM users', () => [{ email: SAMPLE_RECIPIENT }]],
    ['SELECT preferred_locale', () => [{ preferred_locale: locale }]],
    ['FROM roles', () => [{ id: 'staff_orders', name: 'Vendedor' }]],
    ['FROM products', () => [product]],
  ];
  return {
    query(text: string) {
      const answer = answers.find(([marker]) => text.includes(marker));
      if (answer === undefined) {
        return Promise.reject(new Error(`No sample for: ${text}`));
      }
      return Promise.resolve(answer[1]());
    },
  } as unknown as Db;
}

/** The one line of every sample order. */
const orderLine = {
  sku: 'ARN-ALP-001',
  quantity: 1,
  unit_price_mxn_cents: 485000,
  line_total_mxn_cents: 485000,
  name_es: 'Arnés alpino',
  name_en: 'Alpine harness',
};

/** The product of the back-in-stock sample. */
const product = {
  slug: 'arnes-alpino',
  name_es: 'Arnés alpino',
  name_en: 'Alpine harness',
};

/** The active invoice of the sample order, with two tiny made-up files. */
function invoiceRow(locale: MailLocale) {
  return {
    order_number: ORDER_NUMBER,
    order_locale: locale,
    email_for_invoice_enc: encryptPii(
      SAMPLE_KEY,
      ORDER_NUMBER,
      'invoice_email',
      SAMPLE_RECIPIENT
    ),
    xml_filename: `${ORDER_NUMBER}.xml`,
    xml_data: Buffer.from('<cfdi:Comprobante/>'),
    pdf_filename: `${ORDER_NUMBER}.pdf`,
    pdf_data: Buffer.from('%PDF-1.7'),
  };
}

/** A value sealed as the queue seals codes and links, bound to `subject`. */
function sealed(subject: string, value: string): string {
  return encryptTotpSecret(SAMPLE_KEY, subject, Buffer.from(value));
}

/** The queued event of each kind, with made-up values. */
function eventOf(
  kind: Exclude<MailKind, 'CAMPAIGN_EMAIL'>,
  locale: MailLocale
): MailEvent {
  const account = { userId: USER, locale };
  const order = { orderId: 123, locale };
  switch (kind) {
    case 'SIGN_IN_CODE':
      return {
        type: kind,
        ...account,
        challengeId: CHALLENGE,
        code: sealed(CHALLENGE, '482913'),
      };
    case 'PASSWORD_RESET':
      return { type: kind, ...account, token: sealed(USER, 'sample-token') };
    case 'STAFF_INVITED':
      return {
        type: kind,
        ...account,
        token: sealed(USER, 'sample-token'),
        roles: ['staff_orders'],
        existing: false,
      };
    case 'PAYMENTS_MODE_APPROVED':
      return { type: kind, ...account, targetMode: 'live' };
    case 'MAINTENANCE_ENABLED':
      return { type: kind, ...account, endsAt: '2026-12-12T20:00:00.000Z' };
    case 'PAYMENTS_PROBE_FAILED':
    case 'WEBHOOK_SIGNATURE_ANOMALY':
      return { type: kind, ...account, processor: 'Stripe' };
    case 'ACCOUNT_CANCELLED':
      return {
        type: kind,
        ...account,
        contact: sealed(
          USER,
          JSON.stringify({ email: SAMPLE_RECIPIENT, name: 'Ana' })
        ),
        blockedOrdersCount: 1,
        blockedUntilIso: '2036-12-12T06:00:00.000Z',
      };
    case 'STOCK_BACK_IN_STOCK':
      return { type: kind, ...account, productId: 7 };
    case 'INVOICE_DELIVERED':
      return { type: kind, ...order, requestId: 9 };
    case 'RETURN_REFUNDED':
      return { type: kind, ...order, refundMxnCents: 485000 };
    case 'POS_RECEIPT_EMAIL':
    case 'ORDER_CONFIRMED':
    case 'ORDER_PREPARED':
    case 'ORDER_SHIPPED':
    case 'ORDER_CANCELLED':
    case 'ORDER_EXPIRED':
    case 'ORDER_REFUNDED':
      return { type: kind, ...order };
    default:
      return { type: kind, ...account };
  }
}

/** A campaign as its recipient reads it, in both languages. */
function campaignOf(locale: MailLocale): CampaignMail {
  return {
    to: SAMPLE_RECIPIENT,
    userId: USER,
    preferredLocale: locale,
    subjectEs: 'Nuevos arneses para la temporada',
    bodyEs:
      'Llegaron los arneses alpinos de la temporada.\n\nConsulta tallas y existencias en la tienda.',
    subjectEn: 'New harnesses for the season',
    bodyEn:
      'The alpine harnesses of the season arrived.\n\nCheck sizes and stock in the store.',
    ctaUrl: 'https://yekora.mx/catalogo/arnes-alpino/',
    ctaLabelEs: 'Ver los arneses',
    ctaLabelEn: 'See the harnesses',
  };
}

/**
 * One kind of mail in one language, rendered with made-up data by the code that renders the real
 * one. It sends nothing. A campaign is written in its own screen, so it takes no override.
 *
 * @param kind - The kind of mail.
 * @param locale - The language it is written in.
 * @param override - Words that replace the code's, already checked; none keeps the code's.
 * @returns The message (recipient, subject, plain text and HTML) and the words it was written with.
 */
export async function renderSample(
  kind: MailKind,
  locale: MailLocale,
  override?: MailWordsOverride
): Promise<RenderedMail> {
  if (kind === 'CAMPAIGN_EMAIL') {
    return campaignParts(KEYS, campaignOf(locale), SAMPLE_NOW);
  }
  const db = sampleDb(locale, kind);
  return renderMailParts(
    db,
    KEYS,
    eventOf(kind, locale),
    SAMPLE_NOW,
    override && { [locale]: override }
  );
}
