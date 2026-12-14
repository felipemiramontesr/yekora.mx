/**
 * The words the store may rewrite (FC 102 F1, K-103): the 11 kinds of mail whose subject, heading
 * and paragraphs are templates with neutral tokens, their default words, what each one may change
 * and the gate every draft passes before it is previewed, saved or sent (T1.1, T1.2, T1.4).
 *
 * The defaults are the words the code always sent: `mailRender.ts` resolves them, or the store's
 * own, with the values of each message. A token is replaced once, by its value, and the value is
 * never read again for tokens; the brand template escapes every word it writes. Buttons, links,
 * the order summary, the notices and the footer never pass through here.
 *
 * @module
 */
import type {
  MailTemplateField,
  MailToken,
} from '../../../../lib/account/mailTemplateTypes';
import type { Db } from './db';
import type { MailLocale } from './emailTemplate';

/** Where a mail tells the person to write (FC 042 Enmienda 3): the value of `{support}`. */
export const SUPPORT_EMAIL = 'contacto@yekora.mx';

/** The 11 kinds whose words the store may rewrite. */
const EDITABLE_KINDS = [
  'POS_RECEIPT_EMAIL',
  'ORDER_CONFIRMED',
  'ORDER_EXPIRED',
  'ORDER_CANCELLED',
  'ORDER_REFUNDED',
  'ORDER_PREPARED',
  'RETURN_REFUNDED',
  'ORDER_SHIPPED',
  'INVOICE_DELIVERED',
  'STOCK_BACK_IN_STOCK',
  'STAFF_INVITED',
] as const;

/** One kind whose words the store may rewrite. */
export type EditableKind = (typeof EDITABLE_KINDS)[number];

/** The words of a mail as a template: tokens in braces, resolved when the mail is written. */
export interface TemplateWords {
  subject: string;
  heading: string;
  paragraphs: string[];
}

/** What may be rewritten in one kind, and with which tokens. */
interface EditableRule {
  editableFields: readonly MailTemplateField[];
  allowedTokens: readonly MailToken[];
  requiredTokens: readonly MailToken[];
}

/** Every text field of a mail the buyer reads. */
const ALL_FIELDS = ['subject', 'heading', 'paragraphs'] as const;

/** A mail of an order: its number is required; the buyer's name and the store's address may go in. */
const ORDER_RULE: EditableRule = {
  editableFields: ALL_FIELDS,
  allowedTokens: ['name', 'order', 'support'],
  requiredTokens: ['order'],
};

/** The closed map of what each kind may change (FC 102 T1.1). */
export const EDITABLE_RULES: Readonly<Record<EditableKind, EditableRule>> = {
  POS_RECEIPT_EMAIL: {
    editableFields: ALL_FIELDS,
    allowedTokens: ['order', 'support'],
    requiredTokens: ['order'],
  },
  ORDER_CONFIRMED: ORDER_RULE,
  ORDER_EXPIRED: ORDER_RULE,
  ORDER_CANCELLED: ORDER_RULE,
  ORDER_REFUNDED: ORDER_RULE,
  ORDER_PREPARED: ORDER_RULE,
  RETURN_REFUNDED: {
    editableFields: ALL_FIELDS,
    allowedTokens: ['name', 'order', 'amount', 'support'],
    requiredTokens: ['order', 'amount'],
  },
  ORDER_SHIPPED: {
    editableFields: ALL_FIELDS,
    allowedTokens: ['name', 'order', 'carrier', 'tracking', 'support'],
    requiredTokens: ['order', 'carrier', 'tracking'],
  },
  INVOICE_DELIVERED: {
    editableFields: ALL_FIELDS,
    allowedTokens: ['order', 'support'],
    requiredTokens: ['order', 'support'],
  },
  STOCK_BACK_IN_STOCK: {
    editableFields: ALL_FIELDS,
    allowedTokens: ['product', 'support'],
    requiredTokens: ['product'],
  },
  STAFF_INVITED: {
    editableFields: ['paragraphs[0]'],
    allowedTokens: ['roles', 'support'],
    requiredTokens: ['roles'],
  },
};

