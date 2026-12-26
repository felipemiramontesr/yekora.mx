import { readdirSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { Header } from './Header';

vi.mock('next/navigation', () => ({
  usePathname: () => '/en',
  useRouter: () => ({ push: vi.fn() }),
}));

describe('Header', () => {
  const html = renderToStaticMarkup(
    <Header locale="en" messages={getMessages('en')} />
  );
  const spanish = renderToStaticMarkup(
    <Header locale="es-MX" messages={getMessages('es-MX')} />
  );

  it('uses the client isotype and links home in the current language', () => {
    expect(html).toContain(
      'src="/brand/elements/YEKORA_01_ISOTIPO_MARFIL.svg"'
    );
    expect(html).toContain('src="/brand/elements/YEKORA_02_NOMBRE_MARFIL.svg"');
    expect(html).toMatch(/aria-label="YĒKORA, go to home"[^>]*href="\/en\/"/);
  });

  it('lays the bar out from left to right: logo, search, account, orders and returns, cart; the delivery place is filled in the browser (FC 047 T2.1, FC 055 T2.4)', () => {
    const order = [
      'YĒKORA, go to home',
      'role="search"',
      'My account',
      '&amp; Orders',
      'Open your pack',
    ].map((text) => html.lastIndexOf(text, html.indexOf('</header>')));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('prerenders no invitation and no question about the postal code for a visitor (FC 055 T2.4)', () => {
    for (const markup of [html, spanish]) {
      expect(markup).not.toMatch(/Your ZIP|Tu CP|Agregar CP|Add postal code/);
    }
  });

  it('sends the search to the catalog of the language and loads its index from there', () => {
    expect(html).toContain('action="/en/catalog/"');
    expect(html).toContain('role="combobox"');
    expect(spanish).toContain('action="/catalogo/"');
  });

  it('gives the search 85 % of its cell, centred, from md up, the whole cell from xl up and its whole row on a phone (FC 052 T2.5, FC 134 T1.4)', () => {
    // The cell that holds the search is the one that grows; the search sits inside it at 90 %.
    expect(html).toMatch(
      /<div class="md:mx-auto md:w-\[85%\] xl:mx-0 xl:w-full">[\s\S]*?role="search"/
    );
    expect(html).not.toMatch(/<form[^>]*class="[^"]*w-\[90%\]/);
  });

  it('puts the disciplines in a strip under the bar, each leading to its page (FC 091 F2)', () => {
    for (const slug of [
      'senderismo',
      'montana',
      'escalada',
      'canonismo',
      'trail-running',
      'campismo',
      'preparacionismo',
    ]) {
      expect(html).toContain(`href="/en/discipline/${slug}/"`);
      expect(spanish).toContain(`href="/disciplina/${slug}/"`);
    }
    expect(html).toContain('Mountaineering');
    expect(spanish).toContain('Cañonismo');
    expect(html.indexOf('role="search"')).toBeLessThan(
      html.indexOf('/en/discipline/senderismo/')
    );
  });

  it('has no «Catalog» or «About» link, no hamburger, and the only language of the bar is inside the account menu', () => {
    const bar = html.slice(0, html.indexOf('</header>'));
    expect(bar).not.toMatch(/>Catalog</);
    expect(bar).not.toMatch(/>About</);
    expect(html).not.toContain('href="/en/about/"');
    expect(bar).not.toContain('>Menu<');
    // The language lives inside the account menu, which is the only <details> of the bar.
    expect(bar.match(/<details/g)).toHaveLength(1);
    expect(bar.indexOf('<details')).toBeLessThan(
      bar.indexOf('aria-label="EN, English"')
    );
  });

  it('closes the strip with the language from xl up, under the magnifier, beside the disciplines and outside their nav (FC 133 T1.2, FC 134 T1.4)', () => {
    const strip = html.slice(html.indexOf('</header>'));
    const disciplines = strip.indexOf('aria-label="Disciplines"');
    const end = strip.indexOf('</nav>');
    const language = strip.indexOf('aria-label="Language"');
    expect(disciplines).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(disciplines);
    expect(language).toBeGreaterThan(end);
    expect(strip.slice(end, language)).toContain(
      'class="hidden shrink-0 xl:mr-[21rem] xl:block"'
    );
    // The group at the right of the bar has the width the strip leaves, less the gap before it.
    const bar = html.slice(0, html.indexOf('</header>'));
    expect(bar).toContain('xl:w-[20rem] xl:justify-end');
    // Below xl the row of the account menu is the one drawn, never both.
    expect(bar).toMatch(/xl:hidden"><span>Language<\/span><nav/);
  });
});

/**
 * Every `<a` left in the site's components, by file, with the reason it is not a `next/link`
 * (FC 043 T2.3). A new plain anchor fails here until it is moved to `Link` or listed with its reason.
 */
const PLAIN_ANCHORS: Record<string, { count: number; reason: string }> = {
  'app/global-not-found.tsx': {
    count: 1,
    reason: 'standalone document outside both root layouts',
  },
  'components/LanguageSwitcher.tsx': {
    count: 1,
    reason: 'each language has its own root layout: another document',
  },
  'components/LocaleSuggestionBanner.tsx': {
    count: 1,
    reason:
      'the offer leads to the home page of the other language: another document',
  },
  'components/cart/CartButton.tsx': {
    count: 1,
    reason:
      'its click opens the cart drawer; the href is the no-script fallback',
  },
  'components/checkout/CheckoutForm.tsx': {
    count: 3,
    reason:
      'legal texts open in a new tab (target="_blank"), the one of the simplified notice too (FC 082)',
  },
  'components/AccountMenu.tsx': {
    count: 4,
    reason:
      'the sections of the account area are paths it routes itself (no page per path in the export); inside the area a click changes the view without a reload',
  },
  'components/account/BuyerReturnsList.tsx': {
    count: 1,
    reason:
      'the order of each return (FC 134), a path of the area, opened without a reload like the list of orders',
  },
  'components/account/catalog/CatalogConsole.tsx': {
    count: 1,
    reason:
      'the cards of the centre of the catalog (FC 078): each one a section of the area, same in-area router',
  },
  'components/account/AccountApp.tsx': {
    count: 1,
    reason:
      'the links to «Datos para factura», «Seguridad» and «Privacidad» (FC 077, FC 079, FC 080): their own paths (Apache fallback, no export), changed without a reload',
  },
  'components/account/AccountPrivacy.tsx': {
    count: 1,
    reason:
      'the links to where each datum is corrected (FC 080): inside the area, changed without a reload',
  },
  'components/account/AccountSecurity.tsx': {
    count: 1,
    reason: 'otpauth:// URI for the authenticator app, not a page',
  },
  'components/ui/Breadcrumbs.tsx': {
    count: 1,
    reason:
      'a step of the account area (FC 078): its own path, which the area routes without loading a page',
  },
  'components/account/invoiceShared.tsx': {
    count: 1,
    reason:
      'the download of an invoice file from the API (FC 077): another origin, not a page',
  },
  'components/account/AccountAdminHub.tsx': {
    count: 1,
    reason:
      'the cards of the administration hub: each one a link to a console of the area, same in-area router',
  },
  'components/checkout/CheckoutFields.tsx': {
    count: 1,
    reason:
      'the link of the saved addresses to «Datos y domicilios» of the account area: its own path (Apache fallback, no export)',
  },
  'components/account/AccountOrders.tsx': {
    count: 2,
    reason:
      'order links inside the account area, same in-area router, and the carrier’s own tracking link, which leaves the site (FC 068)',
  },
  'components/account/catalog/ProductForm.tsx': {
    count: 1,
    reason:
      'the link to the inventory of the account area (FC 084): its own path (Apache fallback, no export)',
  },
  'components/account/AccountOperationsConsole.tsx': {
    count: 1,
    reason:
      'the clean-up button of a rehearsal on GitHub (FC 099, FC 098): another site, in a new tab, never run from the panel',
  },
  'components/Footer.tsx': {
    count: 1,
    reason:
      'the social profiles of the store (FC 112): other sites, in a new tab',
  },
  'components/account/AccountForms.tsx': {
    count: 2,
    reason:
      'the otpauth:// URI for the authenticator app, and the privacy notice of the sign-up, in a new tab so the form keeps what was typed (FC 081)',
  },
};

/** All non-test `.tsx` files under a folder, as repository-relative paths. */
function sourcesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`);
}

describe('internal navigation (FC 043 T2.3)', () => {
  const found = Object.fromEntries(
    [...sourcesUnder('app'), ...sourcesUnder('components')]
      .map(
        (file) =>
          [
            file,
            readFileSync(file, 'utf8').match(/<a\b/g)?.length ?? 0,
          ] as const
      )
      .filter(([, count]) => count > 0)
  );

  it('uses next/link for every internal link, except the listed plain anchors', () => {
    expect(found).toEqual(
      Object.fromEntries(
        Object.entries(PLAIN_ANCHORS).map(([file, { count }]) => [file, count])
      )
    );
  });
});
