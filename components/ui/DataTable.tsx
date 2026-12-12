'use client';

import { type ReactNode, useLayoutEffect, useRef } from 'react';

/** A column of a {@link DataTable}: its heading, and whether it holds figures. */
interface DataColumn {
  /** The heading; empty for a column of actions that needs none. */
  label: string;
  /** `end` for figures: aligned right, with digits of one width so they line up. */
  align?: 'start' | 'end';
}

/**
 * A row of a {@link DataTable}:
 * - `cells`, one value for each column, in their order;
 * - `span`, one cell across every column (an edit form in place of the row);
 * - `group`, the heading of the rows that follow it, until the next group.
 */
type DataRow =
  | { key: number | string; cells: ReactNode[] }
  | { key: number | string; span: ReactNode }
  | { key: number | string; group: ReactNode };

/** The classes of the stacked layout, by the width from which the rows read as a table. */
const STACK = {
  sm: {
    frame:
      'sm:overflow-clip sm:rounded-xl sm:border sm:border-petroleo/15 sm:bg-white/70',
    table: 'block w-full text-left text-sm sm:table',
    head: 'hidden sm:table-header-group',
    body: 'flex flex-col gap-3 sm:table-row-group',
    row: 'block rounded-lg border border-petroleo/15 bg-white p-3 shadow-sm sm:table-row sm:rounded-none sm:border-0 sm:border-t sm:bg-transparent sm:p-0 sm:shadow-none sm:hover:bg-petroleo/5 sm:focus-within:bg-ocre/10',
    cell: 'flex flex-wrap items-baseline justify-between gap-x-3 py-1 break-words sm:table-cell sm:px-3 sm:py-2.5',
    label:
      'before:font-semibold before:text-petroleo/80 before:content-[attr(data-label)] sm:before:content-none',
    end: 'sm:text-right',
    group: 'block sm:table-row',
    groupCell: 'block rounded-lg sm:table-cell sm:rounded-none',
    span: 'block py-2 sm:table-cell sm:px-3',
  },
  lg: {
    frame:
      'lg:overflow-clip lg:rounded-xl lg:border lg:border-petroleo/15 lg:bg-white/70',
    table: 'block w-full text-left text-sm lg:table',
    head: 'hidden lg:table-header-group',
    body: 'flex flex-col gap-3 lg:table-row-group',
    row: 'block rounded-lg border border-petroleo/15 bg-white p-3 shadow-sm lg:table-row lg:rounded-none lg:border-0 lg:border-t lg:bg-transparent lg:p-0 lg:shadow-none lg:hover:bg-petroleo/5 lg:focus-within:bg-ocre/10',
    cell: 'flex flex-wrap items-baseline justify-between gap-x-3 py-1 break-words lg:table-cell lg:px-3 lg:py-2.5',
    label:
      'before:font-semibold before:text-petroleo/80 before:content-[attr(data-label)] lg:before:content-none',
    end: 'lg:text-right',
    group: 'block lg:table-row',
    groupCell: 'block rounded-lg lg:table-cell lg:rounded-none',
    span: 'block py-2 lg:table-cell lg:px-3',
  },
} as const;

/** The words of a heading cell. */
const HEADING_TEXT =
  'px-3 py-2.5 text-xs font-semibold tracking-wide text-petroleo/80 uppercase';

/**
 * The heading cells of each layout. A matrix pins its first column over the cells that scroll
 * under it, so its headings are opaque.
 */
const HEADING = {
  cards: `${HEADING_TEXT} bg-petroleo/5`,
  matrix: `${HEADING_TEXT} border-b border-petroleo/15 bg-white`,
} as const;