/** The two words a refund mail and an order mail share, in each language. */
const BANK_DELAY = {
  'es-MX':
    'El dinero regresa a tu método de pago; según tu banco puede tardar unos días en verse reflejado.',
  en: 'The money goes back to your payment method; depending on your bank it may take a few days to show.',
} as const;

/**
 * The default words of the 11 kinds, as templates: exactly what the code sent before the store
 * could rewrite them (FC 102 T2.3, proved by `mailIdentity.test.ts`). The invitation's subject
 * and heading are fixed: only its first paragraph is a template.
 */
export const DEFAULT_WORDS: Readonly<
  Record<EditableKind, Record<MailLocale, TemplateWords>>
> = {
  POS_RECEIPT_EMAIL: {
    'es-MX': {
      subject: 'Tu comprobante de compra {order}',
      heading: 'Gracias por tu compra en la tienda',
      paragraphs: [
        'Este es el comprobante de tu compra {order}. Consérvalo para cualquier devolución dentro de los 60 días naturales.',
      ],
    },
    en: {
      subject: 'Your receipt {order}',
      heading: 'Thank you for shopping at the store',
      paragraphs: [
        'This is the receipt of your purchase {order}. Keep it for any return within 60 calendar days.',
      ],
    },
  },
  ORDER_CONFIRMED: {
    'es-MX': {
      subject: 'Confirmamos tu pedido {order} en YĒKORA',
      heading: 'Gracias por tu compra',
      paragraphs: [
        'Hola, {name}: recibimos tu pago y tu pedido {order} está confirmado. Este es el resumen.',
      ],
    },
    en: {
      subject: 'We confirmed your order {order} at YĒKORA',
      heading: 'Thank you for your purchase',
      paragraphs: [
        'Hello, {name}: we received your payment and your order {order} is confirmed. Here is the summary.',
      ],
    },
  },
  ORDER_EXPIRED: {
    'es-MX': {
      subject: 'Tu pedido {order} venció sin pago',
      heading: 'Tu pedido venció',
      paragraphs: [
        'Hola, {name}: no recibimos el pago de tu pedido {order} a tiempo, así que liberamos los productos que reservamos. No se hizo ningún cargo.',
      ],
    },
    en: {
      subject: 'Your order {order} expired unpaid',
      heading: 'Your order expired',
      paragraphs: [
        'Hello, {name}: we did not receive the payment for your order {order} in time, so we released the products we held. You were not charged.',
      ],
    },
  },
  ORDER_CANCELLED: {
    'es-MX': {
      subject: 'Cancelamos tu pedido {order}',
      heading: 'Cancelamos tu pedido',
      paragraphs: [
        'Hola, {name}: no pudimos abrir la página de pago de tu pedido {order}, así que lo cancelamos y liberamos los productos. No se hizo ningún cargo. Puedes intentar tu compra de nuevo.',
      ],
    },
    en: {
      subject: 'We cancelled your order {order}',
      heading: 'We cancelled your order',
      paragraphs: [
        'Hello, {name}: we could not open the payment page of your order {order}, so we cancelled it and released the products. You were not charged. You can try your purchase again.',
      ],
    },
  },
  ORDER_REFUNDED: {
    'es-MX': {
      subject: 'Reembolsamos tu pedido {order}',
      heading: 'Reembolsamos tu pedido',
      paragraphs: [
        `Hola, {name}: reembolsamos el pago completo de tu pedido {order}. ${BANK_DELAY['es-MX']}`,
      ],
    },
    en: {
      subject: 'We refunded your order {order}',
      heading: 'We refunded your order',
      paragraphs: [
        `Hello, {name}: we refunded the full payment of your order {order}. ${BANK_DELAY.en}`,
      ],
    },
  },
  RETURN_REFUNDED: {
    'es-MX': {
      subject: 'Reembolsamos tu devolución del pedido {order}',
      heading: 'Reembolsamos tu devolución',
      paragraphs: [
        `Hola, {name}: reembolsamos {amount} por la devolución de tu pedido {order}. ${BANK_DELAY['es-MX']}`,
      ],
    },
    en: {
      subject: 'We refunded your return of order {order}',
      heading: 'We refunded your return',
      paragraphs: [
        `Hello, {name}: we refunded {amount} for the return of your order {order}. ${BANK_DELAY.en}`,
      ],
    },
  },
  ORDER_PREPARED: {
    'es-MX': {
      subject: 'Estamos preparando tu pedido {order}',
      heading: 'Estamos preparando tu pedido',
      paragraphs: [
        'Hola, {name}: tu pedido {order} ya está en preparación. Te avisaremos en cuanto salga.',
      ],
    },
    en: {
      subject: 'We are preparing your order {order}',
      heading: 'We are preparing your order',
      paragraphs: [
        'Hello, {name}: your order {order} is being prepared. We will let you know as soon as it ships.',
      ],
    },
  },
  ORDER_SHIPPED: {
    'es-MX': {
      subject: 'Tu pedido {order} va en camino',
      heading: 'Tu pedido va en camino',
      paragraphs: [
        'Hola, {name}: tu pedido {order} salió con {carrier}. Tu guía de rastreo es {tracking}.',
      ],
    },
    en: {
      subject: 'Your order {order} is on its way',
      heading: 'Your order is on its way',
      paragraphs: [
        'Hello, {name}: your order {order} shipped with {carrier}. Your tracking number is {tracking}.',
      ],
    },
  },
  INVOICE_DELIVERED: {
    'es-MX': {
      subject: 'Tu factura del pedido {order}',
      heading: 'Tu factura',
      paragraphs: [
        'Van adjuntos el XML y el PDF de la factura del pedido {order}.',
        'Si algún dato no es correcto, escríbenos a {support} y la revisamos.',
      ],
    },
    en: {
      subject: 'Your invoice for order {order}',
      heading: 'Your invoice',
      paragraphs: [
        'The XML and the PDF of the invoice of order {order} are attached.',
        'If something in it is wrong, write to {support} and we will review it.',
      ],
    },
  },
  STOCK_BACK_IN_STOCK: {
    'es-MX': {
      subject: '{product} volvió a estar disponible en YĒKORA',
      heading: 'Volvió a estar disponible',
      paragraphs: [
        '{product}, que pediste que te avisáramos, ya tiene existencias.',
        'La disponibilidad y el precio corresponden al inventario vigente al momento de tu compra.',
      ],
    },
    en: {
      subject: '{product} is back in stock at YĒKORA',
      heading: 'It is back in stock',
      paragraphs: [
        '{product}, which you asked us to tell you about, is available again.',
        'Availability and price are subject to current inventory at the time of purchase.',
      ],
    },
  },
  STAFF_INVITED: {
    'es-MX': {
      subject: 'Te invitaron al personal de YĒKORA',
      heading: 'Te damos la bienvenida al personal de YĒKORA',
      paragraphs: [
        'La tienda YĒKORA te invitó a su personal con el rol de {roles}.',
      ],
    },
    en: {
      subject: 'You were invited to the YĒKORA staff',
      heading: 'Welcome to the YĒKORA staff',
      paragraphs: [
        'The YĒKORA store invited you to its staff with the role of {roles}.',
      ],
    },
  },
};

