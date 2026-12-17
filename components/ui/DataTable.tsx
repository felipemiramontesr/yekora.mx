'use client';

import { Inbox, Search, SearchX, X } from 'lucide-react';
import {
  isValidElement,
  type ReactNode,
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Button } from './Button';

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
  | {
      key: number | string;
      cells: ReactNode[];
      /**
       * Words the row shows that its cells do not spell out as text (a translated state drawn by
       * a component, the value of a control), for the search of the table (FC 105 T2.3).
       */
      searchText?: string;
    }
  | { key: number | string; span: ReactNode }
  | { key: number | string; group: ReactNode };

/** The classes of the stacked layout, by the width from which the rows read as a table. */
const STACK = {
  sm: {
    frame:
      'w-full sm:overflow-clip sm:rounded-xl sm:border sm:border-petroleo/15 sm:bg-white/70',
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
      'w-full lg:overflow-clip lg:rounded-xl lg:border lg:border-petroleo/15 lg:bg-white/70',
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
  'px-3 py-2.5 text-xs font-semibold tracking-wide uppercase';

/**
 * The heading cells (FC 105 T2.2): petroleo with marfil words (10.6:1), the colors of the store,
 * opaque in both layouts so the pinned first column of a matrix never shows what scrolls under it.
 */
const HEADING = `${HEADING_TEXT} bg-petroleo text-marfil`;

/** The heading of a group of rows: marfil with petroleo words, opaque, apart from the column headings. */
const GROUP = `${HEADING_TEXT} bg-marfil text-petroleo`;

/** The first column of a matrix stays in place: its heading over petroleo, its cells over white. */
const PIN_HEADER = 'sticky left-0 z-20 bg-petroleo';
const PIN_BODY = 'sticky left-0 z-10 bg-white';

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
  /** The search box above the table (FC 105 T2.3); see {@link TableSearch}. */
  search?: TableSearch;
}

/**
 * The search box of a table (FC 105 T2.3): it finds any value the table shows.
 * - `local`: the list is whole in the browser, so the table keeps the rows where any cell (or
 *   the row's `searchText`) holds the words, without case or accents;
 * - `server`: the list pages by cursor, so the console asks the API with `q` and passes the rows
 *   it answered; filtering one page in memory would hide what is on the others.
 */
interface TableSearch {
  /** Where the rows are searched. */
  mode: 'local' | 'server';
  /** What the box holds. */
  value: string;
  /** Takes what the person types. */
  onChange: (value: string) => void;
  /** The visible name of the box. */
  label: string;
  /** A hint inside the box, e.g. what it can find. */
  placeholder?: string;
  /** The name of the button that empties the box. */
  clearLabel: string;
  /** What the table says when nothing holds the words. */
  noMatches: string;
}

/** The words of a search box, as each table's messages carry them under `search`. */
interface SearchTexts {
  /** The visible name of the box. */
  label: string;
  /** What the box can find. */
  placeholder: string;
  /** The name of the button that empties the box. */
  clear: string;
  /** What the table says when nothing holds the words. */
  noMatches: string;
}

/**
 * The search of a table whose rows are whole in the browser (FC 105 F1, T2.3): it holds what the
 * person types and hands {@link DataTable} a local {@link TableSearch} with the table's words.
 *
 * @param texts - The `search` messages of the table.
 * @returns The `search` prop of the table.
 */
export function useLocalSearch(texts: SearchTexts): TableSearch {
  const [value, setValue] = useState('');
  return {
    mode: 'local',
    value,
    onChange: setValue,
    label: texts.label,
    placeholder: texts.placeholder,
    clearLabel: texts.clear,
    noMatches: texts.noMatches,
  };
}

/** How long the box waits after the last key before it asks the API (FC 105 F2). */
const SEARCH_PAUSE_MS = 300;

/**
 * The search of a table that pages by cursor (FC 105 F2, T2.3): the box shows what the person
 * types at once, and `query` takes it, trimmed, once they pause, so the API is asked once per
 * search rather than once per key. `onSearch` runs when `query` changes, e.g. to go back to the
 * first page.
 *
 * @param texts - The `search` messages of the table.
 * @param onSearch - What the console does when the search it asks for changes.
 * @returns The `search` prop of the table and the words to send as `q`.
 */
export function useServerSearch(
  texts: SearchTexts,
  onSearch: () => void
): { search: TableSearch; query: string } {
  const [value, setValue] = useState('');
  const [query, setQuery] = useState('');
  // The newest `onSearch`, read when the pause ends (Next's React has no useEffectEvent yet).
  const searched = useRef(onSearch);
  useEffect(() => {
    searched.current = onSearch;
  });
  useEffect(() => {
    const words = value.trim();
    if (words === query) return;
    const timer = setTimeout(() => {
      setQuery(words);
      searched.current();
    }, SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [value, query]);
  return {
    search: {
      mode: 'server',
      value,
      onChange: setValue,
      label: texts.label,
      placeholder: texts.placeholder,
      clearLabel: texts.clear,
      noMatches: texts.noMatches,
    },
    query,
  };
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

/** What a node shows as text: its words, its numbers and those of the elements inside it. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return textOf(node.props.children);
  }
  return '';
}

/** A text without case and without accents, so «martinez» finds «Martínez». */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es-MX');
}

/**
 * The rows that hold the words (FC 105 T2.3, local search): a row of cells when any of them, or its
 * `searchText`, holds them; a group heading while one of its rows does; an edit in place always,
 * as the person is working in it.
 */
function matchingRows(rows: readonly DataRow[], words: string): DataRow[] {
  const wanted = fold(words);
  const kept: DataRow[] = [];
  let group: DataRow | null = null;
  for (const row of rows) {
    if ('group' in row) {
      group = row;
      continue;
    }
    const holds =
      'span' in row ||
      fold(`${textOf(row.cells)} ${row.searchText ?? ''}`).includes(wanted);
    if (!holds) continue;
    if (group !== null) kept.push(group);
    group = null;
    kept.push(row);
  }
  return kept;
}

/**
 * The search box of a table: a named search region with its field and, while it holds words, a
 * button that empties it. A console whose list is drawn as cards, not as a table, shows it on its
 * own with the `search` of {@link useServerSearch} (FC 105 F2).
 *
 * @param search - See {@link TableSearch}.
 */
export function SearchBox({ search }: Readonly<{ search: TableSearch }>) {
  const id = useId();
  return (
    <search className="flex w-full items-end gap-2">
      <div className="flex w-full flex-col gap-1">
        <label htmlFor={id} className="font-semibold">
          {search.label}
        </label>
        <div className="relative flex items-center">
          <Search
            aria-hidden="true"
            size={18}
            className="pointer-events-none absolute left-3 text-petroleo/70"
          />
          <input
            id={id}
            type="search"
            value={search.value}
            placeholder={search.placeholder}
            onChange={(event) => search.onChange(event.target.value)}
            // A table may sit inside a form (the rates of shipping): Enter searches, never sends it.
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
            className="min-h-11 w-full rounded-lg border border-petroleo/30 bg-white pr-3 pl-10"
          />
        </div>
      </div>
      {search.value !== '' && (
        <Button
          variant="ghost"
          icon={X}
          aria-label={search.clearLabel}
          onClick={() => search.onChange('')}
        />
      )}
    </search>
  );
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
 * What a list with nothing in it shows (FC 105 F5): its own words, after a decorative inbox. The
 * words name the state; the pictogram is hidden from assistive technology.
 *
 * @param children - The words of the empty list, as the console wrote them.
 */
export function EmptyList({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex items-center gap-2 text-petroleo/80">
      <Inbox aria-hidden="true" focusable="false" size={18} />
      {children}
    </div>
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
  const { search, empty } = props;
  const words = search?.value.trim() ?? '';
  // A list with nothing in it at all says so. A whole list has nothing to search yet; a list
  // searched by the API keeps its box, so clearing a search never takes the box from under the
  // person while the full list comes back.
  const nothing =
    props.rows.length === 0 && words === '' && empty !== undefined;
  if (nothing && search?.mode !== 'server')
    return <EmptyList>{empty}</EmptyList>;
  const rows =
    search?.mode === 'local' && words !== ''
      ? matchingRows(props.rows, words)
      : props.rows;
  const found = rows.some((row) => !('group' in row));
  let table: ReactNode = (
    <output className="flex items-center gap-2 text-petroleo/80">
      <SearchX aria-hidden="true" focusable="false" size={18} />
      {search?.noMatches}
    </output>
  );
  if (nothing) table = <EmptyList>{empty}</EmptyList>;
  else if (found || words === '') table = <TableBody {...props} rows={rows} />;
  if (search === undefined) return table;
  return (
    <div className="flex w-full flex-col gap-3">
      <SearchBox search={search} />
      {table}
    </div>
  );
}

/**
 * The table itself, with the rows the search kept.
 *
 * @param props - See {@link CardsProps} and {@link MatrixProps}.
 */
function TableBody(props: Readonly<CardsProps | MatrixProps>) {
  const {
    caption,
    captionVisible = false,
    rows,
    rowHeader = false,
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
  const matrix = props.responsive === 'matrix';
  const stack = STACK[props.stackBelow ?? 'sm'];
  const sticky = stickyHeader ? 'sticky top-[60px] z-10' : '';
  const pin = matrix ? PIN_BODY : '';
  const pinHeader = matrix ? PIN_HEADER : '';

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
            className={`${GROUP} ${matrix ? 'sticky left-0 z-10' : stack.groupCell} text-left`}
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
              <td key={column.id} className={`${HEADING} ${sticky}`} />
            ) : (
              <th
                key={column.id}
                scope="col"
                className={`${HEADING} ${sticky} ${index === 0 ? pinHeader : ''} ${column.align === 'end' ? 'text-right' : ''}`}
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
