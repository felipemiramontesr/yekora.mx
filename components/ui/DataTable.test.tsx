// @vitest-environment jsdom
/**
 * FC 103 F1 evidence (T2.3): the one table of the store, as cards and as a matrix. FC 105 F0
 * (T2.2, T2.3): the whole width of its section, petroleo headings with marfil words, the pinned
 * first column of a matrix apart from its heading, and a search box that finds any value shown.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable, useLocalSearch } from './DataTable';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ROWS = [
  { key: 'a', cells: ['Sabritas', 'Activo', '$1,850.00'] },
  { key: 'b', cells: ['Gamesa', 'Retirado', '$90.00'] },
];
const COLUMNS = ['Marca', 'Estado', { label: 'Total', align: 'end' as const }];

describe('DataTable · cards (the default)', () => {
  it('reads as a table with its caption, headings and cells, figures to the right in one width', () => {
    render(<DataTable caption="Marcas" columns={COLUMNS} rows={ROWS} />);
    const table = screen.getByRole('table', { name: 'Marcas' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    const total = within(table).getByRole('columnheader', { name: 'Total' });
    expect(total.className).toContain('text-right');
    const cell = screen.getByText('$1,850.00').closest('td') as HTMLElement;
    expect(cell.className).toContain('tabular-nums');
    expect(cell.className).toContain('sm:text-right');
    expect(table.querySelector('caption')?.className).toBe('sr-only');
  });

  it('turns each row into a card that names every value below sm, and from lg for wide tables', () => {
    const { container, rerender } = render(
      <DataTable caption="Marcas" columns={COLUMNS} rows={ROWS} />
    );
    const row = container.querySelector('tbody tr') as HTMLElement;
    expect(row.className).toContain('rounded-lg');
    expect(row.className).toContain('sm:table-row');
    const cell = row.querySelector('td') as HTMLElement;
    // The name of the column is drawn by CSS, never as text of the cell.
    expect(cell.dataset.label).toBe('Marca');
    expect(cell.textContent).toBe('Sabritas');
    expect(cell.className).toContain('before:content-[attr(data-label)]');
    expect(cell.className).toContain('sm:before:content-none');
    rerender(
      <DataTable
        caption="Marcas"
        columns={COLUMNS}
        rows={ROWS}
        stackBelow="lg"
      />
    );
    expect(
      (container.querySelector('tbody tr') as HTMLElement).className
    ).toContain('lg:table-row');
    expect((container.firstElementChild as HTMLElement).className).toContain(
      'lg:rounded-xl'
    );
  });

  it('names a row by its first cell, spans an edit across the row and groups rows', () => {
    render(
      <DataTable
        caption="Permisos"
        rowHeader
        columns={['Permiso', 'Dueño', '']}
        rows={[
          { key: 'g', group: 'Pedidos' },
          { key: 'r', cells: ['Ver pedidos', 'Sí', 'Editar'] },
          { key: 'e', span: <form aria-label="Editar marca" /> },
        ]}
      />
    );
    expect(screen.getByRole('rowheader', { name: /Ver pedidos/ })).toBeTruthy();
    const group = screen.getByText('Pedidos');
    expect(group.getAttribute('scope')).toBe('rowgroup');
    expect(group.getAttribute('colspan')).toBe('3');
    expect(
      screen.getByRole('form', { name: 'Editar marca' }).closest('td')?.colSpan
    ).toBe(3);
    // A column without a heading has an empty cell above it and no label in the card.
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(
      screen.getByText('Editar').closest('td')?.hasAttribute('data-label')
    ).toBe(false);
  });

  it('says what an empty table holds, or keeps only its headings', () => {
    const { container, rerender } = render(
      <DataTable caption="Marcas" columns={COLUMNS} rows={[]} />
    );
    expect(screen.getByRole('table', { name: 'Marcas' })).toBeTruthy();
    expect(container.querySelectorAll('tbody')).toHaveLength(0);
    rerender(
      <DataTable
        caption="Marcas"
        columns={COLUMNS}
        rows={[]}
        empty={<p>Aún no hay marcas.</p>}
      />
    );
    expect(screen.getByText('Aún no hay marcas.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('keeps its rows while they are read again, dimmed and busy, with a visible caption and fixed headings when asked', () => {
    render(
      <DataTable
        caption="Historial"
        captionVisible
        stickyHeader
        busy
        columns={COLUMNS}
        rows={ROWS}
      />
    );
    const table = screen.getByRole('table', { name: 'Historial' });
    expect(table.getAttribute('aria-busy')).toBe('true');
    expect(table.className).toContain('opacity-60');
    expect(table.querySelector('caption')?.className).not.toContain('sr-only');
    expect(
      within(table).getByRole('columnheader', { name: 'Marca' }).className
    ).toContain('sticky');
  });
});

describe('DataTable · matrix', () => {
  /** A frame whose grid is wider (or not) than itself. */
  function sized(scrollWidth: number, clientWidth: number) {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(
      scrollWidth
    );
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(
      clientWidth
    );
  }

  const matrix = () =>
    render(
      <DataTable
        responsive="matrix"
        regionLabel="Matriz de permisos por rol"
        caption="Matriz de permisos por rol"
        rowHeader
        columns={['Permiso', 'Dueño', { label: 'Total', align: 'end' }]}
        rows={[
          { key: 'g', group: 'Pedidos' },
          {
            key: 'p',
            cells: [
              'Ver pedidos',
              <input key="x" type="checkbox" aria-label="Ver pedidos: Dueño" />,
              3,
            ],
          },
          { key: 'e', span: 'Sin cambios' },
        ]}
      />
    );

  it('keeps its grid in a named region whose first column stays in place', () => {
    sized(400, 400);
    matrix();
    const region = screen.getByRole('region', {
      name: 'Matriz de permisos por rol',
    });
    expect(region.className).toContain('overflow-x-auto');
    const name = screen.getByRole('rowheader', { name: 'Ver pedidos' });
    expect(name.className).toContain('sticky left-0');
    expect(screen.getByText('3').closest('td')?.className).toContain(
      'text-right'
    );
    // Nothing to scroll: no empty stop in the Tab order.
    expect(region.hasAttribute('tabindex')).toBe(false);
    vi.restoreAllMocks();
  });

  it('enters the Tab order while the grid is wider than its frame, and follows its size', () => {
    let observed: (() => void) | null = null;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observed = callback;
        }
        observe() {}
        disconnect = disconnect;
      }
    );
    sized(900, 320);
    const view = matrix();
    const region = screen.getByRole('region');
    expect(region.getAttribute('tabindex')).toBe('0');
    vi.restoreAllMocks();
    sized(320, 320);
    act(() => observed?.());
    expect(region.hasAttribute('tabindex')).toBe(false);
    view.rerender(<span />);
    expect(disconnect).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('DataTable · the colors and width of the store (FC 105 T2.2)', () => {
  it('fills its section, with petroleo headings and marfil words', () => {
    const { container } = render(
      <DataTable caption="Marcas" columns={[...COLUMNS, '']} rows={ROWS} />
    );
    expect((container.firstElementChild as HTMLElement).className).toContain(
      'w-full'
    );
    const heading = screen.getByRole('columnheader', { name: 'Marca' });
    expect(heading.className).toContain('bg-petroleo text-marfil');
    const blank = container.querySelector('thead td') as HTMLElement;
    expect(blank.className).toContain('bg-petroleo');
  });

  it('pins the first column of a matrix: its heading over petroleo, its cells over white, its groups opaque', () => {
    render(
      <DataTable
        responsive="matrix"
        regionLabel="Matriz"
        caption="Matriz"
        rowHeader
        columns={['Permiso', 'Dueño']}
        rows={[
          { key: 'g', group: 'Pedidos' },
          { key: 'p', cells: ['Ver pedidos', 'Sí'] },
        ]}
      />
    );
    const head = screen.getByRole('columnheader', { name: 'Permiso' });
    expect(head.className).toContain('sticky left-0 z-20 bg-petroleo');
    const cell = screen.getByRole('rowheader', { name: 'Ver pedidos' });
    expect(cell.className).toContain('sticky left-0 z-10 bg-white');
    const group = screen.getByRole('rowheader', { name: 'Pedidos' });
    expect(group.className).toContain('bg-marfil text-petroleo');
  });
});

