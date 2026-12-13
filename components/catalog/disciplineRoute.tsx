import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { Locale } from '@/app/i18n';
import { disciplinePages } from '@/lib/catalog/disciplinePages';
import { loadSnapshot } from '@/lib/catalog/snapshot';
import { disciplineMetadata } from '@/lib/seo/routeMetadata';
import { DisciplineView } from '../views/DisciplineView';

/** Route params of a discipline page. */
interface DisciplinePageProps {
  /** `{ slug }`, a Promise in Next 15. */
  params: Promise<{ slug: string }>;
}

function findPage(locale: Locale, slug: string) {
  return disciplinePages(loadSnapshot(), locale).find(
    (page) => page.slug === slug
  );
}

/**
 * The `[slug]` route of the discipline pages of one language (FC 091 F2): one prerendered page
 * per discipline, the seven of the menu always and any other one the snapshot's products carry.
 * Both languages share it, so the two page files only bind a locale.
 *
 * @param locale - Language of the route.
 * @returns `generateStaticParams`, `generateMetadata` and the page component.
 */
export function disciplineRoute(locale: Locale) {
  return {
    generateStaticParams: () =>
      disciplinePages(loadSnapshot(), locale).map(({ slug }) => ({ slug })),
    generateMetadata: async ({
      params,
    }: DisciplinePageProps): Promise<Metadata> => {
      const page = findPage(locale, (await params).slug);
      return page
        ? disciplineMetadata(page, locale)
        : { robots: { index: false, follow: false } };
    },
    Page: async function DisciplinePage({ params }: DisciplinePageProps) {
      const page = findPage(locale, (await params).slug);
      if (!page) notFound();
      return (
        <DisciplineView
          locale={locale}
          page={page}
          exchangeRate={loadSnapshot().exchangeRate}
        />
      );
    },
  };
}
