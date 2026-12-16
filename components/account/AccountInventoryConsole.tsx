'use client';

import { type SubmitEvent, useId, useRef, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  type InventoryFailure,
  listMovements,
  listStock,
  recordMovement,
} from '@/lib/api/inventoryClient';
import {
  acceptableMovementReason,
  LOW_STOCK_BELOW,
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
import { ListState, useListPage } from './consoleParts';
import { DataTable, useServerSearch } from '../ui/DataTable';
import { SECTION_BUTTON, SECTION_LINK } from './sectionParts';
import { FIELD } from './usersShared';
import { WithThumb } from '../catalog/ProductThumb';

/** The words of the console (`account.inventory`). */
type InventoryTexts = Messages['account']['inventory'];

/** What every part of the console reads. */
interface Words {
  texts: InventoryTexts;
  pager: Messages['account']['cursorPager'];
  /** The word that introduces an example, and the one shown while a list arrives. */
  exampleLabel: string;
  loading: string;
  locale: Locale;
}

/** The words of a refusal: by name, the limit and the network; the rest generic. */
function failureText(texts: InventoryTexts, reason: InventoryFailure): string {
  if (reason === 'rate_limited') return texts.errors.RATE_LIMITED;
  if (reason === 'offline' || reason === 'timeout') return texts.errors.NETWORK;
  if (reason === 'PERMISSION_DENIED') return texts.errors.INV_FORBIDDEN;
  return reason in texts.errors
    ? texts.errors[reason as keyof InventoryTexts['errors']]
    : texts.errors.GENERIC;
}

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
      <button
        type="button"
        onClick={onBack}
        className={SECTION_LINK}
        disabled={busy}
      >
        {texts.form.back}
      </button>
      <h2 className="text-lg font-semibold">{texts.form.title}</h2>
      <p>
        <span className="font-semibold">{texts.form.productLabel}: </span>
        <WithThumb sku={product.sku}>
          {`${product.sku} · ${locale === 'en' ? product.nameEn : product.nameEs}`}
        </WithThumb>
      </p>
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
        <button
          type="submit"
          disabled={!ready || busy}
          aria-busy={busy}
          className={SECTION_BUTTON}
        >
          {busy ? texts.form.submitting : texts.form.submit}
        </button>
      </form>
    </section>
  );
}

/** The word of the state of a product in the stock list. */
function stateOf(texts: InventoryTexts, row: StockRow): string {
  if (!row.isActive) return texts.summary.retired;
  const available = row.stock - row.reservedStock;
  if (available <= 0) return texts.summary.outOfStockBadge;
  return available < LOW_STOCK_BELOW
    ? texts.summary.lowStockBadge
    : texts.summary.okBadge;
}

/** The buttons that apply the filters of a list or clear them. */
function FilterButtons({
  texts,
  onClear,
}: Readonly<{ texts: InventoryTexts; onClear: () => void }>) {
  return (
    <div className="flex flex-wrap gap-3">
      <button type="submit" className={SECTION_BUTTON}>
        {texts.filters.apply}
      </button>
      <button type="reset" onClick={onClear} className={SECTION_LINK}>
        {texts.filters.clear}
      </button>
    </div>
  );
}

/** «Existencias»: the stock of every product, and the way to its ledger and to a movement. */
function StockTab({
  words,
  canWrite,
  onLedger,
}: Readonly<{
  words: Words;
  canWrite: boolean;
  onLedger: (sku: string) => void;
}>) {
  const { texts, locale } = words;
  const [filters, setFilters] = useState({ lowStockOnly: false });
  const [chosen, setChosen] = useState<StockRow | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const stack = useCursorStack();
  const { search, query } = useServerSearch(texts.summary.search, stack.reset);
  const list = useListPage<StockRow, InventoryFailure>(
    (cursor) => listStock({ ...filters, q: query, lang: locale, cursor }),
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

  if (chosen) {
    return (
      <MovementForm
        words={words}
        product={chosen}
        onBack={() => setChosen(null)}
        onRecorded={(message) => {
          setChosen(null);
          setNote({ tone: 'success', text: message });
          list.reload();
        }}
      />
    );
  }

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
        <label className="flex items-center gap-2">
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
          columns={(
            [
              'sku',
              'product',
              'physical',
              'reserved',
              'available',
              'status',
              'actions',
            ] as const
          ).map((column) => texts.summary[column])}
          rows={list.page.items.map((row) => ({
            key: row.productId,
            cells: [
              row.sku,
              <WithThumb key="product" sku={row.sku}>
                {locale === 'en' ? row.nameEn : row.nameEs}
              </WithThumb>,
              row.stock,
              row.reservedStock,
              row.stock - row.reservedStock,
              stateOf(texts, row),
              <span key="actions" className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onLedger(row.sku)}
                  className={SECTION_LINK}
                >
                  {texts.summary.viewKardex}
                </button>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => {
                      setNote(null);
                      setChosen(row);
                    }}
                    className={SECTION_LINK}
                  >
                    {texts.summary.recordMovement}
                  </button>
                )}
              </span>,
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

/** What a movement points at: its order, its return, or nothing. */
function referenceOf(texts: InventoryTexts, row: MovementRow): string {
  const parts = [
    row.orderNumber &&
      fill(texts.kardex.openOrder, { orderNumber: row.orderNumber }),
    row.returnId && fill(texts.kardex.returnRef, { id: row.returnId }),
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
function LedgerTab({ words, sku }: Readonly<{ words: Words; sku: string }>) {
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
          columns={(
            [
              'date',
              'product',
              'type',
              'delta',
              'balance',
              'reason',
              'reference',
            ] as const
          ).map((column) => texts.kardex[column])}
          rows={list.page.items.map((row) => ({
            key: row.id,
            cells: [
              when.format(new Date(row.createdAt)),
              <WithThumb key="product" sku={row.sku}>
                {`${row.sku} · ${locale === 'en' ? row.nameEn : row.nameEs}`}
              </WithThumb>,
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

/** The two tabs of the console. */
const TABS = ['summary', 'kardex'] as const;

/**
 * «Inventario y Kardex» of `/cuenta/inventario/` (FC 084 F1): the stock of every product and the
 * append-only ledger of its movements. A movement by hand is offered only with
 * `inventory:write`, as a convenience: the API decides.
 *
 * @param canWrite - Whether the account may record movements.
 * @param words - The texts (`account.inventory`, `account.cursorPager`, the word that introduces
 *   an example and the one shown while a list arrives) and the language of the page, for names
 *   and dates.
 */
export function AccountInventoryConsole({
  canWrite,
  ...words
}: Readonly<Words & { canWrite: boolean }>) {
  const { texts } = words;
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
      <div
        role="tablist"
        aria-label={texts.title}
        className="flex flex-wrap gap-2"
      >
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`inventory-tab-${name}`}
            aria-selected={open.tab === name}
            aria-controls={`inventory-panel-${name}`}
            onClick={() => setOpen({ tab: name, sku: '' })}
            className={`tap-target rounded-lg px-4 ${open.tab === name ? 'bg-petroleo text-marfil' : 'border border-petroleo/40'}`}
          >
            {texts.tabs[name]}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`inventory-panel-${open.tab}`}
        aria-labelledby={`inventory-tab-${open.tab}`}
      >
        {open.tab === 'summary' ? (
          <StockTab
            words={words}
            canWrite={canWrite}
            onLedger={(sku) => setOpen({ tab: 'kardex', sku })}
          />
        ) : (
          <LedgerTab words={words} sku={open.sku} />
        )}
      </div>
    </div>
  );
}
