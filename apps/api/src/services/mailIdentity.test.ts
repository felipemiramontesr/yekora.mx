/**
 * FC 102 T2.3 evidence: the 11 rewritable kinds × 2 languages, rendered with their default words,
 * are byte for byte the mail the code sent before the words became templates with tokens. The
 * snapshot was written from `mailRender.ts` as it stood at V.0.121.1, before F1 touched it.
 *
 * The date of the sample order is the one thing the runtime writes, not the code: each ICU build
 * words a long date its own way («…2026, 11:30» on one, «…2026 a las 11:30» on another). It is
 * replaced by a mark before the comparison, so the proof holds on every machine and the CI.
 */
import { describe, expect, it } from 'vitest';
import type { MailLocale } from './emailTemplate';
import { renderSample } from './mailSamples';

/** When the sample order was placed (`mailSamples.ts`). */
const ORDER_PLACED = new Date('2026-12-10T17:30:00Z');

/** A text with the order date this runtime writes put back as a mark. */
function withoutDate(text: string, locale: MailLocale): string {
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  }).format(ORDER_PLACED);
  return text.replaceAll(date, '[order date]');
}

const EDITABLE = [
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

describe('the default words of the 22 rewritable mails (FC 102 T2.3)', () => {
  it.each(
    EDITABLE.flatMap((kind) => [
      [kind, 'es-MX'] as const,
      [kind, 'en'] as const,
    ])
  )('%s in %s is the mail the code sent before F1', async (kind, locale) => {
    const { message } = await renderSample(kind, locale);
    expect({
      subject: message.subject,
      html: withoutDate(message.html as string, locale),
      text: withoutDate(message.text, locale),
    }).toMatchSnapshot();
  });
});
