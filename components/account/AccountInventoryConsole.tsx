'use client';

import { ArrowLeft, ArrowLeftRight, Filter, FilterX } from 'lucide-react';
import { type SubmitEvent, useId, useRef, useState } from 'react';
import {
  type InventoryFailure,
  listMovements,
  listStock,
  recordMovement,
} from '@/lib/api/inventoryClient';
import {
  acceptableMovementReason,
  MANUAL_MOVEMENT_TYPES,
  type ManualMovementType,
  MAX_STOCK,
  MOVEMENT_TYPES,
  type MovementRow,
  type MovementType,
  REASON_MAX,
  signFits,
  type StockRow,
} from '@/lib/account/inventoryTypes';
import { fill } from '@/lib/catalog/format';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { CursorPager, useCursorStack } from '../ui/CursorPager';
import { Field } from '../ui/Field';
import { BatchReceiveForm } from './BatchReceiveForm';
import { ConsoleTabs, ListState, useListPage } from './consoleParts';
import {
  familyRows,
  type StockFamily,
  StockActions,
  type StockWords as Words,
  stateOf,
  storeName,
} from './InventoryFamilyRows';
import { DataTable, useServerSearch } from '../ui/DataTable';
import {
  failureText,
  type InventoryWords,
  StockTransfersPanel,
} from './StockTransfersPanel';
import {
  StorePicker,
  type StorePickerTexts,
  useReachedStores,
} from './StorePicker';
import { FIELD } from './usersShared';
import { groupFamilies } from './VariantPicker';
import { WithThumb } from '../catalog/ProductThumb';
import { Button } from '../ui/Button';

/** The words of the console (`account.inventory`). */
type InventoryTexts = InventoryWords['texts'];

/** The cell of the store of a row, only for whoever works in several (FC 131). */
const storeCell = (words: Words, id: number | undefined): string[] =>
  words.stores.length > 1 ? [storeName(words, id)] : [];

/** The heading of that column, under the same condition. */
const storeHeading = (words: Words): string[] =>
  words.stores.length > 1 ? [words.texts.store] : [];

/** How the lists of the console read a refusal, and the notice of a cursor gone stale. */
const refusalsOf = (texts: InventoryTexts) => ({
  describe: (reason: InventoryFailure) => failureText(texts, reason),
  invalidCursor: texts.errors.INVALID_CURSOR,
});

/** The projected balance of what is typed, or null while the form cannot be sent. */
function deltaOf(type: ManualMovementType, quantity: string): number | null {
  if (!/^-?\d+$/.test(quantity)) return null;
  const typed = Number(quantity);
  // Shrinkage is typed as the units that leave; the ledger keeps it as a negative change.
  if (type === 'SHRINKAGE') return typed > 0 ? -typed : null;
  return signFits(type, typed) && Math.abs(typed) <= MAX_STOCK ? typed : null;
}

/** The label, hint and example of the quantity, which change with the kind of movement. */
function quantityWords(texts: InventoryTexts, type: ManualMovementType) {
  const form = texts.form;
  if (type === 'STOCK_IN') {
    return [
      form.quantityLabelIn,
      form.quantityDescriptionIn,
      form.quantityExampleIn,
    ] as const;
  }
  if (type === 'SHRINKAGE') {
    return [
      form.quantityLabelOut,
      form.quantityDescriptionOut,
      form.quantityExampleOut,
    ] as const;
  }
  return [
    form.quantityLabelAdj,
    form.quantityDescriptionAdj,
    form.quantityExampleAdj,
  ] as const;
}

/**
 * The form of one movement of one product, the one of the row it was opened from (FC 084). The
 * key of idempotency is kept only to send again exactly what got no answer, so a movement already
 * recorded is not recorded twice; any answer, or any edit, starts a new request.
 * While it is sent the form names the product; once recorded, the list names it with its new
 * balance (FC 100 F1).
 */
