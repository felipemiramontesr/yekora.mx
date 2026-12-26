'use client';

import Link from 'next/link';
import { Backpack, CreditCard } from 'lucide-react';
import { useId } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { routeFor } from '@/lib/routes';
import { useStoreMaintenance } from '../maintenance/MaintenanceBanner';
import { CartItemRow } from './CartItemRow';
import { CartSummary } from './CartSummary';
import { useCartLines, useCartQuote, useDeliveryState } from './useCart';
import { Button } from '../ui/Button';

/** Props of {@link CartContents}. */
interface CartContentsProps {
  /** Language of the page. */
  locale: Locale;
  /** `cart` texts. */
  messages: Messages['cart'];
  /** `catalog.price` texts. */
  priceMessages: Messages['catalog']['price'];
  /** Whether the way to pay follows the summary; the panel draws it in its own foot (FC 135). */
  showCheckoutAction?: boolean;
}

/** Props of {@link CartCheckoutAction}. */
interface CartCheckoutActionProps {
  /** Language of the page. */
  locale: Locale;
  /** `cart` texts. */
  messages: Messages['cart'];
  /** Called when the buyer follows «Continuar al pago», so a panel around the cart closes. */
  onNavigate?: () => void;
}

/**
 * The way to pay (FC 135 T1.1): «Continuar al pago», or its disabled button with the reason during
 * a maintenance window. Nothing here depends on the quote, so its height never changes when the
 * totals arrive. The page of the cart draws it under the summary; the panel, in its foot.
 */
export function CartCheckoutAction({
  locale,
  messages,
  onNavigate,
}: Readonly<CartCheckoutActionProps>) {
  // FC 099 F2: during a maintenance window the pack stays editable, but the way to pay waits.
  const closed = useStoreMaintenance().active;
  const closedNote = useId();
  if (closed) {
    return (
      <div className="flex flex-col gap-2">
        <Button
          icon={CreditCard}
          type="button"
          disabled
          aria-describedby={closedNote}
          variant="primary"
        >
          {messages.toCheckout}
        </Button>
        <p id={closedNote} className="text-sm">
          {messages.maintenance}
        </p>
      </div>
    );
  }
  return (
    // FC 012: the checkout re-checks stock and shipping itself; outside a window it is always reachable.
    <Link
      href={routeFor('checkout', locale)}
      // FC 062 T2.2 (K-86): client navigation keeps the panel's dialog mounted; close it.
      onClick={onNavigate}
      className="inline-flex min-h-12 items-center justify-center rounded-md bg-petroleo px-6 font-semibold text-marfil"
    >
      {messages.toCheckout}
    </Link>
  );
}

/**
 * The cart itself, shared by the header panel and the `/carrito/` page: the branded empty state
 * (Ω: visible from launch, no "coming soon" notice), or the lines with their live quote and the
 * summary. Mounted only while shown, so a closed panel never asks the API for anything.
 */
export function CartContents({
  locale,
  messages,
  priceMessages,
  showCheckoutAction = true,
}: Readonly<CartContentsProps>) {
  const lines = useCartLines();
  const [stateCode, setStateCode] = useDeliveryState();
  const state = useCartQuote(lines, locale, stateCode);
  if (lines.length === 0) {
    return (
      <div data-cart-empty className="flex flex-col items-start gap-4 py-6">
        <Backpack aria-hidden="true" size={40} className="text-ocre" />
        <p className="text-xl font-semibold">{messages.empty.title}</p>
        <p className="text-petroleo/80">{messages.empty.text}</p>
        <Link
          href={routeFor('catalog', locale)}
          className="inline-flex min-h-11 items-center rounded-md bg-petroleo px-6 font-semibold text-marfil"
        >
          {messages.empty.cta}
        </Link>
      </div>
    );
  }
  const quoted = new Map(state.quote?.items.map((item) => [item.sku, item]));
  return (
    <div className="flex flex-col gap-6">
      <ul>
        {lines.map((line) => (
          <CartItemRow
            key={line.sku}
            locale={locale}
            line={line}
            quoted={quoted.get(line.sku)}
            messages={messages.line}
          />
        ))}
      </ul>
      <CartSummary
        locale={locale}
        state={state}
        stateCode={stateCode}
        onStateChange={setStateCode}
        messages={messages}
        priceMessages={priceMessages}
      />
      {showCheckoutAction && (
        <CartCheckoutAction locale={locale} messages={messages} />
      )}
    </div>
  );
}
