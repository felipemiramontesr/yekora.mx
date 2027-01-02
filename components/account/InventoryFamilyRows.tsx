'use client';

/**
 * The families in the list of stock (FC 148 F4): one row per family with the units of all its
 * variants, which opens to the grid of its sizes and colors in each store, each cell with what is
 * left and whether it runs low. What is shown of a family is always the whole of it, whatever the
 * page or its filters hold.
 *
 * @module
 */
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleSlash,
  History,
  PackagePlus,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { LOW_STOCK_BELOW, type StockRow } from '@/lib/account/inventoryTypes';
import type { LocationView } from '@/lib/account/locationTypes';
import { type InventoryFailure, listStock } from '@/lib/api/inventoryClient';
import { fill } from '@/lib/catalog/format';
import { WithThumb } from '../catalog/ProductThumb';
import { Button } from '../ui/Button';
import { DataTable } from '../ui/DataTable';
import { failureText, type InventoryWords } from './StockTransfersPanel';
import { axesOf } from './VariantPicker';

/** What the list of stock reads: its words and the stores of the session (FC 131). */
export interface StockWords extends InventoryWords {
  /** The active stores the session works in. */
  stores: readonly LocationView[];
}

/** What a family is called. */
export type StockFamily = NonNullable<StockRow['family']>;

/**
 * The name of the store of a row; its number while the stores are not known.
 *
 * @param words - The words of the console, with the stores of the session.
 * @param id - The store.
 * @returns The name to show.
 */
export const storeName = (words: StockWords, id: number | undefined): string =>
  words.stores.find((store) => store.id === id)?.name ?? `#${id}`;

/**
 * The name of a product or of a family, in the language of the page.
 *
 * @param words - The words of the console.
 * @param named - The product or the family.
 * @returns Its name.
 */
export const nameIn = (
  words: InventoryWords,
  named: Pick<StockRow, 'nameEs' | 'nameEn'>
): string => (words.locale === 'en' ? named.nameEn : named.nameEs);

/** The units of a row nobody has reserved. */
const availableOf = (row: Pick<StockRow, 'stock' | 'reservedStock'>): number =>
  row.stock - row.reservedStock;

/**
 * The word of the state of a product in the stock list.
 *
 * @param texts - `account.inventory` texts.
 * @param row - The product in a store.
 * @returns Retired, sold out, low or available.
 */
export function stateOf(texts: InventoryWords['texts'], row: StockRow): string {
  if (!row.isActive) return texts.summary.retired;
  const available = availableOf(row);
  if (available <= 0) return texts.summary.outOfStockBadge;
  return available < LOW_STOCK_BELOW
    ? texts.summary.lowStockBadge
    : texts.summary.okBadge;
}

/** The word of the state of a family: in how many of its combinations the stock is low. */
function familyStateOf(
  texts: InventoryWords['texts'],
  total: NonNullable<StockRow['familyStock']>
): string {
  if (total.variants === 0) return texts.summary.retired;
  if (availableOf(total) <= 0) return texts.summary.outOfStockBadge;
  return total.low > 0
    ? fill(texts.families.lowIn, { n: total.low })
    : texts.summary.okBadge;
}

/** Every row of a family, page after page: the list is asked by its name and may bring others. */
async function readFamily(
  family: StockFamily,
  locationId: number | undefined,
  cursor?: string
): Promise<
  { ok: true; rows: StockRow[] } | { ok: false; reason: InventoryFailure }
> {
  const page = await listStock({ q: family.nameEs, locationId, cursor });
  if (!page.ok) return page;
  const rows = page.data.items.filter((row) => row.family?.id === family.id);
  const { nextCursor } = page.data;
  if (nextCursor === null) return { ok: true, rows };
  const rest = await readFamily(family, locationId, nextCursor);
  return rest.ok ? { ok: true, rows: [...rows, ...rest.rows] } : rest;
}

/**
 * The whole of a family in one store, or in every one the session reaches, read when it is opened.
 *
 * @param words - The words of the console, for a refusal.
 * @param family - The family.
 * @param locationId - The store, or none for every one.
 * @returns The rows, null while they arrive, and why they could not be read.
 */