/** Props of {@link DataTable} shared by both layouts. */
interface DataTableProps {
  /** What the table holds, for screen readers (and in sight with `captionVisible`). */
  caption: string;
  /** Shows the caption above the table instead of only to screen readers. */
  captionVisible?: boolean;
  /** The columns; a bare string is a column of text with that heading. */
  columns: readonly (string | DataColumn)[];
  /** The rows. */
  rows: readonly DataRow[];
  /** The first cell of each row names it (`<th scope="row">`), as a state or a permission does. */
  rowHeader?: boolean;
  /** What the table says in its place when it has no rows; without it, the headings stay alone. */
  empty?: ReactNode;
  /** The rows are being read again: they stay, dimmed and marked busy, so nothing jumps. */
  busy?: boolean;
  /** Keeps the headings in sight below the store's header while a long table scrolls. */
  stickyHeader?: boolean;
}

/** Props of the layout of cards: each row becomes a card where its columns do not fit. */
interface CardsProps extends DataTableProps {
  responsive?: 'cards';
  /** Below this width each row is a card: `sm` (640 px) by default, `lg` (1024 px) for wide tables. */
  stackBelow?: 'sm' | 'lg';
  regionLabel?: never;
}

/** Props of the layout of a matrix: a grid that keeps its shape and scrolls sideways. */
interface MatrixProps extends DataTableProps {
  responsive: 'matrix';
  stackBelow?: never;
  /** The name of the scrolling region, which the keyboard can reach and scroll. */
  regionLabel: string;
}

/** A column as an object. */
function columnOf(column: string | DataColumn): DataColumn {
  return typeof column === 'string' ? { label: column } : column;
}

/** The rows cut into the bodies of the table: a group heading opens a new one. */
function bodiesOf(rows: readonly DataRow[]): DataRow[][] {
  const bodies: DataRow[][] = [];
  for (const row of rows) {
    if ('group' in row || bodies.length === 0) bodies.push([]);
    bodies.at(-1)?.push(row);
  }
  return bodies;
}

/**
 * The scrolling frame of a matrix. It is a named region (`<section>` with a name), and it takes a
 * place in the Tab order only while its grid is wider than the frame: then the keyboard can reach
 * it and scroll it, as WCAG 2.1.1 and axe `scrollable-region-focusable` ask; when the grid fits,
 * there is nothing to scroll and no empty stop. The stop is set on the node as it is measured, not
 * declared in the markup: it belongs to the size of the frame, which only the browser knows.
 *
 * @param label - The name of the region.
 * @param children - The table.
 */
function ScrollRegion({
  label,
  children,
}: Readonly<{ label: string; children: ReactNode }>) {
  const frame = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = frame.current as HTMLElement;
    const measure = () => {
      if (node.scrollWidth > node.clientWidth) node.tabIndex = 0;
      else node.removeAttribute('tabindex');
    };
    measure();
    if (typeof globalThis.ResizeObserver !== 'function') return;
    const observer = new globalThis.ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <section
      ref={frame}
      aria-label={label}
      className="overflow-x-auto rounded-xl border border-petroleo/15 bg-white/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ocre"
    >
      {children}
    </section>
  );
}

/**
 * The one table of the store (FC 103 F1, T2.3): the palette of the brand, figures aligned right
 * with digits of one width, rows that answer the pointer and the focus, and two ways to fit a
 * phone:
 *
 * - `cards` (the default): below `stackBelow` each row is a card that names every value, so
 *   nothing scrolls sideways; from that width up it reads as a table.
 * - `matrix`: a grid of roles by permissions keeps its shape; its first column stays in place and
 *   the grid scrolls sideways inside a named region the keyboard can reach while it scrolls
 *   ({@link ScrollRegion}), as axe's `scrollable-region-focusable` asks.
 *
 * Only `components/views/LegalView.tsx` draws a `<table>` of its own (DataTable.audit.test.ts).
 *
 * @param props - See {@link CardsProps} and {@link MatrixProps}.
 */
