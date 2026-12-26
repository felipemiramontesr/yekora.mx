import Link from 'next/link';
import type { Messages } from '@/app/i18n';
import { disciplines, type Locale } from '@/lib/i18n/localeSet';
import { routeFor } from '@/lib/routes';
import { isOfficialSocialUrl, SOCIAL_PROFILES } from '@/lib/social';

/** Props of {@link Footer}. */
interface FooterProps {
  /** Language of the page; picks the localized links. */
  locale: Locale;
  /** Full dictionary of that language. */
  messages: Messages;
}

/**
 * Site footer: brand lockup and promise, the social profiles of the store (plain links that open in
 * a new tab, FC 112), the disciplines (each one leads to its products), About and the legal pages (privacy, cookies, terms, shipping and returns) in the current language. The
 * language switch is never here: it lives in the strip of disciplines and, below `xl` (FC 134), in the
 * account menu (FC 133).
 */
export function Footer({ locale, messages }: Readonly<FooterProps>) {
  const { footer } = messages;
  const legal = [
    { href: routeFor('privacy', locale), label: footer.privacy },
    { href: routeFor('cookies', locale), label: footer.cookies },
    { href: routeFor('terms', locale), label: footer.terms },
    { href: routeFor('shipping', locale), label: footer.shipping },
  ];
  // An address that is not official never becomes a link (FC 112 T0.2).
  const profiles = SOCIAL_PROFILES.filter(({ network, url }) =>
    isOfficialSocialUrl(network, url)
  );
  return (
    <footer className="bg-petroleo text-marfil">
      <div className="mx-auto grid max-w-adaptive gap-10 px-4 py-14 md:grid-cols-4">
        <div className="flex flex-col gap-4">
          {/* The lockup of the header (FC 078 T2.2): isotype and name, with no descriptor. */}
          <div className="flex items-center gap-4">
            <img
              src="/brand/elements/YEKORA_01_ISOTIPO_MARFIL.svg"
              alt={messages.brand.logoAlt}
              width={49}
              height={56}
            />
            <img
              src="/brand/elements/YEKORA_02_NOMBRE_MARFIL.svg"
              alt=""
              width={123}
              height={22}
            />
          </div>
          <p className="text-sm text-marfil/90">{footer.tagline}</p>
          <nav aria-label={footer.socialTitle}>
            <h2 className="text-sm font-semibold inline-block border-b-2 border-ocre pb-1 uppercase tracking-widest">
              {footer.socialTitle}
            </h2>
            <ul className="mt-2 flex flex-wrap gap-x-6 text-sm">
              {profiles.map(({ network, url }) => (
                <li key={network}>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={footer.social[network].label}
                    className="tap-target underline-offset-4 hover:underline"
                  >
                    {footer.social[network].name}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <nav aria-label={footer.disciplinesTitle}>
          <h2 className="text-sm font-semibold inline-block border-b-2 border-ocre pb-1 uppercase tracking-widest">
            {footer.disciplinesTitle}
          </h2>
          <ul className="mt-2 flex flex-col text-sm">
            {disciplines.map((discipline) => (
              <li key={discipline}>
                <Link
                  href={`${routeFor('catalog', locale)}?disciplina=${discipline}`}
                  className="tap-target underline-offset-4 hover:underline"
                >
                  {messages.disciplines[discipline]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div>
          <h2 className="text-sm font-semibold inline-block border-b-2 border-ocre pb-1 uppercase tracking-widest">
            {footer.companyTitle}
          </h2>
          <ul className="mt-2 flex flex-col text-sm">
            <li>
              <Link
                href={routeFor('about', locale)}
                className="tap-target underline-offset-4 hover:underline"
              >
                {messages.header.about}
              </Link>
            </li>
            <li className="text-marfil/90">{footer.mexicanTalent}</li>
          </ul>
        </div>
        <nav aria-label={footer.legalTitle}>
          <h2 className="text-sm font-semibold inline-block border-b-2 border-ocre pb-1 uppercase tracking-widest">
            {footer.legalTitle}
          </h2>
          <ul className="mt-2 flex flex-col text-sm">
            {legal.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="tap-target underline-offset-4 hover:underline"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <p className="border-t border-marfil/15 py-6 text-center text-xs text-marfil/80">
        © {new Date().getFullYear()} {messages.brand.name}. {footer.rights}
      </p>
    </footer>
  );
}