export function useWholeFamily(
  words: InventoryWords,
  family: StockFamily,
  locationId: number | undefined
): { rows: readonly StockRow[] | null; error: string | null } {
  const { texts } = words;
  const [state, setState] = useState<ReturnType<typeof useWholeFamily>>({
    rows: null,
    error: null,
  });
  useEffect(() => {
    let current = true;
    void readFamily(family, locationId).then((result) => {
      if (!current) return;
      setState(
        result.ok
          ? { rows: result.rows, error: null }
          : { rows: null, error: failureText(texts, result.reason) }
      );
    });
    return () => {
      current = false;
    };
    // A family is the same while its id is: each page of the list brings a new object.
  }, [family.id, locationId, texts]);
  return state;
}

/**
 * The grid of a family in one store: a row for each value of the axis that has more, a column for each
 * value of the other, so it never grows wider than the page. A combination that is not made is a dash.
 *
 * @param words - The words of the console.
 * @param caption - What the grid holds.
 * @param rows - The variants of the family in that store.
 * @param children - What a cell shows of its variant.
 */
export function FamilyGrid({
  words,
  caption,
  rows,
  children,
}: Readonly<{
  words: InventoryWords;
  caption: string;
  rows: readonly StockRow[];
  children: (row: StockRow) => ReactNode;
}>) {
  const axes = axesOf(rows, words.locale);
  const [down, across] = axes.toSorted(
    (a, b) => b.values.length - a.values.length
  );
  const cellOf = (codes: readonly string[]) => {
    const made = rows.find(({ values = [] }) =>
      codes.every((code) =>
        values.some(({ valueId }) => String(valueId) === code)
      )
    );
    return made ? children(made) : '—';
  };
  return (
    // The title of the grid keeps off the rounded edge, and takes the whole width once it stacks.
    <div className="[&_caption]:px-3 [&_caption]:pt-2 max-lg:[&_caption]:block">
      <DataTable
        caption={caption}
        captionVisible
        rowHeader
        stackBelow="lg"
        columns={[
          down.groupName,
          ...(across?.values.map(({ valueName }) => valueName) ?? [
            words.texts.summary.available,
          ]),
        ]}
        rows={down.values.map(({ valueCode, valueName }) => ({
          key: valueCode,
          cells: [
            valueName,
            ...(across?.values.map((column) =>
              cellOf([valueCode, column.valueCode])
            ) ?? [cellOf([valueCode])]),
          ],
        }))}
      />
    </div>
  );
}

/** What can be done from the list with one product of one store. */
interface RowActions {
  canWrite: boolean;
  onLedger: (sku: string) => void;
  onMove: (row: StockRow) => void;
}

/**
 * The buttons of one product of the list: its ledger and, for who may, a movement.
 *
 * @param texts - `account.inventory` texts.
 * @param row - The product in a store.
 * @param canWrite - Whether the account may record movements.
 * @param onLedger - Opens the ledger of a SKU.
 * @param onMove - Opens the form of a movement.
 */
export function StockActions({
  texts,
  row,
  canWrite,
  onLedger,
  onMove,
}: Readonly<RowActions & { texts: InventoryWords['texts']; row: StockRow }>) {
  return (
    <span className="flex flex-wrap gap-3">
      <Button
        icon={History}
        onClick={() => onLedger(row.sku)}
        variant="link"
        className="self-start"
      >
        {texts.summary.viewKardex}
      </Button>
      {canWrite && (
        <Button
          icon={ArrowLeftRight}
          onClick={() => onMove(row)}
          variant="link"
          className="self-start"
        >
          {texts.summary.recordMovement}
        </Button>
      )}
    </span>
  );
}

/** The pictogram of a state, beside its word. */
function iconOf(row: StockRow) {
  const available = availableOf(row);
  if (!row.isActive || available <= 0) return CircleSlash;
  return available < LOW_STOCK_BELOW ? TriangleAlert : CircleCheck;
}

