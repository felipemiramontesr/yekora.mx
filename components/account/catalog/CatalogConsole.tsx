'use client';

import {
  FolderTree,
  Package,
  Shapes,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import type { MouseEvent } from 'react';
import { BrandsPanel } from './BrandsPanel';
import type { Locale, Messages } from '@/app/i18n';
import type { CatalogSection } from '@/lib/account/accountPaths';
import { FacetsPanel } from './FacetsPanel';
import type { CatalogTexts } from './catalogTexts';
import { ProductsPanel } from './ProductsPanel';
import { CatalogPublishBar } from './CatalogPublishBar';
import { PublishPanel } from './PublishPanel';
import { TiposPanel } from './TiposPanel';
import { usePublishStatus } from './usePublishStatus';
import { ConsoleTabs } from '../consoleParts';

/** Sections of the console, in order, with the address each one has (FC 052). */
const SECTIONS = [
  ['brands', 'marcas', FolderTree],
  ['types', 'tipos', Shapes],
  ['facets', 'propiedades', SlidersHorizontal],
  ['products', 'productos', Package],
  ['publish', 'publicar', Upload],
] as const;

/** The centre of the catalog (FC 078 T2.4): one card for each of its sections. */
function CatalogCentre({
  texts,
  hrefOf,
  onOpen,
}: Readonly<{
  texts: CatalogTexts;
  hrefOf: (section: CatalogSection) => string;
  onOpen: (section: CatalogSection) => void;
}>) {
  return (
    <section aria-label={texts.sectionsLabel}>
      <ul className="grid gap-4 sm:grid-cols-2">
        {SECTIONS.map(([name, address, Icon]) => (
          <li key={name}>
            <a
              href={hrefOf(address)}
              onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                event.preventDefault();
                onOpen(address);
              }}
              className="flex h-full flex-col gap-3 rounded-xl border border-petroleo/20 bg-white/60 p-5 hover:border-petroleo focus-visible:border-petroleo"
            >
              <span className="flex items-center gap-3 text-lg font-semibold">
                <Icon aria-hidden="true" size={28} />
                {texts.center[name].name}
              </span>
              <span className="text-petroleo/80">
                {texts.center[name].description}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The catalog console of `/cuenta/catalogo` (FC 029 F3, ADR 0011): shown only to an account
 * with `catalog:write`, and only as a convenience, since the API refuses every write without it.
 * Changes are saved at once; «Publicar cambios» rebuilds the store with them. The bar of the
 * publication is over every section and the centre, with one state for all of them (FC 116).
 *
 * Its own address shows the centre, a card for each section (FC 078 T2.4). Each section has an address of its
 * own (`/cuenta/catalogo/productos/`, …) and carries the tabs to move between them; the way back to
 * the centre is the breadcrumb of the area.
 *
 * @param texts - `account.catalog` texts.
 * @param locale - Language of the page, for the prices.
 * @param open - The section the address asks for, or none (the centre).
 * @param hrefOf - Address of a section, for the cards of the centre.
 * @param onOpen - Called with the section the person chooses, to put it in the address.
 */
export function CatalogConsole({
  texts,
  locale,
  open,
  pager,
  inventoryHref,
  hrefOf,
  onOpen,
}: Readonly<{
  texts: CatalogTexts;
  locale: Locale;
  open: CatalogSection | null;
  /** The words of «Anterior» and «Siguiente» (`account.cursorPager`). */
  pager: Messages['account']['cursorPager'];
  /** Address of the inventory, or null when the account may not open it (FC 084). */
  inventoryHref: string | null;
  hrefOf: (section: CatalogSection) => string;
  onOpen: (section: CatalogSection) => void;
}>) {
  const publication = usePublishStatus(texts);
  const { status, busy, publish, reload } = publication;
  const bar = (
    <CatalogPublishBar
      texts={texts}
      publication={publication}
      locale={locale}
    />
  );
  const current = SECTIONS.find(([, address]) => address === open);
  if (current === undefined) {
    return (
      <div className="flex flex-col gap-6">
        {bar}
        <CatalogCentre texts={texts} hrefOf={hrefOf} onOpen={onOpen} />
      </div>
    );
  }
  const [section, address] = current;
  const offered =
    status !== null &&
    status.state !== 'publishing' &&
    status.state !== 'unavailable';
  const saving = {
    onCatalogSaved: () => void reload(),
    publishAction: offered
      ? {
          label: texts.publish.now,
          onClick: () => void publish(),
          disabled: busy,
        }
      : undefined,
  };
  return (
    <div className="flex flex-col gap-6">
      {section !== 'publish' && bar}
      <ConsoleTabs
        label={texts.sectionsLabel}
        prefix="catalog"
        tabs={SECTIONS.map(([name, to]) => [to, texts.sections[name]] as const)}
        open={address}
        onOpen={onOpen}
      >
        {section === 'brands' && <BrandsPanel texts={texts} {...saving} />}
        {section === 'types' && <TiposPanel texts={texts} {...saving} />}
        {section === 'facets' && <FacetsPanel texts={texts} {...saving} />}
        {section === 'products' && (
          <ProductsPanel
            texts={texts}
            locale={locale}
            pager={pager}
            inventoryHref={inventoryHref}
            {...saving}
          />
        )}
        {section === 'publish' && (
          <PublishPanel
            texts={texts}
            publication={publication}
            locale={locale}
          />
        )}
      </ConsoleTabs>
    </div>
  );
}