/** The value of each token in one message; `{support}` is always the store's address. */
export type TokenValues = Partial<Record<MailToken, string>>;

/** A token in braces: the name between `{` and `}`, with no brace inside. */
const TOKEN = /\{([^{}]*)\}/g;

/**
 * One text with its tokens replaced by their values, in a single pass: a value is never read again
 * for tokens. A token without a value stays as written (the gate never lets one through).
 *
 * @param text - A template.
 * @param values - The values of the message.
 * @returns The text a person reads.
 */
function resolveTokens(text: string, values: TokenValues): string {
  const all: Record<string, string | undefined> = {
    ...values,
    support: SUPPORT_EMAIL,
  };
  return text.replaceAll(TOKEN, (token, name: string) => all[name] ?? token);
}

/**
 * The words of one rewritable kind in one language, resolved: the store's own where it saved
 * them, the default otherwise. For the invitation only the first paragraph is a template: the
 * caller writes the paragraphs that follow it.
 *
 * @param kind - The kind of mail.
 * @param locale - The language of the message.
 * @param values - The values of the message.
 * @param override - The store's words, already through the gate; none keeps the default.
 * @returns The subject, heading and paragraphs to write.
 */
export function wordsOf(
  kind: EditableKind,
  locale: MailLocale,
  values: TokenValues,
  override?: Partial<TemplateWords>
): TemplateWords {
  const template = { ...DEFAULT_WORDS[kind][locale], ...override };
  return {
    subject: resolveTokens(template.subject, values),
    heading: resolveTokens(template.heading, values),
    paragraphs: template.paragraphs.map((text) => resolveTokens(text, values)),
  };
}