/** What the list knows of one combination, with what can be done with it. */
function CombinationDetail({
  words,
  row,
  ...actions
}: Readonly<RowActions & { words: StockWords; row: StockRow }>) {
  const { texts } = words;
  const facts = [
    [texts.summary.sku, row.sku],
    [texts.families.barcode, row.barcode ?? '—'],
    ...(words.stores.length > 1
      ? [[texts.store, storeName(words, row.locationId)]]
      : []),
    [texts.summary.physical, row.stock],
    [texts.summary.reserved, row.reservedStock],
    [texts.summary.available, availableOf(row)],
    [texts.summary.status, stateOf(texts, row)],
  ];
  return (
    <div className="flex flex-col gap-2">
      <p className="font-semibold">{nameIn(words, row)}</p>
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {facts.map(([label, value]) => (
          <div key={label} className="flex gap-1">
            <dt className="font-semibold">{label}:</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <StockActions texts={texts} row={row} {...actions} />
    </div>
  );
}

/**
 * The open family: one grid per store, whose cells say what is left of each combination and open what
 * is known of it.
 */
function FamilyStock({
  words,
  family,
  store,
  ...actions
}: Readonly<
  RowActions & {
    words: StockWords;
    family: StockFamily;
    store: number | undefined;
  }
>) {
  const { texts } = words;
  const t = texts.families;
  const { rows, error } = useWholeFamily(words, family, store);
  const [picked, setPicked] = useState<StockRow | null>(null);
  if (error !== null) {
    return (
      <p role="alert" className="text-red-800">
        {error}
      </p>
    );
  }
  if (rows === null) return <output className="block">{words.loading}</output>;
  const name = nameIn(words, family);
  return (
    <div className="flex flex-col gap-4">
      {[...new Set(rows.map((row) => row.locationId))].map((id) => (
        <FamilyGrid
          key={id}
          words={words}
          caption={
            words.stores.length > 1
              ? fill(t.gridIn, { name, store: storeName(words, id) })
              : fill(t.grid, { name })
          }
          rows={rows.filter((row) => row.locationId === id)}
        >
          {(row) => (
            <Button
              icon={iconOf(row)}
              variant="ghost"
              size="sm"
              aria-pressed={picked === row}
              className="aria-pressed:bg-petroleo/10"
              aria-label={fill(t.cell, {
                name: nameIn(words, row),
                n: availableOf(row),
                state: stateOf(texts, row),
              })}
              onClick={() => setPicked(row)}
            >
              <span className="tabular-nums">{availableOf(row)}</span>
              {stateOf(texts, row) !== texts.summary.okBadge && (
                <>
                  {' '}
                  <span className="text-xs font-normal">
                    {stateOf(texts, row)}
                  </span>
                </>
              )}
            </Button>
          )}
        </FamilyGrid>
      ))}
      <div aria-live="polite">
        {picked ? (
          <CombinationDetail words={words} row={picked} {...actions} />
        ) : (
          <p>{t.pick}</p>
        )}
      </div>
    </div>
  );
}

/**
 * The rows a family takes in the list: its own and, while it is open, its grids.
 *
 * @param family - The family.
 * @param first - One of its variants in the list, which carries the totals of the family.
 * @param view - The words, the store of the list, whether the family is open and what can be done.
 * @returns The rows, for {@link DataTable}.
 */
export function familyRows(
  family: StockFamily,
  first: StockRow,
  view: RowActions & {
    words: StockWords;
    store: number | undefined;
    open: boolean;
    onToggle: () => void;
    onReceive: () => void;
  }
) {
  const { words, store, open, onToggle, onReceive, ...actions } = view;
  const { texts } = words;
  const t = texts.families;
  const name = nameIn(words, family);
  // The API sends both or neither.
  const total = first.familyStock as NonNullable<StockRow['familyStock']>;
  const word = open ? t.hide : t.show;
  const row = {
    key: `family-${family.id}`,
    cells: [
      total.variants === 1
        ? t.combinationOne
        : fill(t.combinations, { n: total.variants }),
      <WithThumb key="product" sku={first.sku}>
        <strong>{name}</strong>
      </WithThumb>,
      ...(words.stores.length > 1
        ? [store === undefined ? t.everyStore : storeName(words, store)]
        : []),
      total.stock,
      total.reservedStock,
      availableOf(total),
      familyStateOf(texts, total),
      <span key="actions" className="flex flex-wrap gap-3">
        <Button
          icon={open ? ChevronUp : ChevronDown}
          aria-expanded={open}
          aria-label={`${word}: ${name}`}
          onClick={onToggle}
          variant="link"
        >
          {word}
        </Button>
        {actions.canWrite && total.variants > 0 && (
          <Button
            icon={PackagePlus}
            aria-label={`${t.receive.open}: ${name}`}
            onClick={onReceive}
            variant="link"
          >
            {t.receive.open}
          </Button>
        )}
      </span>,
    ],
  };
  return open
    ? [
        row,
        {
          key: `grid-${family.id}`,
          span: (
            <FamilyStock
              words={words}
              family={family}
              store={store}
              {...actions}
            />
          ),
        },
      ]
    : [row];
}
