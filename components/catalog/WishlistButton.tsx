'use client';

import { Heart } from 'lucide-react';
import type { Locale, Messages } from '@/app/i18n';
import { EngagementButton } from './EngagementButton';

/** The heart, which fills in when the product is saved. */
function HeartIcon({ on }: Readonly<{ on: boolean }>) {
  return (
    <Heart
      aria-hidden="true"
      size={22}
      className="text-petroleo"
      fill={on ? 'currentColor' : 'none'}
    />
  );
}

/** Props of {@link WishlistButton}. */
interface WishlistButtonProps {
  /** The product. */
  slug: string;
  /** The page of the product (`/catalogo/<slug>/`, `/en/catalog/<slug>/`). */
  productPath: string;
  /** Language of the page. */
  locale: Locale;
  /** `catalog.product` texts. */
  texts: Messages['catalog']['product'];
  /** Extra classes (the heart's place on a card). */
  className?: string;
}

/**
 * The heart of the wishlist, on a card and on the product page (FC 093 F2): 44×44 px, pressed when
 * the product is saved. A visitor is taken to sign in or sign up and the product is saved when they
 * come back.
 */
export function WishlistButton({
  slug,
  productPath,
  locale,
  texts,
  className,
}: Readonly<WishlistButtonProps>) {
  return (
    <EngagementButton
      list="wishlist"
      action="wishlist"
      slug={slug}
      productPath={productPath}
      locale={locale}
      showText={false}
      className={className}
      labels={{
        off: texts.saveWish,
        on: texts.removeWish,
        full: texts.wishFull,
        error: texts.engagementError,
      }}
      icon={HeartIcon}
    />
  );
}
