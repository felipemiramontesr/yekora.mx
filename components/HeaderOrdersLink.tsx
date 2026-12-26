'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { MouseEvent } from 'react';
import type { Messages } from '@/app/i18n';
import { navigateAccount } from '@/lib/account/scrollManager';

/**
 * The click of a link to the account area. Inside the area it changes the view without reloading
 * it, the same way as the area's own links (FC 103 T1.1): never a synthetic popstate, which the
 * area would take for Back. Anywhere else, or with a modifier key, it is an ordinary navigation.
 *
 * @param area - Path of the account area in the language of the page.
 * @returns What to do with a click on a link to `href`.
 */
export function useAreaFollow(area: string) {
  const inArea = usePathname()?.startsWith(area) ?? false;
  return (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    const modified =
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey;
    if (!inArea || modified) return;
    event.preventDefault();
    navigateAccount(href);
  };
}

/**
 * «Devoluciones y pedidos» in the bar from `lg` up (FC 134 T1.2), in two lines like the big stores.
 * It is the same for a visitor and for a session, so nothing moves when the session is confirmed:
 * a visitor signs in there and lands on the same panel. Below `lg` the account menu carries it.
 *
 * @param area - Path of the account area, whose first view is the panel of orders and returns.
 * @param messages - `header.ordersLink` texts.
 */
export function HeaderOrdersLink({
  area,
  messages,
}: Readonly<{ area: string; messages: Messages['header']['ordersLink'] }>) {
  const follow = useAreaFollow(area);
  return (
    <Link
      href={area}
      prefetch={false}
      onClick={(event) => follow(event, area)}
      className="tap-target hidden shrink-0 flex-col !items-start justify-center leading-tight lg:inline-flex"
    >
      <span className="text-xs text-marfil/80">{messages.returns}</span>{' '}
      <span className="text-sm font-semibold">{messages.orders}</span>
    </Link>
  );
}
