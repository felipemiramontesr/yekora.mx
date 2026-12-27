'use client';

import Link from 'next/link';
import { Backpack, CreditCard } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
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
  /**
   * Whether the page draws the way to pay, in its bar at the bottom of the screen (FC 137); the
   * panel draws it in its own foot (FC 135).
   */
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
 * totals arrive. The page of the cart draws it in its bar; the panel, in its foot.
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
 * The bar of the page of the cart (FC 137 T1.1 to T1.3): the way to pay, fixed at the bottom of the
 * screen, so neither the quote nor the scroll moves it, and on top of the cookie notice while that
 * is open. It measures itself into `--cart-bar-height`: globals.css keeps that much space at the end
 * of the page and around what takes the focus, so nothing is stuck under it. A window under 500 px
 * high (a phone on its side) keeps it under the summary instead.
 */
function CartCheckoutBar({
  locale,
  messages,
}: Readonly<Pick<CartCheckoutActionProps, 'locale' | 'messages'>>) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = bar.current as HTMLDivElement;
    const { style } = document.documentElement;
    const measure = () =>
      style.setProperty('--cart-bar-height', `${element.offsetHeight}px`);
    measure();
    // The notice of a maintenance window makes it taller. Without the observer, the first size stays.
    const observer =
      typeof globalThis.ResizeObserver === 'function'
        ? new ResizeObserver(measure)
        : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      style.removeProperty('--cart-bar-height');
    };
  }, []);
  return (
    <div
      ref={bar}
      data-cart-checkout-bar
      className="border-t border-petroleo/15 pt-4 [@media(min-height:500px)]:fixed [@media(min-height:500px)]:inset-x-0 [@media(min-height:500px)]:bottom-[var(--cookie-banner-height,0px)] [@media(min-height:500px)]:z-30 [@media(min-height:500px)]:bg-marfil [@media(min-height:500px)]:py-3 [@media(min-height:500px)]:shadow-[0_-2px_8px_rgba(18,52,59,0.08)]"
    >
      <div className="flex flex-col [@media(min-height:500px)]:mx-auto [@media(min-height:500px)]:max-w-3xl [@media(min-height:500px)]:px-4">
        <CartCheckoutAction locale={locale} messages={messages} />
      </div>
    </div>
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
        <CartCheckoutBar locale={locale} messages={messages} />
      )}
    </div>
  );
}