/**
 * Whether a kind of mail may be rewritten.
 *
 * @param kind - Any kind, as a path names it.
 * @returns True for the 11 rewritable kinds.
 */
export function isEditableKind(kind: string): kind is EditableKind {
  return (EDITABLE_KINDS as readonly string[]).includes(kind);
}

/** The longest subject and heading, as the table holds them. */
const LINE_MAX = 160;
/** The longest paragraph. */
const PARAGRAPH_MAX = 600;
/** The most paragraphs a rewritten mail may have. */
const PARAGRAPHS_MAX = 6;

/** Markup, a link of any kind, or an address written by hand (FC 102 T1.1 C). */
const FORBIDDEN = /[<>@]|https?:\/\/|mailto:|www\./i;
/**
 * Whether a text holds a line break or any other control character (C0 or DEL): a subject is a
 * header and a paragraph is one line, so none may carry one.
 */
function hasControl(text: string): boolean {
  return [...text].some((char) => {
    const code = char.codePointAt(0) as number;
    return code < 0x20 || code === 0x7f;
  });
}

/** Why a draft is refused, or that it passes. */
type DraftVerdict =
  | { code: 'TEMPLATE_LOCKED' }
  | { code: 'TEMPLATE_CONTENT_INVALID' }
  | { code: 'TEMPLATE_TOKENS_INVALID' }
  | { code: 'TEMPLATE_VALID'; words: TemplateWords };

/** Whether one text is plain, within its length, and with nothing forbidden. */
function plain(text: unknown, max: number): text is string {
  return (
    typeof text === 'string' &&
    text.trim() !== '' &&
    text.length <= max &&
    !FORBIDDEN.test(text) &&
    !hasControl(text)
  );
}

/** The fields a draft must carry, by what the kind may change. */
function fieldsOf(rule: EditableRule): string[] {
  return rule.editableFields.includes('paragraphs[0]')
    ? ['paragraphs']
    : ['heading', 'paragraphs', 'subject'];
}

/** The draft as words, when it carries exactly its fields and each one is plain text. */
function contentOf(
  kind: EditableKind,
  locale: MailLocale,
  draft: unknown
): TemplateWords | null {
  if (typeof draft !== 'object' || draft === null || Array.isArray(draft)) {
    return null;
  }
  const rule = EDITABLE_RULES[kind];
  const given = Object.keys(draft).sort((a, b) => a.localeCompare(b));
  if (given.join() !== fieldsOf(rule).join()) return null;
  const { subject, heading, paragraphs } = draft as Record<string, unknown>;
  const most = rule.editableFields.includes('paragraphs[0]')
    ? 1
    : PARAGRAPHS_MAX;
  if (
    !Array.isArray(paragraphs) ||
    paragraphs.length === 0 ||
    paragraphs.length > most ||
    !paragraphs.every((text) => plain(text, PARAGRAPH_MAX))
  ) {
    return null;
  }
  if (most === 1) {
    // The invitation keeps its subject and heading: only the welcome is the store's.
    const fixed = DEFAULT_WORDS[kind][locale];
    return { subject: fixed.subject, heading: fixed.heading, paragraphs };
  }
  if (!plain(subject, LINE_MAX) || !plain(heading, LINE_MAX)) return null;
  return { subject, heading, paragraphs };
}

/** Whether every token is of the kind's catalog and every required one is there. */
function tokensFit(kind: EditableKind, words: TemplateWords): boolean {
  const rule = EDITABLE_RULES[kind];
  const texts = [words.subject, words.heading, ...words.paragraphs];
  const used = new Set<string>();
  for (const text of texts) {
    for (const [, name] of text.matchAll(TOKEN)) used.add(name);
    // A lone brace is a token written wrong.
    if (/[{}]/.test(text.replaceAll(TOKEN, ''))) return false;
  }
  return (
    [...used].every((name) =>
      (rule.allowedTokens as readonly string[]).includes(name)
    ) && rule.requiredTokens.every((name) => used.has(name))
  );
}

