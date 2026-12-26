'use client';

import {
  ChevronDown,
  LogOut,
  MonitorSmartphone,
  UserRound,
} from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { accountPath } from '@/lib/account/accountPaths';
import { signOutFromHeader } from '@/lib/account/headerSession';
import { isOwner, sectionsOf } from '@/lib/account/sections';
import { forgetDevice } from '@/lib/api/accountClient';
import { fill } from '@/lib/catalog/format';
import { useAreaFollow } from './HeaderOrdersLink';
import { LanguageSwitcher } from './LanguageSwitcher';
import { MenuDisclosure } from './MenuDisclosure';
import { useHeaderAccount } from './useHeaderAccount';
import { Button } from './ui/Button';

/** The classes of a link or button row of the menu. */
const ROW =
  'tap-target w-full justify-start gap-3 rounded-md px-3 text-left hover:bg-marfil/10';

/** The row of the page the person is on. */
const CURRENT =
  'aria-[current=page]:border-l-[3px] aria-[current=page]:border-ocre aria-[current=page]:bg-ocre/15';

/** The actions of the menu, at the left like its rows: `!` wins over the centring of the button. */
const ACTION = 'w-full !justify-start text-left';

/**
 * The account menu of the header (FC 047 T1.1, T2.4), for everybody: the one place of the account
 * and of the language. Prerendered, it is the signed-out state for all, and it opens without
 * JavaScript, since it is a native `<details>`. A person without a session finds «Entrar»,
 * «Crear cuenta» and the language; once the browser's hint of a first name is confirmed by the API
 * it holds the greeting, every section of «Mi cuenta» the account may open (the same rule as the
 * area itself, lib/account/sections), the language, «Olvidar este dispositivo» and «Salir».
 * From `xl` up the trigger shows the greeting and «Mi cuenta», like the big stores do; below, only
 * the icon, with the same words read by assistive technology. From `xl` up the language is in the
 * strip of disciplines, so its row here is not drawn (FC 133 T1.3, FC 134 T1.5).
 *
 * «Devoluciones y pedidos» comes first, with or without a session, while the bar has no room for it
 * (below `lg`); from there up it is in the bar and never twice (FC 134 T1.3).
 *
 * @param locale - Language of the page.
 * @param area - Path of the account area in that language.
 * @param messages - `header` texts.
 * @param dashboard - `account.dashboard` texts: the names of the sections and of the device actions.
 * @param languageMessages - `languageSwitcher` texts.
 */
