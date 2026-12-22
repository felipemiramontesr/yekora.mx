'use client';

import { MapPin } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { firstNameOf } from '@/lib/account/sessionHint';
import { MEXICAN_STATES } from '@/lib/cart/mxStates';
import { stateOfPostalCode } from '@/lib/cart/postalRanges';
import { fill } from '@/lib/catalog/format';
import { abbreviationOf } from '@/lib/delivery/stateAbbreviations';
import { DeliveryLocationModal } from './DeliveryLocationModal';
import { useHeaderAccount } from './useHeaderAccount';

/** What the second line shows for a postal code, and how it is read aloud. */
function describe(
  postalCode: string,
  locale: Locale
): { shown: string; spoken: string } {
  const code = stateOfPostalCode(postalCode);
  const state = MEXICAN_STATES.find((entry) => entry.code === code);
  const named = state
    ? {
        shown: abbreviationOf(state.code),
        spoken: state[locale === 'en' ? 'en' : 'es'],
      }
    : null;
  return {
    shown: [named?.shown, postalCode].filter(Boolean).join(' '),
    spoken: [named?.spoken, postalCode].filter(Boolean).join(' '),
  };
}

/** Classes shared by the button and the link: the same box, so nothing jumps between them. */
const BOX =
  'tap-target h-11 w-full justify-start gap-1.5 text-left md:w-36 lg:w-44';

/** The two lines of the indicator: who it delivers to, and where (or a placeholder meanwhile). */
function Lines({
  heading,
  children,
}: Readonly<{ heading: string; children: ReactNode }>) {
  return (
    <>
      <MapPin aria-hidden="true" size={20} className="shrink-0 text-ocre" />
      <span className="flex min-w-0 flex-1 items-baseline gap-1 md:flex-col md:items-start md:gap-0">
        <span className="min-w-0 truncate text-xs text-marfil/80 md:max-w-full">
          {heading}
        </span>
        <span aria-hidden="true" className="text-marfil/60 md:hidden">
          ·
        </span>
        {children}
      </span>
    </>
  );
}

/** The grey bar that holds the place of the second line while the account is confirmed. */
function Placeholder() {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-4 w-16 shrink-0 rounded bg-marfil/20"
    />
  );
}

/**
 * Where the store delivers, in the header, for a signed-in account only (FC 047, FC 078, FC 122
 * T1.1): two lines from `md` and a thin strip of one line on a phone.
 *
 * - An account with a default delivery address shows its state and postal code, as `GET
 *   /v1/account/me` hands it back; it is never kept in the browser (FC 047 T2.3). The button opens
 *   «Where do we deliver?» to pick another saved address.
 * - An account with no address gets a link to the page where the addresses are kept.
 * - A visitor without a session sees nothing: no postal code is asked, the browser's position is
 *   never requested and no geocoding service is called (FC 122 T2.1). The box carries
 *   `data-session-only`, so the stylesheet hides it before the first paint unless the document is
 *   marked as holding a session (FC 053): no empty strip on a phone and nothing jumps.
 *
 * @param accountHref - Where the delivery addresses are kept, in the page's language.
 * @param locale - Language of the page, for the full name of a state.
 * @param messages - `header.delivery` texts.
 */
export function DeliveryIndicator({
  accountHref,
  locale,
  messages,
}: Readonly<{
  accountHref: string;
  locale: Locale;
  messages: Messages['header']['delivery'];
}>) {
  const { firstName, user } = useHeaderAccount();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => setMounted(true), []);

  // Mounted with no hint and no account: a visitor, for whom the header shows no place at all.
  if (mounted && firstName === null && user === null) return null;

  const name = user ? firstNameOf(user.fullName) : firstName;
  const heading = name ? fill(messages.toName, { name }) : messages.label;
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  let content: ReactNode;
  if (user !== null && user.postalCode === null) {
    content = (
      <Link href={accountHref} className={BOX}>
        <Lines heading={heading}>
          <span className="shrink-0 whitespace-nowrap text-sm font-semibold">
            {messages.addAddress}
          </span>
        </Lines>
      </Link>
    );
  } else {
    // Prerendered, or a hint whose account is being confirmed: the box is held, with nothing to read.
    const known = user?.postalCode ? describe(user.postalCode, locale) : null;
    content = (
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        disabled={known === null}
        onClick={() => setOpen(true)}
        className={BOX}
      >
        <Lines heading={heading}>
          {known ? (
            <span className="shrink-0 whitespace-nowrap text-sm font-semibold">
              <span aria-hidden="true">{known.shown}</span>
              <span className="sr-only">{known.spoken}</span>
            </span>
          ) : (
            <Placeholder />
          )}
        </Lines>
      </button>
    );
  }

  return (
    // FC 078: on a phone, a thin strip of its own under the bar.
    <div
      data-session-only
      className="order-5 w-full border-t border-marfil/15 md:order-2 md:w-auto md:border-0"
    >
      {content}
      {open && (
        <DeliveryLocationModal
          texts={messages}
          accountHref={accountHref}
          onClose={close}
        />
      )}
    </div>
  );
}