/** A table with its own search box, as a console holds it. */
function Searchable({
  mode = 'local',
  rows = ROWS,
  onChange,
}: Readonly<{
  mode?: 'local' | 'server';
  rows?: Parameters<typeof DataTable>[0]['rows'];
  onChange?: (value: string) => void;
}>) {
  const [value, setValue] = useState('');
  return (
    <DataTable
      caption="Marcas"
      columns={COLUMNS}
      rows={rows}
      empty={<p>Sin marcas</p>}
      search={{
        mode,
        value,
        onChange: (next) => {
          setValue(next);
          onChange?.(next);
        },
        label: 'Buscar en marcas',
        placeholder: 'Nombre, estado o total',
        clearLabel: 'Borrar la búsqueda',
        noMatches: 'Ninguna marca coincide.',
      }}
    />
  );
}

const box = () => screen.getByRole('searchbox', { name: 'Buscar en marcas' });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const shownBrands = () =>
  screen
    .queryAllByRole('row')
    .slice(1)
    .map((row) => row.querySelector('td, th')?.textContent);

describe('DataTable · search (FC 105 T2.3)', () => {
  it('finds any cell of a row, without case or accents, and empties again', () => {
    render(<Searchable />);
    expect(box().getAttribute('placeholder')).toBe('Nombre, estado o total');
    type('RETIRADO');
    expect(shownBrands()).toEqual(['Gamesa']);
    type('1,850');
    expect(shownBrands()).toEqual(['Sabritas']);
    fireEvent.click(screen.getByRole('button', { name: 'Borrar la búsqueda' }));
    expect(shownBrands()).toEqual(['Sabritas', 'Gamesa']);
    expect(
      screen.queryByRole('button', { name: 'Borrar la búsqueda' })
    ).toBeNull();
  });

  it('reads the words inside elements and a row’s own search text', () => {
    render(
      <Searchable
        rows={[
          {
            key: 'a',
            cells: [<strong key="n">Mochila Nevado</strong>, 'Activo', 1],
            searchText: 'Enviado',
          },
          { key: 'b', cells: ['Casa', null, 2] },
        ]}
      />
    );
    type('nevado');
    expect(shownBrands()).toEqual(['Mochila Nevado']);
    type('enviado');
    expect(shownBrands()).toEqual(['Mochila Nevado']);
  });

  it('keeps a group while one of its rows matches, and an edit in place always', () => {
    render(
      <Searchable
        rows={[
          { key: 'g1', group: 'Norte' },
          { key: 'a', cells: ['Sabritas', 'Activo', 1] },
          { key: 'g2', group: 'Sur' },
          { key: 'b', cells: ['Gamesa', 'Activo', 2] },
          { key: 'e', span: 'Editando Gamesa' },
        ]}
      />
    );
    type('gamesa');
    expect(screen.queryByText('Norte')).toBeNull();
    expect(screen.getByText('Sur')).toBeTruthy();
    expect(screen.getByText('Editando Gamesa')).toBeTruthy();
  });

  it('says when nothing holds the words, and keeps the box to change them', () => {
    render(<Searchable />);
    type('zzz');
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Ninguna marca coincide.');
    expect(status.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
      'true'
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(box()).toBeTruthy();
  });

  it('leaves the rows of a list searched by the API as they came, and hands it the words', () => {
    const onChange = vi.fn();
    render(<Searchable mode="server" onChange={onChange} />);
    type('zzz');
    expect(onChange).toHaveBeenCalledWith('zzz');
    expect(shownBrands()).toEqual(['Sabritas', 'Gamesa']);
  });

  it('says an empty list is empty, with nothing to search yet', () => {
    render(<Searchable rows={[]} />);
    const empty = screen.getByText('Sin marcas');
    expect(screen.queryByRole('searchbox')).toBeNull();
    // FC 105 F5: a decorative inbox before the words, hidden from assistive technology.
    const inbox = empty.parentElement?.querySelector('svg');
    expect(inbox?.getAttribute('aria-hidden')).toBe('true');
  });

  it('searches on Enter without sending the form it sits in', () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault()
    );
    render(
      <form onSubmit={onSubmit}>
        <Searchable />
      </form>
    );
    type('gamesa');
    fireEvent.keyDown(box(), { key: 'Enter' });
    fireEvent.keyDown(box(), { key: 'a' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(shownBrands()).toEqual(['Gamesa']);
  });
});

describe('useLocalSearch (FC 105 F1)', () => {
  function Brands() {
    const search = useLocalSearch({
      label: 'Buscar marcas',
      placeholder: 'Nombre o estado',
      clear: 'Borrar la búsqueda',
      noMatches: 'No hay marcas con esas palabras.',
    });
    return (
      <DataTable
        caption="Marcas"
        search={search}
        columns={['Marca']}
        rows={[
          { key: 'a', cells: ['Sabritas'] },
          { key: 'b', cells: ['Gamesa'] },
        ]}
      />
    );
  }

  it('hands the table a local search with the words of its messages', () => {
    render(<Brands />);
    const field = screen.getByRole('searchbox', { name: 'Buscar marcas' });
    expect(field.getAttribute('placeholder')).toBe('Nombre o estado');
    fireEvent.change(field, { target: { value: 'nada' } });
    expect(screen.getByText('No hay marcas con esas palabras.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Borrar la búsqueda' }));
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });
});
