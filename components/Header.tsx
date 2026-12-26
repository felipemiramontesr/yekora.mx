import Link from 'next/link';
import type { Messages } from '@/app/i18n';
import { disciplines, type Locale } from '@/lib/i18n/localeSet';
import { accountPath } from '@/lib/account/accountPaths';
import { disciplinePath, routeFor, searchIndexPath } from '@/lib/routes';
import { AccountMenu } from './AccountMenu';
import { CartButton } from './cart/CartButton';
import { DeliveryIndicator } from './DeliveryIndicator';
import { HeaderOrdersLink } from './HeaderOrdersLink';
import { LanguageSwitcher } from './LanguageSwitcher';
import { SearchCombobox } from './SearchCombobox';

/** Props of {@link Header}. */
interface HeaderProps {
  /** Language of the page; picks the localized links. */
  locale: Locale;
  /** Full dictionary of that language. */
  messages: Messages;
}

/**
 * The strip of disciplines under the bar (FC 047 T2.1): each one leads to its own page (FC 091
 * F2, Enmienda 3), where its products are listed. On a phone it scrolls sideways and fades at its edge, so nothing is
 * hidden and nothing wraps onto a second line. From `xl` up the language closes the strip, its right
 * edge under the one of the magnifier of the search (FC 134 T1.4): the 21rem it leaves are the 20rem
 * of the group at the right of the bar and the gap before it. It is beside the disciplines, never
 * inside their `<nav>`.
 */
function DisciplineBar({ locale, messages }: Readonly<HeaderProps>) {
  return (
    <div className="bg-petroleo text-marfil">
      <div className="mx-auto flex max-w-adaptive items-center justify-between gap-4 px-4">
        <nav
          aria-label={messages.header.disciplinesLabel}
          className="min-w-0 flex-1"
        >
          <ul className="flex gap-1 overflow-x-auto text-sm [mask-image:linear-gradient(to_right,black_90%,transparent)] [scrollbar-width:none] md:[mask-image:none]">
            {disciplines.map((discipline) => (
              <li key={discipline} className="shrink-0">
                <Link
                  href={disciplinePath(discipline, locale)}
                  className="tap-target px-3 underline-offset-4 hover:underline"
                >
                  {messages.disciplines[discipline]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="hidden shrink-0 xl:mr-[21rem] xl:block">
          <LanguageSwitcher
            locale={locale}
            messages={messages.languageSwitcher}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Site header (FC 047), laid out like the big stores and dressed as Yekora: from left to right the
 * logo, where we deliver (FC 078: a button of two lines), the product search, the account
 * menu, the orders and returns (from `lg` up, FC 134) and the cart; under the bar, the strip of
 * disciplines, which the language closes from `xl` up (below it, the language is in the account
 * menu). From `xl` up those last three share a group of a fixed width, so the search ends at the
 * same place for a visitor and for a session, whatever their name. On a
 * phone the bar becomes rows: logo, account and cart; the search at full width; the delivery strip.
 * No hamburger: everything a person needs has a place in view. The bar stays on screen while the
 * page scrolls; the strip of disciplines does not, so it never eats the height of a phone.
 * Every target is at least 44 px (FC 003 gate), and internal links use `next/link` (FC 043 T2.3).
 */
export function Header({ locale, messages }: Readonly<HeaderProps>) {
  return (
    <>
      <header className="sticky top-0 z-40 bg-petroleo text-marfil">
        <div className="mx-auto flex max-w-adaptive flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 md:flex-nowrap md:gap-x-3 lg:gap-x-4">
          <Link
            href={routeFor('home', locale)}
            aria-label={messages.brand.homeLink}
            className="tap-target order-1 mr-auto shrink-0 gap-3 md:mr-0"
          >
            {/* Horizontal lockup from the client's individual elements; the name is never retyped.
                The link's aria-label names it, so the images are decorative. */}
            <img
              src="/brand/elements/YEKORA_01_ISOTIPO_MARFIL.svg"
              alt=""
              width={28}
              height={32}
            />
            <img
              src="/brand/elements/YEKORA_02_NOMBRE_MARFIL.svg"
              alt=""
              width={101}
              height={18}
            />
          </Link>
          {/* FC 122: the indicator brings its own strip, only for a signed-in account. */}
          <DeliveryIndicator
            accountHref={accountPath(routeFor('account', locale), {
              tab: 'profile',
              orderNumber: null,
            })}
            locale={locale}
            messages={messages.header.delivery}
          />
          <div className="order-4 w-full md:order-3 md:w-auto md:min-w-0 md:flex-1">
            {/* FC 052 T2.5, FC 078: from `md` the search takes 85 % of its cell, centred, so the
                elements of the bar breathe; on a phone it keeps its own full row. FC 134: from `xl` it
                takes the whole cell, so its magnifier ends where the language of the strip does. */}
            <div className="md:mx-auto md:w-[85%] xl:mx-0 xl:w-full">
              <SearchCombobox
                locale={locale}
                action={routeFor('catalog', locale)}
                indexUrl={searchIndexPath(locale)}
                messages={messages.header.search}
              />
            </div>
          </div>
          <div className="order-2 flex shrink-0 items-center gap-x-3 md:order-4 lg:gap-x-4 xl:w-[20rem] xl:justify-end">
            <AccountMenu
              locale={locale}
              area={routeFor('account', locale)}
              messages={messages.header}
              dashboard={messages.account.dashboard}
              languageMessages={messages.languageSwitcher}
            />
            <HeaderOrdersLink
              area={routeFor('account', locale)}
              messages={messages.header.ordersLink}
            />
            <CartButton
              locale={locale}
              messages={messages.cart}
              priceMessages={messages.catalog.price}
            />
          </div>
        </div>
      </header>
      <DisciplineBar locale={locale} messages={messages} />
    </>
  );
}
