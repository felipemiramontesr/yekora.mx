// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { GridItem } from '@/lib/catalog/gridItem';
import { CatalogGrid } from './CatalogGrid';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

const messages = getMessages('es-MX').catalog;

function item(
  slug: string,
  name: string,
  discipline: string,
  disciplineName: string,
  brandName: string | null = null
): GridItem {
  return {
    slug,
    href: `/catalogo/${slug}/`,
    name,
    discipline,
    disciplineName,
    brandName,
    properties: [],
    priceMxnCents: 100000,
    shown: {
      priceMxnCents: 100000,
      priceUsdCents: null,
      regularPriceMxnCents: null,
    },
    availability: 'ok',
    image: null,
  };
}

const ITEMS = [
  item('arnes', 'Arnés alpino', 'escalada', 'Escalada'),
  item('mochila', 'Mochila ligera', 'senderismo', 'Senderismo'),
  item('tenis', 'Tenis de trail', 'trail-running', 'Trail running', 'Cumbre'),
];

const names = () =>
  within(screen.getByRole('list'))
    .getAllByRole('heading')
    .map((heading) => heading.textContent);

function renderGrid() {
  return render(
    <CatalogGrid
      locale="es-MX"
      items={ITEMS}
      messages={messages}
      disciplineNames={getMessages('es-MX').disciplines}
    />
  );
}

afterEach(() => {
  cleanup();
  search = '';
  globalThis.history.replaceState(null, '', '/');
});

describe('catalog grid filters from the address (FC 047 T2.1, T1.2)', () => {
  it('shows only the products of the discipline the strip links to', () => {
    search = 'disciplina=escalada';
    renderGrid();
    expect(names()).toEqual(['Arnés alpino']);
    expect(
      (screen.getByLabelText(messages.filters.discipline) as HTMLSelectElement)
        .value
    ).toBe('escalada');
  });

  it('says a discipline has no products yet, by its name, and keeps it in the select (FC 052 T1.2)', () => {
    search = 'disciplina=campismo';
    renderGrid();
    expect(
      screen.getByText(
        'Todavía no hay productos de Campismo. Estamos preparando la selección: vuelve pronto o mira el resto del catálogo.'
      )
    ).toBeTruthy();
    expect(screen.queryByText(messages.filters.empty)).toBeNull();
    expect(
      (screen.getByLabelText(messages.filters.discipline) as HTMLSelectElement)
        .value
    ).toBe('campismo');
    fireEvent.click(
      screen.getByRole('button', { name: messages.filters.seeAll })
    );
    expect(names()).toHaveLength(3);
  });

  it('ignores a discipline that is not one of the seven, and shows the whole catalog (FC 052 T1.2)', () => {
    search = 'disciplina=buceo';
    renderGrid();
    expect(names()).toHaveLength(3);
    expect(
      (screen.getByLabelText(messages.filters.discipline) as HTMLSelectElement)
        .value
    ).toBe('');
  });

  it('shows what the search of the header found, says for what, and can drop the search', () => {
    search = 'q=ARNES';
    globalThis.history.replaceState(null, '', '/catalogo/?q=ARNES');
    renderGrid();
    expect(names()).toEqual(['Arnés alpino']);
    expect(screen.getByRole('status').textContent).toBe(
      'Resultados para «ARNES» · 1 producto'
    );
    fireEvent.click(
      screen.getByRole('button', { name: messages.filters.clearSearch })
    );
    expect(names()).toHaveLength(3);
    expect(globalThis.location.search).toBe('');
    expect(
      screen.queryByRole('button', { name: messages.filters.clearSearch })
    ).toBeNull();
  });

  it('finds a family by what only one of its variants is called (FC 148)', () => {
    search = 'q=bota 26';
    const family = item('bota', 'Bota alpina', 'montana', 'Montaña');
    const { shown, availability } = family;
    render(
      <CatalogGrid
        locale="es-MX"
        items={[
          ...ITEMS,
          {
            ...family,
            isFrom: true,
            variants: ['Negro, 26', 'Negro, 27'].map((name) => ({
              slug: name,
              name: `Bota alpina — ${name}`,
              shown,
              availability,
            })),
          },
        ]}
        messages={messages}
        disciplineNames={getMessages('es-MX').disciplines}
      />
    );
    expect(names()).toEqual(['Bota alpina']);
    expect(screen.getByText(messages.price.from)).toBeTruthy();
  });

  it('finds a product by the name of its brand alone (FC 047 T1.2)', () => {
    search = 'q=cumbre';
    renderGrid();
    expect(names()).toEqual(['Tenis de trail']);
  });

  it('combines the search with the discipline, and «Limpiar» drops both', () => {
    search = 'q=trail&disciplina=escalada';
    renderGrid();
    expect(screen.getByText(messages.filters.empty)).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: messages.filters.reset })
    );
    expect(names()).toHaveLength(3);
  });

  it('follows the address when it changes, and when it loses its filter', () => {
    search = 'disciplina=escalada';
    const { rerender } = renderGrid();
    expect(names()).toEqual(['Arnés alpino']);
    search = 'disciplina=senderismo';
    rerender(
      <CatalogGrid
        locale="es-MX"
        items={ITEMS}
        messages={messages}
        disciplineNames={getMessages('es-MX').disciplines}
      />
    );
    expect(names()).toEqual(['Mochila ligera']);
    search = '';
    rerender(
      <CatalogGrid
        locale="es-MX"
        items={ITEMS}
        messages={messages}
        disciplineNames={getMessages('es-MX').disciplines}
      />
    );
    expect(names()).toHaveLength(3);
  });

  it('never undoes a choice with an address that says nothing', () => {
    renderGrid();
    fireEvent.change(screen.getByLabelText(messages.filters.discipline), {
      target: { value: 'escalada' },
    });
    expect(names()).toEqual(['Arnés alpino']);
  });

  it('shows everything when the address carries no filter', () => {
    renderGrid();
    expect(names()).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toBe('3 productos');
  });
});
