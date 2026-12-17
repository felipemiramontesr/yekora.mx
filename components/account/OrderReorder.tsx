'use client';

import { Repeat } from 'lucide-react';
import { useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { OrderDetail } from '@/lib/account/orderTypes';
import { planReorder } from '@/lib/account/reorder';
import { fetchCartQuote } from '@/lib/api/cartClient';
import { getCartStore } from '@/lib/cart/cartStore';
import { fill } from '@/lib/catalog/format';
import { openCartPanel } from '../cart/useCart';
import { Button } from '../ui/Button';

/** What the button says after it ran: the summary lines, or the refusal. */
type Result =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'failed' }
  | { kind: 'done'; lines: string[] };

/**
 * «Volver a comprar» on an order of the buyer (FC 093 F2, T2.5, LFPC Art. 7 Bis): every line is
 * judged against the live catalog, never against what the order paid. What can be bought is put in
 * the pack and priced there at today's price with VAT included; a line with fewer units than the
 * order had is added in the smaller quantity, and one that is out of stock or retired is left out.
 * The summary says how many of each, so nothing is added or missed in silence.
 *
 * @param order - The order, as loaded.
 * @param texts - `account.orders.reorder` texts.
 * @param locale - Language of the page, for the names in the quote.
 */
export function OrderReorder({
  order,
  texts,
  locale,
}: Readonly<{
  order: OrderDetail;
  texts: Messages['account']['orders']['reorder'];
  locale: Locale;
}>) {
  const [result, setResult] = useState<Result>({ kind: 'idle' });

  const reorder = async () => {
    setResult({ kind: 'working' });
    const lines = order.lines.map(({ sku, quantity }) => ({ sku, quantity }));
    const quote = await fetchCartQuote(lines, locale);
    if (!quote.ok) {
      setResult({ kind: 'failed' });
      return;
    }
    const plan = planReorder(lines, quote.quote);
    const store = getCartStore();
    for (const line of plan) {
      if (line.addQuantity > 0) store.addItem(line.sku, line.addQuantity);
    }
    const added = plan.filter((line) => line.addQuantity > 0).length;
    const capped = plan.filter(
      (line) => line.code === 'REORDER_LINE_QTY_CAPPED'
    ).length;
    const skipped = plan.length - added;
    const summary =
      added === 0
        ? [texts.none]
        : [
            fill(texts.added, { added: String(added) }),
            ...(capped > 0
              ? [fill(texts.capped, { capped: String(capped) })]
              : []),
            ...(skipped > 0
              ? [fill(texts.skipped, { skipped: String(skipped) })]
              : []),
          ];
    setResult({ kind: 'done', lines: summary });
    if (added > 0) openCartPanel();
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        icon={Repeat}
        type="button"
        disabled={result.kind === 'working'}
        aria-busy={result.kind === 'working'}
        onClick={() => void reorder()}
        variant="secondary"
      >
        {result.kind === 'working' ? texts.working : texts.button}
      </Button>
      {result.kind === 'failed' && <p role="alert">{texts.error}</p>}
      {result.kind === 'done' && (
        <output className="flex flex-col gap-1">
          {result.lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </output>
      )}
    </div>
  );
}
