// @vitest-environment jsdom
/**
 * FC 103 F1 evidence (T2.3): the one table of the store, as cards and as a matrix.
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable } from './DataTable';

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
