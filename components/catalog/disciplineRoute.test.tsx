import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { disciplines } from '@/lib/i18n/localeSet';
import fixture from '@/e2e/fixtures/catalog.json';
import {
  EMPTY_SNAPSHOT,
  parseSnapshot,
  type CatalogSnapshot,
} from '@/lib/catalog/snapshot';

const current = vi.hoisted(() => ({ snapshot: null as unknown }));
vi.mock('@/lib/catalog/snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/catalog/snapshot')>()),
  loadSnapshot: () => current.snapshot,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const { disciplineRoute } = await import('./disciplineRoute');

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
function use(snapshot: CatalogSnapshot) {
  current.snapshot = snapshot;
}

describe('disciplineRoute (FC 091 T2.4)', () => {
  it('prerenders the seven disciplines, even with an empty catalog', () => {
    use(EMPTY_SNAPSHOT);
    expect(disciplineRoute('en').generateStaticParams()).toEqual(
      disciplines.map((slug) => ({ slug }))
    );
  });

  it('indexes a discipline with products and keeps an empty one noindex, follow', async () => {
    use(parseSnapshot(fixture));
    const route = disciplineRoute('es-MX');
    const stocked = await route.generateMetadata(params('escalada'));
    expect(stocked.title).toBe('Escalada | YĒKORA');
    expect(stocked.alternates?.canonical).toBe('/disciplina/escalada/');
    expect(stocked.robots).toBeUndefined();
    const empty = await route.generateMetadata(params('montana'));
    expect(empty.robots).toEqual({ index: false, follow: true });
  });

  it('marks an unknown discipline noindex and answers 404', async () => {
    use(EMPTY_SNAPSHOT);
    const route = disciplineRoute('en');
    expect(await route.generateMetadata(params('surf'))).toEqual({
      robots: { index: false, follow: false },
    });
    await expect(route.Page(params('surf'))).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders the discipline page with its products', async () => {
    use(parseSnapshot(fixture));
    const page = await disciplineRoute('en').Page(params('trail-running'));
    const html = renderToStaticMarkup(page);
    expect(html).toMatch(/<h1[^>]*>Trail running<\/h1>/u);
    expect(html).toContain('href="/en/catalog/e2e-tenis-trail/"');
    expect(html).toContain('Out of stock');
  });
});