function MovementForm({
  words,
  product,
  onRecorded,
  onBack,
}: Readonly<{
  words: Words;
  product: StockRow;
  onRecorded: (message: string) => void;
  onBack: () => void;
}>) {
  const { texts, locale, exampleLabel } = words;
  const base = useId();
  const [type, setType] = useState<ManualMovementType>('STOCK_IN');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);
  const unanswered = useRef<string | null>(null);

  const delta = deltaOf(type, quantity);
  const ready = delta !== null && acceptableMovementReason(reason);
  const [label, description, example] = quantityWords(texts, type);

  /** Applies an edit, which makes the next send a request of its own. */
  const edit = (apply: () => void) => {
    unanswered.current = null;
    apply();
  };

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice({
      tone: 'pending',
      text: fill(texts.form.recording, { sku: product.sku }),
    });
    const key = unanswered.current ?? crypto.randomUUID();
    const result = await recordMovement(
      {
        productId: product.productId,
        movementType: type,
        // The button is enabled only with a quantity the movement accepts.
        quantityDelta: delta as number,
        reason: reason.trim(),
        // The movement happens in the store of the row it was opened from (FC 131).
        ...(product.locationId === undefined
          ? {}
          : { locationId: product.locationId }),
      },
      key
    );
    setBusy(false);
    const lost =
      !result.ok &&
      (result.reason === 'offline' || result.reason === 'timeout');
    unanswered.current = lost ? key : null;
    if (result.ok) {
      onRecorded(
        fill(texts.form.success, {
          sku: product.sku,
          after: result.data.stockAfter,
        })
      );
    } else {
      setNotice({ tone: 'error', text: failureText(texts, result.reason) });
    }
  }

  return (
    <section className="flex max-w-md flex-col gap-4">
      <Button
        icon={ArrowLeft}
        type="button"
        onClick={onBack}
        variant="link"
        className="self-start"
        disabled={busy}
      >
        {texts.form.back}
      </Button>
      <h2 className="text-lg font-semibold">{texts.form.title}</h2>
      <p>
        <span className="font-semibold">{texts.form.productLabel}: </span>
        <WithThumb sku={product.sku}>
          {`${product.sku} · ${locale === 'en' ? product.nameEn : product.nameEs}`}
        </WithThumb>
      </p>
      {words.stores.length > 1 && (
        <p>
          <span className="font-semibold">{texts.store}: </span>
          {storeName(words, product.locationId)}
        </p>
      )}
      <p className="text-sm">
        {fill(texts.form.currentStock, {
          stock: product.stock,
          reserved: product.reservedStock,
          available: product.stock - product.reservedStock,
        })}
      </p>
      {notice && (
        <ActionNotice
          tone={notice.tone}
          message={notice.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNotice(null)}
        />
      )}
      <form
        noValidate
        aria-label={texts.form.title}
        onSubmit={(event) => void submit(event)}
        className="flex flex-col gap-4"
      >
        <Field
          id={`${base}-type`}
          label={texts.form.typeLabel}
          description={texts.form.typeDescription}
          example={texts.form.typeExample}
          exampleLabel={exampleLabel}
        >
          {(control) => (
            <select
              {...control}
              value={type}
              onChange={(event) =>
                edit(() => setType(event.target.value as ManualMovementType))
              }
              className={FIELD}
            >
              {MANUAL_MOVEMENT_TYPES.map((name) => (
                <option key={name} value={name}>
                  {texts.types[name]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          id={`${base}-quantity`}
          label={label}
          description={description}
          example={example}
          exampleLabel={exampleLabel}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              // An adjustment may be negative, and the numeric keypad of phones has no minus.
              inputMode={type === 'MANUAL_ADJUSTMENT' ? 'text' : 'numeric'}
              value={quantity}
              maxLength={8}
              onChange={(event) =>
                edit(() => setQuantity(event.target.value.trim()))
              }
              className={FIELD}
            />
          )}
        </Field>
        <Field
          id={`${base}-reason`}
          label={texts.form.reasonLabel}
          description={texts.form.reasonDescription}
          example={texts.form.reasonExample}
          exampleLabel={exampleLabel}
        >
          {(control) => (
            <input
              {...control}
              value={reason}
              maxLength={REASON_MAX}
              onChange={(event) => edit(() => setReason(event.target.value))}
              className={FIELD}
            />
          )}
        </Field>
        {delta !== null && (
          <output className="block">
            {fill(texts.form.preview, {
              before: product.stock,
              after: product.stock + delta,
              reserved: product.reservedStock,
            })}
          </output>
        )}
        <Button
          icon={ArrowLeftRight}
          type="submit"
          disabled={!ready || busy}
          aria-busy={busy}
          variant="primary"
          className="self-start"
        >
          {busy ? texts.form.submitting : texts.form.submit}
        </Button>
      </form>
    </section>
  );
}

/** The row of a product in a store. */
function stockRow(
  words: Words,
  row: StockRow,
  actions: Omit<Parameters<typeof StockActions>[0], 'texts' | 'row'>
) {
  const { texts, locale } = words;
  return {
    // A product has one row in each store.
    key: `${row.productId}-${row.locationId}`,
    cells: [
      row.sku,
      <WithThumb key="product" sku={row.sku}>
        {locale === 'en' ? row.nameEn : row.nameEs}
      </WithThumb>,
      ...storeCell(words, row.locationId),
      row.stock,
      row.reservedStock,
      row.stock - row.reservedStock,
      stateOf(texts, row),
      <StockActions key="actions" texts={texts} row={row} {...actions} />,
    ],
  };
}

/** The buttons that apply the filters of a list or clear them. */
function FilterButtons({
  texts,
  onClear,
}: Readonly<{ texts: InventoryTexts; onClear: () => void }>) {
  return (
    <div className="flex flex-wrap gap-3">
      <Button
        icon={Filter}
        type="submit"
        variant="primary"
        className="self-start"
      >
        {texts.filters.apply}
      </Button>
      <Button
        icon={FilterX}
        type="reset"
        onClick={onClear}
        variant="link"
        className="self-start"
      >
        {texts.filters.clear}
      </Button>
    </div>
  );
}

/**
 * «Existencias»: the stock of every product, one row per family (FC 148 F4), and the way to its ledger,
 * to a movement and to the merchandise of a whole family.
 */
function StockTab({
  words,
  storeTexts,
  store,
  canWrite,
  onLedger,
}: Readonly<{
  words: Words;
  storeTexts: StorePickerTexts;
  store: number | undefined;
  canWrite: boolean;
  onLedger: (sku: string) => void;
}>) {
  const { texts, locale } = words;
  const [filters, setFilters] = useState({ lowStockOnly: false });
  const [chosen, setChosen] = useState<StockRow | null>(null);
  const [receiving, setReceiving] = useState<StockFamily | null>(null);
  const [open, setOpen] = useState<readonly number[]>([]);
  const [note, setNote] = useState<NoticeState>(null);
  const stack = useCursorStack();
  const { search, query } = useServerSearch(texts.summary.search, stack.reset);
  const list = useListPage<StockRow, InventoryFailure>(
    (cursor) =>
      listStock({
        ...filters,
        q: query,
        lang: locale,
        locationId: store,
        cursor,
      }),
    stack,
    refusalsOf(texts),
    JSON.stringify([filters, query])
  );

  function show(next: typeof filters) {
    list.clear();
    stack.reset();
    setNote(null);
    setFilters(next);
    list.reload();
  }

  function apply(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    show({ lowStockOnly: data.has('low') });
  }

  /** A form ended: the list comes back and says what was saved. */
  function saved(message: string) {
    setChosen(null);
    setReceiving(null);
    setNote({ tone: 'success', text: message });
    list.reload();
  }

  if (chosen) {
    return (
      <MovementForm
        words={words}
        product={chosen}
        onBack={() => setChosen(null)}
        onRecorded={saved}
      />
    );
  }
  if (receiving) {
    return (
      <BatchReceiveForm
        words={words}
        storeTexts={storeTexts}
        family={receiving}
        store={store}
        onBack={() => setReceiving(null)}
        onReceived={saved}
      />
    );
  }

  const actions = {
    canWrite,
    onLedger,
    onMove: (row: StockRow) => {
      setNote(null);
      setChosen(row);
    },
  };
  const rowsOf = (
    entry: ReturnType<typeof groupFamilies<StockRow>>[number]
  ) => {
    if ('product' in entry) return [stockRow(words, entry.product, actions)];
    const { family, products } = entry;
    const isOpen = open.includes(family.id);
    return familyRows(family, products[0], {
      ...actions,
      words,
      store,
      open: isOpen,
      onToggle: () =>
        setOpen(
          isOpen ? open.filter((id) => id !== family.id) : [...open, family.id]
        ),
      onReceive: () => {
        setNote(null);
        setReceiving(family);
      },
    });
  };

  return (
    <section className="flex flex-col gap-4">
      {note && (
        <ActionNotice
          tone={note.tone}
          message={note.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
        />
      )}
      <form onSubmit={apply} className="flex max-w-md flex-col gap-3">
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            name="low"
            defaultChecked={filters.lowStockOnly}
            className="size-6"
          />
          {texts.filters.lowStockOnly}
        </label>
        <FilterButtons
          texts={texts}
          onClear={() => show({ lowStockOnly: false })}
        />
      </form>
      <ListState loading={words.loading} error={list.error} page={list.page} />
      {list.page && (
        <DataTable
          stackBelow="lg"
          caption={texts.summary.caption}
          search={search}
          busy={list.busy}
          empty={<p>{texts.summary.empty}</p>}
          columns={[
            texts.summary.sku,
            texts.summary.product,
            ...storeHeading(words),
            texts.summary.physical,
            texts.summary.reserved,
            texts.summary.available,
            texts.summary.status,
            texts.summary.actions,
          ]}
          rows={groupFamilies(list.page.items, query).flatMap(rowsOf)}
        />
      )}
      <CursorPager
        texts={words.pager}
        stack={stack}
        nextCursor={list.page?.nextCursor ?? null}
        truncated={list.page?.truncated}
      />
    </section>
  );
}

/** What a movement points at: its order, its return, its transfer, or nothing. */
function referenceOf(texts: InventoryTexts, row: MovementRow): string {
  const parts = [
    row.orderNumber &&
      fill(texts.kardex.openOrder, { orderNumber: row.orderNumber }),
    row.returnId && fill(texts.kardex.returnRef, { id: row.returnId }),
    row.transferId && fill(texts.transfers.number, { id: row.transferId }),
  ].filter(Boolean);
  return parts.join(' · ') || '—';
}

/**
 * The reason a person wrote. A movement the store writes on its own is already named by its
 * type, in the language of the page, so its internal note is not shown.
 */
const reasonOf = (row: MovementRow) =>
  (MANUAL_MOVEMENT_TYPES as readonly string[]).includes(row.movementType)
    ? (row.reason ?? '—')
    : '—';

/** «Kardex»: the movements, newest first, of every product or of one SKU. */
function LedgerTab({
  words,
  store,
  sku,
}: Readonly<{ words: Words; store: number | undefined; sku: string }>) {
  const { texts, locale, exampleLabel } = words;
  const base = useId();
  const [filters, setFilters] = useState<{ sku: string; type: string }>({
    sku,
    type: '',
  });
  const stack = useCursorStack();
  const { search, query } = useServerSearch(texts.kardex.search, stack.reset);
  const list = useListPage<MovementRow, InventoryFailure>(
    (cursor) =>
      listMovements({
        sku: filters.sku,
        movementType: (filters.type || undefined) as MovementType | undefined,
        q: query,
        lang: locale,
        locationId: store,
        cursor,
      }),
    stack,
    refusalsOf(texts),
    JSON.stringify([filters, query])
  );

  function show(next: typeof filters) {
    list.clear();
    stack.reset();
    setFilters(next);
    list.reload();
  }

  function apply(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    show({
      sku: (data.get('sku') as string).trim(),
      type: data.get('type') as string,
    });
  }

  const when = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  });

  return (
    <section className="flex flex-col gap-4">
      <form onSubmit={apply} className="flex max-w-md flex-col gap-3">
        <Field
          id={`${base}-sku`}
          label={texts.filters.skuLabel}
          description={texts.filters.skuDescription}
          example={texts.filters.skuExample}
          exampleLabel={exampleLabel}
        >
          {(control) => (
            <input
              {...control}
              name="sku"
              defaultValue={filters.sku}
              maxLength={64}
              className={FIELD}
            />
          )}
        </Field>
        <Field
          id={`${base}-type`}
          label={texts.filters.typeLabel}
          description={texts.filters.typeDescription}
          example={texts.filters.typeExample}
          exampleLabel={exampleLabel}
        >
          {(control) => (
            <select
              {...control}
              name="type"
              defaultValue={filters.type}
              className={FIELD}
            >
              <option value="">{texts.filters.allTypes}</option>
              {MOVEMENT_TYPES.map((name) => (
                <option key={name} value={name}>
                  {texts.types[name]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <FilterButtons
          texts={texts}
          onClear={() => show({ sku: '', type: '' })}
        />
      </form>
      <ListState loading={words.loading} error={list.error} page={list.page} />
      {list.page && (
        <DataTable
          stackBelow="lg"
          caption={texts.kardex.caption}
          search={search}
          busy={list.busy}
          empty={<p>{texts.kardex.empty}</p>}
          columns={[
            texts.kardex.date,
            texts.kardex.product,
            ...storeHeading(words),
            texts.kardex.type,
            texts.kardex.delta,
            texts.kardex.balance,
            texts.kardex.reason,
            texts.kardex.reference,
          ]}
          rows={list.page.items.map((row) => ({
            key: row.id,
            cells: [
              when.format(new Date(row.createdAt)),
              <WithThumb key="product" sku={row.sku}>
                {`${row.sku} · ${locale === 'en' ? row.nameEn : row.nameEs}`}
              </WithThumb>,
              ...storeCell(words, row.locationId),
              texts.types[row.movementType],
              row.quantityDelta > 0
                ? `+${row.quantityDelta}`
                : row.quantityDelta,
              `${row.stockBefore} → ${row.stockAfter}`,
              reasonOf(row),
              referenceOf(texts, row),
            ],
          }))}
        />
      )}
      <CursorPager
        texts={words.pager}
        stack={stack}
        nextCursor={list.page?.nextCursor ?? null}
        truncated={list.page?.truncated}
      />
    </section>
  );
}

/** The tabs of the console. */
const TABS = ['summary', 'kardex', 'transfers'] as const;

/**
 * «Inventario y Kardex» of `/cuenta/inventario/` (FC 084 F1): the stock of every product and the
 * append-only ledger of its movements. A movement by hand is offered only with
 * `inventory:write`, as a convenience: the API decides. Whoever works in several stores chooses one
 * above the tabs, or sees them all at once, and moves merchandise between them in «Traspasos»
 * (FC 131).
 *
 * @param storeTexts - `account.locations.picker` texts.
 * @param canWrite - Whether the account may record movements.
 * @param given - The texts (`account.inventory`, `account.cursorPager`, the word that introduces
 *   an example and the one shown while a list arrives) and the language of the page, for names
 *   and dates.
 */
export function AccountInventoryConsole({
  storeTexts,
  canWrite,
  ...given
}: Readonly<
  InventoryWords & { storeTexts: StorePickerTexts; canWrite: boolean }
>) {
  const { texts } = given;
  const reached = useReachedStores();
  const [store, setStore] = useState<number>();
  const words = { ...given, stores: reached.stores };
  const [open, setOpen] = useState<{
    tab: (typeof TABS)[number];
    sku: string;
  }>({ tab: 'summary', sku: '' });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{texts.title}</h2>
        <p className="text-petroleo/80">{texts.intro}</p>
      </div>
      <StorePicker
        texts={storeTexts}
        exampleLabel={given.exampleLabel}
        stores={reached.stores}
        value={store}
        onChange={setStore}
        every
      />
      <ConsoleTabs
        label={texts.title}
        prefix="inventory"
        tabs={TABS.map((name) => [name, texts.tabs[name]] as const)}
        open={open.tab}
        onOpen={(name) => setOpen({ tab: name, sku: '' })}
      >
        {/* Another store is another list: each tab starts again with it. */}
        {open.tab === 'summary' && (
          <StockTab
            key={store}
            words={words}
            storeTexts={storeTexts}
            store={store}
            canWrite={canWrite}
            onLedger={(sku) => setOpen({ tab: 'kardex', sku })}
          />
        )}
        {open.tab === 'kardex' && (
          <LedgerTab key={store} words={words} store={store} sku={open.sku} />
        )}
        {open.tab === 'transfers' && (
          <StockTransfersPanel
            key={store}
            words={words}
            canWrite={canWrite}
            reached={reached}
            store={store}
          />
        )}
      </ConsoleTabs>
    </div>
  );
}
