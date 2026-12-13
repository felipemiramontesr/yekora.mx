'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import type { Messages } from '@/app/i18n';
import { disciplines, type Locale } from '@/lib/i18n/localeSet';
import { routeFor } from '@/lib/routes';
import { Breadcrumbs } from '../ui/Breadcrumbs';

/** Props of {@link CatalogTrail}. */
interface CatalogTrailProps {
  /** Language of the page. */
  locale: Locale;
  /** The words of the trail: its accessible name, «Inicio» and «Catálogo». */
  texts: Pick<Messages['breadcrumbs'], 'label' | 'home' | 'catalog'>;
  /** The names of the disciplines in the page's language. */
  disciplineNames: Messages['disciplines'];
}

/** The trail of the catalog: with the discipline the address asks for as its last step. */
function Trail({
  locale,
  texts,
  disciplineNames,
  asked,
}: Readonly<CatalogTrailProps & { asked: string | null }>) {
  const discipline = disciplines.find((name) => name === asked);
  // The same trail as PageTrail draws, built here: PageTrail reads the dictionaries.
  const home = { label: texts.home, href: routeFor('home', locale) };
  return (
    <Breadcrumbs
      label={texts.label}
      steps={
        discipline === undefined
          ? [home, { label: texts.catalog }]
          : [
              home,
              { label: texts.catalog, href: routeFor('catalog', locale) },
              { label: disciplineNames[discipline] },
            ]
      }
    />
  );
}

/** The trail once the address can be read. */
function FromAddress(props: Readonly<CatalogTrailProps>) {
  const params = useSearchParams();
  return <Trail {...props} asked={params?.get('disciplina') ?? null} />;
}

/**
 * «Inicio › Catálogo (› Disciplina)» (FC 078 T2.5). The prerendered page carries the trail without
 * a discipline; the browser adds the one of `?disciplina=`. Its words come as props from the
 * server page, so the browser never loads the dictionaries (FC 103 F2).
 *
 * @param props - The language of the page (`locale`), the words of the trail (`texts`) and the
 * names of the disciplines in that language (`disciplineNames`).
 */
export function CatalogTrail(props: Readonly<CatalogTrailProps>) {
  return (
    <Suspense fallback={<Trail {...props} asked={null} />}>
      <FromAddress {...props} />
    </Suspense>
  );
}
