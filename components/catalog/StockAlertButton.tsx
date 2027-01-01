'use client';

import { BellRing } from 'lucide-react';
import type { Locale, Messages } from '@/app/i18n';
import { EngagementButton } from './EngagementButton';

/** The bell, which fills in when the alert is on. */
function BellIcon({ on }: Readonly<{ on: boolean }>) {
  return (
    <BellRing
      aria-hidden="true"
      size={20}
      fill={on ? 'currentColor' : 'none'}
    />
  );
}

/** Props of {@link StockAlertButton}. */
interface StockAlertButtonProps {
  /** The product, which is out of stock. */
  slug: string;
  /** The page of the product, or that of its family with it chosen (FC 148). */
  productPath: string;
  /** Language of the page. */
  locale: Locale;
  /** `catalog.product` texts. */
  texts: Messages['catalog']['product'];
}

/**
 * «Avísame cuando vuelva» on the page of a product that is out of stock (FC 093 F2). Only accounts
 * can ask: a visitor is taken to sign in or sign up, and the alert is saved when they come back.
 * Once on, it says in words that one e-mail will arrive, the promise of the alert.
 */
export function StockAlertButton({
  slug,
  productPath,
  locale,
  texts,
}: Readonly<StockAlertButtonProps>) {
  return (
    <div className="mt-6">
      <EngagementButton
        list="stock-alerts"
        action="stock-alert"
        slug={slug}
        productPath={productPath}
        locale={locale}
        showText
        labels={{
          off: texts.alertAsk,
          on: texts.alertActive,
          confirmed: texts.alertConfirmed,
          full: texts.alertFull,
          error: texts.engagementError,
        }}
        icon={BellIcon}
      />
    </div>
  );
}
