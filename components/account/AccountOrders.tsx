'use client';

import { type MouseEvent, useEffect, useId, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { OrderDetail, OrderSummary } from '@/lib/account/orderTypes';
import {
  type AccountFailure,
  listOrders,
  type OrderScope,
  readOrder,
} from '@/lib/api/accountClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import {
  ORDER_STATUS_CODES,
  orderBreakdown,
} from '@/lib/checkout/checkoutTypes';
import { CursorPager, useCursorStack } from '../ui/CursorPager';
import { DataTable, useServerSearch } from '../ui/DataTable';
import { FormAlert, failureText } from './AccountForms';
import { OrderCancelAction } from './OrderCancelAction';
import { OrderFulfillment } from './OrderFulfillment';
import { WithThumb } from '../catalog/ProductThumb';
import { OrderInvoiceRequest } from './OrderInvoiceRequest';
import { PosReceipt } from './PosReceipt';
import { OrderReorder } from './OrderReorder';
import { OrderReturnRequest } from './OrderReturnRequest';
import { OrderReviewResolution } from './OrderReviewResolution';

/** The texts the order views read. */
interface OrderTexts {
  account: Messages['account'];
  methods: Messages['checkout']['method']['options'];
}

/** A page of orders as the list shows it, with whether its search stopped at the cap. */
type OrderPage = {
  items: OrderSummary[];
  nextCursor: string | null;
  truncated?: boolean;
};

/** What loading an order view gave. */
type Load<T> =
  | { kind: 'loading' }
  | { kind: 'ready'; data: T }
  | { kind: 'failed'; reason: AccountFailure };

/** A date and time in Mexico City, where the store and its buyers are. */
export function when(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  }).format(new Date(iso));
}

/** A link that navigates inside the area without reloading the page. */
function InAreaLink({
  href,
  onNavigate,
  className,
  children,
  label,
}: Readonly<{
  href: string;
  onNavigate: () => void;
  className: string;
  children: string;
  label?: string;
}>) {
  const go = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    onNavigate();
  };
  return (
    <a href={href} onClick={go} aria-label={label} className={className}>
      {children}
    </a>
  );
}

/**
 * One page of orders, newest first, with paging and, in the panel, a status filter.
 *
 * @param scope - The buyer's own orders, or the panel's.
 * @param locale - Language of the page.
 * @param texts - `account` texts and the payment method names.
 * @param hrefOf - Path of an order (for the link).
 * @param onOpen - Opens an order inside the area.
 */
export function OrderList({
  scope,
  locale,
  texts,
  hrefOf,
  onOpen,
}: Readonly<{
  scope: OrderScope;
  locale: Locale;
  texts: OrderTexts;
  hrefOf: (orderNumber: string) => string;
  onOpen: (orderNumber: string) => void;
}>) {
  const base = useId();
  const { account } = texts;
  const stack = useCursorStack();
  const [status, setStatus] = useState('');
  const { search, query } = useServerSearch(
    {
      ...account.orders.search,
      placeholder:
        scope === 'admin'
          ? account.orders.search.placeholderPanel
          : account.orders.search.placeholder,
    },
    stack.reset
  );
  const [load, setLoad] = useState<Load<OrderPage>>({ kind: 'loading' });
  // The page on screen stays while the next one loads, so the search box keeps its focus.
  const [shown, setShown] = useState<OrderPage | null>(null);
  const [busy, setBusy] = useState(true);
  const { cursor } = stack;

  useEffect(() => {
    let live = true;
    setBusy(true);
    void listOrders(scope, { cursor, status, q: query, lang: locale }).then(
      (result) => {
        if (!live) return;
        setBusy(false);
        if (result.ok) setShown(result.data);
        setLoad(
          result.ok
            ? { kind: 'ready', data: result.data }
            : { kind: 'failed', reason: result.reason }
        );
      }
    );
    return () => {
      live = false;
    };
  }, [scope, cursor, status, query, locale]);

  return (
    <section className="flex flex-col gap-4">
      {scope === 'admin' && (
        <div className="flex max-w-xs flex-col gap-1">
          <label htmlFor={`${base}-status`} className="text-sm font-medium">
            {account.orders.filter}
          </label>
          <select
            id={`${base}-status`}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              stack.reset();
            }}
            className="min-h-11 rounded-md border border-petroleo/30 bg-white px-3"
          >
            <option value="">{account.orders.allStatuses}</option>
            {ORDER_STATUS_CODES.map((code) => (
              <option key={code} value={code}>
                {account.statuses[code]}
              </option>
            ))}
          </select>
        </div>
      )}
      {shown === null && load.kind === 'loading' && (
        <output className="block">{account.orders.loading}</output>
      )}
      {load.kind === 'failed' && (
        <FormAlert text={failureText(account, load.reason)} />
      )}
      {shown !== null && (
        <>
          <DataTable
            caption={account.orders.caption}
            search={search}
            busy={busy}
            empty={
              <p>
                {scope === 'admin'
                  ? account.orders.emptyPanel
                  : account.orders.empty}
              </p>
            }
            columns={[
              account.orders.number,
              account.orders.date,
              account.orders.status,
              { label: account.orders.total, align: 'end' },
            ]}
            rows={shown.items.map((order) => ({
              key: order.orderNumber,
              cells: [
                <>
                  <InAreaLink
                    href={hrefOf(order.orderNumber)}
                    onNavigate={() => onOpen(order.orderNumber)}
                    label={fill(account.orders.open, {
                      number: order.orderNumber,
                    })}
                    className="tap-target font-mono underline underline-offset-4"
                  >
                    {order.orderNumber}
                  </InAreaLink>
                  {order.isTest && (
                    <span className="ml-2 rounded bg-arena/40 px-2 text-xs">
                      {account.orders.test}
                    </span>
                  )}
                </>,
                when(order.createdAt, locale),
                account.statuses[order.fulfillment ?? order.status],
                formatMoney(order.totalMxnCents, 'MXN', locale),
              ],
            }))}
          />
          <CursorPager
            texts={account.cursorPager}
            stack={stack}
            nextCursor={shown.nextCursor}
            truncated={shown.truncated}
          />
        </>
      )}
    </section>
  );
}

