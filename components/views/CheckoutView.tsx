import { CircleCheck, CircleX, CreditCard } from 'lucide-react';
import { getMessages, type Locale } from '@/app/i18n';
import { routeFor } from '@/lib/routes';
import { PageTrail } from '../PageTrail';
import { CheckoutForm } from '../checkout/CheckoutForm';
import { OrderStatus } from '../checkout/OrderStatus';

/**
 * Checkout page body, shared by `/checkout/` and `/en/checkout/`. The cart lives in the
 * visitor's browser, so the prerendered page carries the heading and the empty state, and
 * hydrates with the stored cart.
 *
 * @param locale - Language of the page.
 */
export function CheckoutView({ locale }: Readonly<{ locale: Locale }>) {
  const { checkout, cart, catalog, breadcrumbs } = getMessages(locale);
  return (
    <div className="mx-auto max-w-adaptive px-4 py-16">
      <PageTrail
        locale={locale}
        steps={[
          { label: breadcrumbs.cart, href: routeFor('cart', locale) },
          { label: breadcrumbs.checkout },
        ]}
      />
      <h1 className="mt-4 flex items-center gap-3 text-4xl font-semibold">
        <CreditCard
          aria-hidden="true"
          focusable="false"
          size={32}
          className="shrink-0"
        />
        {checkout.title}
      </h1>
      <p className="mt-3 text-petroleo/80">{checkout.intro}</p>
      <div className="mt-8">
        <CheckoutForm
          locale={locale}
          messages={checkout}
          cartMessages={cart}
          priceMessages={catalog.price}
        />
      </div>
    </div>
  );
}

/**
 * Body of the return pages: `/checkout/exito/` and `/en/checkout/success/` after paying,
 * `/checkout/cancelado/` and `/en/checkout/cancel/` after leaving the processor's page.
 *
 * @param locale - Language of the page.
 * @param variant - Which return.
 */
export function CheckoutReturnView({
  locale,
  variant,
}: Readonly<{ locale: Locale; variant: 'success' | 'cancel' }>) {
  const { checkout } = getMessages(locale);
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="flex items-center gap-3 text-4xl font-semibold">
        {variant === 'success' ? (
          <CircleCheck
            aria-hidden="true"
            focusable="false"
            size={32}
            className="shrink-0"
          />
        ) : (
          <CircleX
            aria-hidden="true"
            focusable="false"
            size={32}
            className="shrink-0"
          />
        )}
        {checkout.return[variant].title}
      </h1>
      <div className="mt-8">
        <OrderStatus locale={locale} variant={variant} messages={checkout} />
      </div>
    </div>
  );
}