export function AccountMenu({
  locale,
  area,
  messages,
  dashboard,
  languageMessages,
}: Readonly<{
  locale: Locale;
  area: string;
  messages: Messages['header'];
  dashboard: Messages['account']['dashboard'];
  languageMessages: Messages['languageSwitcher'];
}>) {
  const { firstName, user } = useHeaderAccount();
  const pathname = usePathname();
  const [busy, setBusy] = useState<'leaving' | 'forgetting' | null>(null);
  const [note, setNote] = useState('');
  const menu = messages.accountMenu;
  const signedIn = firstName !== null;
  // The orders have their own entry, first of all and only while the bar does not show it.
  const sections = user
    ? sectionsOf(user).filter((section) => section !== 'orders')
    : [];

  // The sections of the area are paths the area routes by itself (Apache serves it for each of
  // them; the static export has no page per path), so they are plain anchors. Inside the area a
  // click changes the view without reloading it, the same way as the area's own links (FC 103
  // T1.1); anywhere else, or with a modifier key, it is an ordinary navigation.
  const follow = useAreaFollow(area);
  const ordersLink = (
    <a
      href={area}
      aria-current={signedIn && pathname === area ? 'page' : undefined}
      onClick={(event) => follow(event, area)}
      className={`${ROW} ${CURRENT}`}
    >
      {`${messages.ordersLink.returns} ${messages.ordersLink.orders}`}
    </a>
  );

  async function leave() {
    setBusy('leaving');
    await signOutFromHeader();
    setBusy(null);
  }

  async function forget() {
    setBusy('forgetting');
    const result = await forgetDevice();
    setBusy(null);
    setNote(result.ok ? dashboard.deviceForgotten : menu.deviceFailed);
  }

  return (
    <MenuDisclosure className="relative shrink-0">
      <summary className="tap-target cursor-pointer list-none justify-center gap-2">
        <UserRound aria-hidden="true" size={24} />
        {/* The name of the control is this text itself, so what is seen and what is announced are
            always the same words (WCAG 2.5.3, which axe checks). Below xl it is visually hidden
            but still read, so only the icon shows on a phone. */}
        <span className="flex flex-col text-left leading-tight max-xl:sr-only">
          <span
            data-visitor={signedIn ? undefined : ''}
            className="max-w-[9rem] truncate text-xs text-marfil/80 xl:max-w-[8rem]"
          >
            {signedIn ? fill(menu.greeting, { name: firstName }) : menu.enter}
          </span>
          <span className="flex items-center gap-1 text-sm font-semibold">
            {messages.account}
            <ChevronDown aria-hidden="true" size={14} />
          </span>
        </span>
      </summary>
      {/* FC 121 T1.2: on a phone the bag (44 px tap target + 12 px gap) follows this menu, so the
          panel aligns with the bar's right edge instead; at 320 px it no longer leaves the screen. */}
      <div className="absolute right-0 z-50 mt-3 flex w-64 flex-col gap-1 rounded-lg border border-marfil/10 bg-petroleo p-2 text-sm shadow-lg max-md:-right-14">
        {signedIn ? (
          <>
            <p className="flex items-center gap-2 px-3 py-2 font-semibold">
              <span className="truncate">{user?.fullName ?? firstName}</span>
              {user && isOwner(user) && (
                <span className="rounded-full border border-ocre px-2 text-xs font-normal">
                  {dashboard.ownerBadge}
                </span>
              )}
            </p>
            <nav aria-label={messages.account}>
              <ul className="flex flex-col">
                <li className="lg:hidden">{ordersLink}</li>
                {sections.map((section) => {
                  const href = accountPath(area, {
                    tab: section,
                    orderNumber: null,
                  });
                  return (
                    <li key={section}>
                      <a
                        href={href}
                        aria-current={pathname === href ? 'page' : undefined}
                        onClick={(event) => follow(event, href)}
                        className={`${ROW} ${CURRENT}`}
                      >
                        {dashboard[section]}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </>
        ) : (
          <div className="flex flex-col gap-1">
            <div className="lg:hidden">{ordersLink}</div>
            <a
              href={area}
              onClick={(event) => follow(event, area)}
              className="tap-target justify-center rounded-md bg-marfil px-3 font-semibold text-petroleo"
            >
              {menu.enter}
            </a>
            <a
              href={`${area}?action=register`}
              onClick={(event) => follow(event, `${area}?action=register`)}
              className={`${ROW} justify-center`}
            >
              {menu.createAccount}
            </a>
          </div>
        )}
        <div className="mt-1 flex items-center justify-between gap-3 border-t border-marfil/15 px-3 pt-3 xl:hidden">
          <span>{menu.language}</span>
          <LanguageSwitcher locale={locale} messages={languageMessages} />
        </div>
        {signedIn && (
          <div className="mt-1 flex flex-col gap-1 border-t border-marfil/15 pt-2">
            <Button
              type="button"
              disabled={busy !== null}
              onClick={() => void forget()}
              variant="onDark"
              size="sm"
              icon={MonitorSmartphone}
              className={ACTION}
            >
              {busy === 'forgetting'
                ? dashboard.forgettingDevice
                : dashboard.forgetDevice}
            </Button>
            <Button
              type="button"
              disabled={busy !== null}
              onClick={() => void leave()}
              variant="onDark"
              size="sm"
              icon={LogOut}
              className={ACTION}
            >
              {busy === 'leaving' ? dashboard.signingOut : messages.signOut}
            </Button>
            {/* <output> carries the status role natively: the note is announced when it appears. */}
            <output className="block px-3 text-xs text-marfil/90">
              {note}
            </output>
          </div>
        )}
      </div>
    </MenuDisclosure>
  );
}