export function DataTable(props: Readonly<CardsProps | MatrixProps>) {
  const {
    caption,
    captionVisible = false,
    rows,
    rowHeader = false,
    empty,
    busy = false,
    stickyHeader = false,
  } = props;
  // Each column keyed by its heading and how many columns before it share that heading.
  const seen = new Map<string, number>();
  const columns = props.columns.map(columnOf).map((column) => {
    const count = seen.get(column.label) ?? 0;
    seen.set(column.label, count + 1);
    return { ...column, id: `${column.label}#${count}` };
  });
  if (rows.length === 0 && empty !== undefined) return <>{empty}</>;
  const matrix = props.responsive === 'matrix';
  const stack = STACK[props.stackBelow ?? 'sm'];
  const heading = HEADING[matrix ? 'matrix' : 'cards'];
  const sticky = stickyHeader ? 'sticky top-[60px] z-10' : '';
  const pin = matrix ? 'sticky left-0 z-10 bg-white' : '';

  /** The classes of a value cell: its layout, its alignment and, first in a matrix, its pin. */
  const cellClass = (index: number, align: DataColumn['align']) => {
    const figures = align === 'end' ? 'tabular-nums' : '';
    const right = matrix ? 'text-right' : stack.end;
    return [
      matrix ? 'px-3 py-2' : stack.cell,
      figures && `${figures} ${right}`,
      index === 0 ? pin : '',
    ].join(' ');
  };

  const cellsOf = (key: number | string, cells: readonly ReactNode[]) =>
    columns.map((column, index) => {
      // A card names each value by its column with CSS (`data-label`), never with text in the
      // cell: what the cell says, and what a test or a screen reader reads of it, stays the value.
      const named = !matrix && column.label !== '';
      const content = <span>{cells[index]}</span>;
      const label = named ? column.label : undefined;
      const className = `${cellClass(index, column.align)} ${named ? stack.label : ''}`;
      if (rowHeader && index === 0) {
        return (
          <th
            key={`${key}-${column.id}`}
            scope="row"
            data-label={label}
            className={`${className} font-semibold`}
          >
            {content}
          </th>
        );
      }
      return (
        <td
          key={`${key}-${column.id}`}
          data-label={label}
          className={className}
        >
          {content}
        </td>
      );
    });

  const line = matrix
    ? 'border-t border-petroleo/10 hover:bg-petroleo/5'
    : stack.row;

  const rowOf = (row: DataRow) => {
    if ('group' in row) {
      return (
        <tr key={row.key} className={matrix ? '' : stack.group}>
          <th
            scope="rowgroup"
            colSpan={columns.length}
            className={`${heading} ${matrix ? pin : stack.groupCell} text-left`}
          >
            {row.group}
          </th>
        </tr>
      );
    }
    if ('span' in row) {
      return (
        <tr key={row.key} className={line}>
          <td
            colSpan={columns.length}
            className={matrix ? 'px-3 py-2' : stack.span}
          >
            {row.span}
          </td>
        </tr>
      );
    }
    return (
      <tr key={row.key} className={line}>
        {cellsOf(row.key, row.cells)}
      </tr>
    );
  };

  const table = (
    <table
      aria-busy={busy || undefined}
      className={`${matrix ? 'w-full text-left text-sm' : stack.table} ${busy ? 'opacity-60' : ''}`}
    >
      <caption
        className={
          captionVisible ? 'pb-2 text-left text-petroleo/80' : 'sr-only'
        }
      >
        {caption}
      </caption>
      <thead className={matrix ? '' : stack.head}>
        <tr>
          {columns.map((column, index) =>
            column.label === '' ? (
              <td key={column.id} className={`${heading} ${sticky}`} />
            ) : (
              <th
                key={column.id}
                scope="col"
                className={`${heading} ${sticky} ${index === 0 ? pin : ''} ${column.align === 'end' ? 'text-right' : ''}`}
              >
                {column.label}
              </th>
            )
          )}
        </tr>
      </thead>
      {bodiesOf(rows).map((body) => (
        <tbody key={body[0].key} className={matrix ? '' : stack.body}>
          {body.map(rowOf)}
        </tbody>
      ))}
    </table>
  );

  if (props.responsive === 'matrix') {
    return <ScrollRegion label={props.regionLabel}>{table}</ScrollRegion>;
  }
  return <div className={stack.frame}>{table}</div>;
}