/**
 * The gate of a draft (FC 102 T1.1 for a save, T1.4 for a preview, T1.2 for a stored row), in its
 * order: the kind may be rewritten (E), the draft carries only its fields as plain text within
 * their lengths, without markup, links or a hand-written `@` (C), and it uses only the kind's
 * tokens and every required one (K).
 *
 * @param kind - The kind, as the path names it.
 * @param locale - The language of the draft.
 * @param draft - The body as it arrived.
 * @returns The refusal, or the words to save or render.
 */
export function judgeDraft(
  kind: string,
  locale: MailLocale,
  draft: unknown
): DraftVerdict {
  if (!isEditableKind(kind)) return { code: 'TEMPLATE_LOCKED' };
  const words = contentOf(kind, locale, draft);
  if (words === null) return { code: 'TEMPLATE_CONTENT_INVALID' };
  if (!tokensFit(kind, words)) return { code: 'TEMPLATE_TOKENS_INVALID' };
  return { code: 'TEMPLATE_VALID', words };
}

/** One saved row of `mail_templates`, as the table holds its words. */
export interface StoredWords {
  subject: string;
  heading: string;
  paragraphs_json: string;
}

/** The paragraphs of a row, or null when its JSON cannot be read. */
function parsedParagraphs(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * A saved row through the gate again (FC 102 T1.2 V): a row written by hand, or by an older rule,
 * is judged exactly as a draft would be, so nothing reaches a message that the panel would refuse.
 *
 * @param kind - The kind, as the row names it.
 * @param locale - The language of the row.
 * @param row - The words of the row.
 * @returns The refusal, or the words to render.
 */
export function judgeStored(
  kind: string,
  locale: MailLocale,
  row: StoredWords
): DraftVerdict {
  const paragraphs = parsedParagraphs(row.paragraphs_json);
  // The invitation saves only its welcome: its subject and heading are the code's.
  const draft =
    kind === 'STAFF_INVITED'
      ? { paragraphs }
      : { subject: row.subject, heading: row.heading, paragraphs };
  return judgeDraft(kind, locale, draft);
}

/** The store's words of one kind, by language. */
type StoredOverrides = Partial<Record<MailLocale, TemplateWords>>;

/** Where a fallback is told: the structured log of the dispatcher. */
interface FallbackLog {
  warn(details: object, message: string): void;
}

/** Whether a language is one a mail is written in. */
function isMailLocale(locale: string): locale is MailLocale {
  return locale === 'es-MX' || locale === 'en';
}

/**
 * The store's words for one real mail (FC 102 T1.2): the saved rows of the kind, each one judged
 * again. With no row the defaults are sent; a row the gate refuses, or a database that fails, is
 * logged as `mail_template.fallback_default` and the defaults are sent too: the mail never stops
 * for its words. Locked kinds never read the table.
 *
 * @param db - Database port, read only.
 * @param kind - The kind of the queued mail.
 * @param log - Where a fallback is told.
 * @returns The words to send, by language; an empty map keeps every default.
 */
export async function readStoredOverrides(
  db: Db,
  kind: string,
  log: FallbackLog
): Promise<StoredOverrides> {
  if (!isEditableKind(kind)) return {};
  let rows: (StoredWords & { locale: string })[];
  try {
    rows = await db.query<StoredWords & { locale: string }>(
      'SELECT locale, subject, heading, paragraphs_json FROM mail_templates WHERE event_type = ?',
      [kind]
    );
  } catch {
    log.warn(
      { eventType: kind, reason: 'FALLBACK_READ_FAILED' },
      'mail_template.fallback_default'
    );
    return {};
  }
  const overrides: StoredOverrides = {};
  for (const row of rows) {
    const verdict = isMailLocale(row.locale)
      ? judgeStored(kind, row.locale, row)
      : null;
    if (verdict?.code === 'TEMPLATE_VALID') {
      overrides[row.locale as MailLocale] = verdict.words;
    } else {
      log.warn(
        {
          eventType: kind,
          locale: row.locale,
          reason: 'FALLBACK_INVALID_OVERRIDE',
        },
        'mail_template.fallback_default'
      );
    }
  }
  return overrides;
}
