import { Backpack } from 'lucide-react';
import { getMessages, type Locale } from '@/app/i18n';
import { CartContents } from '../cart/CartContents';
import { PageTrail } from '../PageTrail';

/**
 * Cart page body, shared by `/carrito/` and `/en/cart/`. The content lives in the visitor's
 * browser, so the prerendered page carries the heading and an empty cart, and hydrates with the
 * stored one.
 *
 * @param locale - Language of the page.
 */
export function CartView({ locale }: Readonly<{ locale: Locale }>) {
  const { cart, catalog, breadcrumbs } = getMessages(locale);
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      <PageTrail locale={locale} steps={[{ label: breadcrumbs.cart }]} />
      <h1 className="mt-4 flex items-center gap-3 text-4xl font-semibold">
        <Backpack
          aria-hidden="true"
          focusable="false"
          size={32}
          className="shrink-0"
        />
        {cart.title}
      </h1>
      <div className="mt-8">
        <CartContents
          locale={locale}
          messages={cart}
          priceMessages={catalog.price}
        />
      </div>
    </div>
  );
}
