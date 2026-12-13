/**
 * FC 102 T2.3 evidence: the 11 rewritable kinds × 2 languages, rendered with their default words,
 * are byte for byte the mail the code sent before the words became templates with tokens. The
 * snapshot was written from `mailRender.ts` as it stood at V.0.121.1, before F1 touched it.
 */
import { describe, expect, it } from 'vitest';
import { renderSample } from './mailSamples';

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
      html: message.html,
      text: message.text,
    }).toMatchSnapshot();
  });
});
