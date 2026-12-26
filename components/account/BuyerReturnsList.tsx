'use client';

import { type MouseEvent, useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { BuyerReturnView } from '@/lib/account/returnTypes';
import { listBuyerReturns, type ReturnsFailure } from '@/lib/api/returnsClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { CursorPager, useCursorStack } from '../ui/CursorPager';
import { DataTable } from '../ui/DataTable';
import { FormAlert } from './AccountForms';
import { when } from './AccountOrders';

/** `account.buyerReturns` texts. */
type BuyerReturnsTexts = Messages['account']['buyerReturns'];

/** The message of a list that could not be read; anything without its own words is generic. */
function failureText(errors: Messages['account']['errors'], reason: string) {
  return reason in errors
    ? errors[reason as keyof typeof errors]
    : errors.server;
}

/** What comes back in a request, and the buyer's own words about it. */
function Contents({
  item,
  texts,
}: Readonly<{ item: BuyerReturnView; texts: BuyerReturnsTexts }>) {
  return (
    <div className="flex flex-col gap-1">
      {item.items.length === 0 ? (
        <span>{texts.noItems}</span>
      ) : (
        item.items.map(({ sku, quantity }) => (
          <span key={sku}>{fill(texts.line, { sku, quantity })}</span>
        ))
      )}
      {item.comment !== null && (
        <span className="text-sm break-words text-petroleo/80">
          {fill(texts.comment, { comment: item.comment })}
        </span>
      )}
    </div>
  );
}

/**
 * The buyer's own returns, newest first, one page at a time (FC 134 F1): the order, when it was
 * asked, its stage, why, what comes back and how much. A request nobody has settled reads «En
 * revisión» and its amount «Por definir», whether or not the staff already prepared it.
 *
 * @param locale - Language of the page.
 * @param account - `account` texts.
 * @param hrefOf - Path of an order (for the link).
 * @param onOpen - Opens an order inside the area.
 */
export function BuyerReturnsList({
  locale,
  account,
  hrefOf,
  onOpen,
}: Readonly<{
  locale: Locale;
  account: Messages['account'];
  hrefOf: (orderNumber: string) => string;
  onOpen: (orderNumber: string) => void;
}>) {
  const texts = account.buyerReturns;
  const stack = useCursorStack();
  const { cursor } = stack;
  // The page on screen stays while the next one loads.
  const [shown, setShown] = useState<{
    items: BuyerReturnView[];
    nextCursor: string | null;
  } | null>(null);
  const [failed, setFailed] = useState<ReturnsFailure | null>(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let live = true;
    setBusy(true);
    void listBuyerReturns(cursor).then((result) => {
      if (!live) return;
      setBusy(false);
      setFailed(result.ok ? null : result.reason);
      if (result.ok) setShown(result.data);
    });
    return () => {
      live = false;
    };
  }, [cursor]);

  const go = (event: MouseEvent<HTMLAnchorElement>, orderNumber: string) => {
    event.preventDefault();
    onOpen(orderNumber);
  };

  return (
    <section className="flex flex-col gap-4">
      {shown === null && busy && <p aria-live="polite">{texts.loading}</p>}
      {failed !== null && (
        <FormAlert text={failureText(account.errors, failed)} />
      )}
      {shown !== null && (
        <>
          <DataTable
            caption={texts.caption}
            stackBelow="lg"
            busy={busy}
            empty={<p>{texts.empty}</p>}
            columns={[
              texts.order,
              texts.date,
              texts.stage,
              texts.reason,
              texts.contents,
              { label: texts.amount, align: 'end' },
            ]}
            rows={shown.items.map((item) => ({
              key: String(item.id),
              cells: [
                <a
                  key="order"
                  href={hrefOf(item.orderNumber)}
                  onClick={(event) => go(event, item.orderNumber)}
                  aria-label={fill(account.orders.open, {
                    number: item.orderNumber,
                  })}
                  className="tap-target font-mono underline underline-offset-4"
                >
                  {item.orderNumber}
                </a>,
                when(item.createdAt, locale),
                texts.stages[item.status],
                texts.reasons[item.reason],
                <Contents key="contents" item={item} texts={texts} />,
                item.refundMxnCents === null
                  ? texts.pendingAmount
                  : formatMoney(item.refundMxnCents, 'MXN', locale),
              ],
            }))}
          />
          <CursorPager
            texts={account.cursorPager}
            stack={stack}
            nextCursor={shown.nextCursor}
          />
        </>
      )}
    </section>
  );
}