/** One label and value of the order's summary. */
function Fact({ term, value }: Readonly<{ term: string; value: string }>) {
  return (
    <div className="flex justify-between gap-4 border-b border-petroleo/10 py-1">
      <dt className="text-petroleo/80">{term}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}

/** The detail of a loaded order: summary, lines and payment events. */
function OrderFacts({
  order,
  locale,
  texts,
}: Readonly<{ order: OrderDetail; locale: Locale; texts: OrderTexts }>) {
  const { orders, statuses } = texts.account;
  const money = (cents: number) => formatMoney(cents, 'MXN', locale);
  const { grossMxnCents, discountMxnCents, code } = orderBreakdown(order);
  return (
    <>
      <dl className="max-w-lg">
        <Fact
          term={orders.status}
          value={statuses[order.fulfillment ?? order.status]}
        />
        <Fact term={orders.method} value={texts.methods[order.method].label} />
        <Fact term={orders.placed} value={when(order.createdAt, locale)} />
        {order.paidAt === null ? (
          <Fact term={orders.expiresAt} value={when(order.expiresAt, locale)} />
        ) : (
          <Fact term={orders.paidAt} value={when(order.paidAt, locale)} />
        )}
        <Fact term={orders.itemsTotal} value={money(grossMxnCents)} />
        {discountMxnCents > 0 && (
          <Fact
            term={
              code === null
                ? orders.discount
                : fill(orders.discountLine, { code })
            }
            value={`−${money(discountMxnCents)}`}
          />
        )}
        <Fact
          term={orders.shipping}
          value={money(order.shippingTotalMxnCents)}
        />
        <Fact term={orders.total} value={money(order.totalMxnCents)} />
        {order.carrier !== null && (
          <Fact term={orders.carrier} value={order.carrier} />
        )}
        {order.trackingNumber !== null && (
          <Fact term={orders.tracking} value={order.trackingNumber} />
        )}
        {order.shippedAt !== null && (
          <Fact term={orders.shippedAt} value={when(order.shippedAt, locale)} />
        )}
        {order.deliveredAt !== null && (
          <Fact
            term={orders.deliveredAt}
            value={when(order.deliveredAt, locale)}
          />
        )}
      </dl>
      {order.trackingUrl !== null && (
        // FC 068 T2.3: only the carrier's own link leaves the site, opened apart and without
        // sending where it came from; nothing of the buyer goes with it.
        <a
          href={order.trackingUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="tap-target mt-2 inline-flex items-center self-start underline underline-offset-4"
        >
          {orders.trackLink}
        </a>
      )}
      <h3 className="mt-4 text-lg font-semibold">{orders.lines}</h3>
      <DataTable
        caption={orders.lines}
        columns={[
          orders.product,
          { label: orders.quantity, align: 'end' },
          { label: orders.unitPrice, align: 'end' },
          { label: orders.lineTotal, align: 'end' },
        ]}
        rows={order.lines.map((line) => ({
          key: line.sku,
          cells: [
            // FC 111 A4: the catalog name in the page's language, the SKU under it.
            <WithThumb key="product" sku={line.sku}>
              <span className="block">
                {(locale === 'en' ? line.nameEn : line.nameEs) ?? line.sku}
              </span>
              <span className="block font-mono text-xs break-all text-petroleo/80">
                {fill(orders.skuLine, { sku: line.sku })}
              </span>
            </WithThumb>,
            line.quantity,
            money(line.unitPriceMxnCents),
            money(line.lineTotalMxnCents),
          ],
        }))}
      />
      <h3 className="mt-4 text-lg font-semibold">{orders.payments}</h3>
      {order.paymentEvents.length === 0 ? (
        <p>{orders.noPayments}</p>
      ) : (
        <ol className="flex flex-col gap-2 text-sm">
          {order.paymentEvents.map((event) => (
            <li
              key={`${event.receivedAt}-${event.eventType}`}
              className="rounded-md border border-petroleo/20 p-3"
            >
              <p className="font-medium">
                {when(event.receivedAt, locale)} · {event.processor} ·{' '}
                {event.eventType}
              </p>
              <p>
                {orders.result}:{' '}
                {event.resultingStatus
                  ? statuses[event.resultingStatus]
                  : orders.noChange}
                {event.amountMxnCents !== null &&
                  ` · ${orders.amount}: ${money(event.amountMxnCents)}`}
              </p>
              {event.isAlert && (
                <p className="font-medium text-red-800">{orders.alert}</p>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/**
 * One order with its lines and payment events, read-only.
 *
 * @param scope - The buyer's own order, or any order for the panel.
 * @param orderNumber - Which order.
 * @param locale - Language of the page.
 * @param texts - `account` texts and the payment method names.
 * @param backHref - Path of the list.
 * @param onBack - Back to the list inside the area.
 */
export function OrderDetailView({
  scope,
  orderNumber,
  locale,
  texts,
  backHref,
  onBack,
  canManage = false,
  canPrepareRefund = false,
  canSellPos = false,
  email = '',
}: Readonly<{
  scope: OrderScope;
  orderNumber: string;
  locale: Locale;
  texts: OrderTexts;
  backHref: string;
  onBack: () => void;
  /** Whether the account holds `orders:manage`: the panel then shows the fulfillment (FC 068). */
  canManage?: boolean;
  /** Whether the account also holds `returns:prepare`: it may prepare a review's refund (FC 086). */
  canPrepareRefund?: boolean;
  /** Whether the account holds `pos:sell`: it may print a counter sale's receipt again (FC 145). */
  canSellPos?: boolean;
  /** The account's e-mail, offered for its invoices (FC 077). */
  email?: string;
}>) {
  const { account } = texts;
  const [load, setLoad] = useState<Load<OrderDetail>>({ kind: 'loading' });
  // A step that applied asks for the order again, so its status and its parcel are the new ones.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    // A re-read after a step keeps the order on screen (and the panel's confirmation with it).
    if (reload === 0) setLoad({ kind: 'loading' });
    void readOrder(scope, orderNumber).then((result) => {
      if (!live) return;
      setLoad(
        result.ok
          ? { kind: 'ready', data: result.data }
          : { kind: 'failed', reason: result.reason }
      );
    });
    return () => {
      live = false;
    };
  }, [scope, orderNumber, reload]);

  return (
    <section className="flex flex-col gap-4">
      <InAreaLink
        href={backHref}
        onNavigate={onBack}
        className="tap-target self-start underline underline-offset-4"
      >
        {account.orders.back}
      </InAreaLink>
      <h2 className="text-2xl font-semibold">
        {fill(account.orders.detailTitle, { number: orderNumber })}
      </h2>
      {load.kind === 'loading' && (
        <output className="block">{account.orders.loading}</output>
      )}
      {load.kind === 'failed' && (
        // FC 062 T2.1: an order that is not the buyer's reads exactly like one that does not exist.
        <FormAlert
          text={failureText(
            account,
            load.reason === 'DATA_DOMAIN_FORBIDDEN' ? 'not_found' : load.reason
          )}
        />
      )}
      {load.kind === 'ready' && (
        <OrderFacts order={load.data} locale={locale} texts={texts} />
      )}
      {load.kind === 'ready' &&
        scope === 'admin' &&
        canSellPos &&
        load.data.channel === 'pos' && (
          <PosReceipt texts={account.pos} orderNumber={orderNumber} reprint />
        )}
      {load.kind === 'ready' && scope === 'account' && (
        <OrderReorder
          order={load.data}
          texts={account.orders.reorder}
          locale={locale}
        />
      )}
      {load.kind === 'ready' && scope === 'account' && (
        <OrderReturnRequest
          order={load.data}
          texts={account.returnRequest}
          locale={locale}
          exampleLabel={account.exampleLabel}
          onDone={() => setReload((count) => count + 1)}
        />
      )}
      {load.kind === 'ready' && scope === 'account' && (
        <OrderInvoiceRequest
          order={load.data}
          texts={account.fiscal}
          exampleLabel={account.exampleLabel}
          email={email}
        />
      )}
      {load.kind === 'ready' && scope === 'account' && (
        <OrderCancelAction
          order={load.data}
          texts={account.orders.cancel}
          onDone={() => setReload((count) => count + 1)}
        />
      )}
      {load.kind === 'ready' && canManage && (
        <OrderReviewResolution
          order={load.data}
          texts={account.fulfillment}
          exampleLabel={account.exampleLabel}
          canPrepareRefund={canPrepareRefund}
          onDone={() => setReload((count) => count + 1)}
        />
      )}
      {load.kind === 'ready' && canManage && (
        <OrderFulfillment
          order={load.data}
          texts={account.fulfillment}
          statuses={account.statuses}
          exampleLabel={account.exampleLabel}
          onDone={() => setReload((count) => count + 1)}
        />
      )}
    </section>
  );
}
