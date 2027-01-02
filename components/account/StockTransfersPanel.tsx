'use client';

/**
 * «Traspasos» of the inventory (FC 131 F1, K-136): asking another store for merchandise, sending
 * it, and receiving it complete or with units missing. The units leave the origin when they are
 * sent and enter the destination when they are received, so what is lost on the way is never taken
 * off again: the panel says so instead of leaving someone to record shrinkage for it (C4).
 *
 * What each person is offered follows the stores they work in, only as a convenience: the API
 * decides every step, and that whoever sent is not who receives.
 *
 * @module
 */
import {
  ArrowLeft,
  Check,
  PackageCheck,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { type SubmitEvent, useEffect, useId, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  acceptableMovementReason,
  MAX_STOCK,
  REASON_MAX,
  type StockRow,
} from '@/lib/account/inventoryTypes';
import type { LocationName } from '@/lib/account/locationTypes';
import {
  TRANSFER_STATUSES,
  type TransferStatus,
  type TransferView,
} from '@/lib/account/transferTypes';
import { type InventoryFailure, listStock } from '@/lib/api/inventoryClient';
import { listLocationDirectory } from '@/lib/api/locationsClient';
import {
  listTransfers,
  receiveTransfer,
  requestTransfer,
  stepTransfer,
  type TransfersFailure,
} from '@/lib/api/transfersClient';
import { fill } from '@/lib/catalog/format';
import { WithThumb } from '../catalog/ProductThumb';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Button } from '../ui/Button';
import { CursorPager, useCursorStack } from '../ui/CursorPager';
import { EmptyList, SearchBox, useServerSearch } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';
import {
  ListState,
  useKeyedWrite,
  useListPage,
  WriteNotice,
} from './consoleParts';
import type { ReachedStores } from './StorePicker';
import { FoundProducts } from './VariantPicker';
import { FIELD } from './usersShared';

/** The words of the inventory (`account.inventory`), with those of the transfers inside. */
type InventoryTexts = Messages['account']['inventory'];

/** What every part of the inventory reads. */
export interface InventoryWords {
  texts: InventoryTexts;
  pager: Messages['account']['cursorPager'];
  /** The word that introduces an example, and the one shown while a list arrives. */
  exampleLabel: string;
  loading: string;
  locale: Locale;
}

/**
 * The words of a refusal of the inventory: by name, the limit and the network; the rest generic.
 *
 * @param texts - `account.inventory` texts.
 * @param reason - Why the request failed.
 * @returns The text to show.
 */
export function failureText(
  texts: InventoryTexts,
  reason: InventoryFailure | TransfersFailure
): string {
  if (reason === 'rate_limited') return texts.errors.RATE_LIMITED;
  if (reason === 'offline' || reason === 'timeout') return texts.errors.NETWORK;
  if (reason === 'PERMISSION_DENIED') return texts.errors.INV_FORBIDDEN;
  return reason in texts.errors
    ? texts.errors[reason as keyof InventoryTexts['errors']]
    : texts.errors.GENERIC;
}

/** The name of a product in the language of the page. */
const nameOf = (
  product: Pick<StockRow, 'nameEs' | 'nameEn'>,
  locale: Locale
): string => (locale === 'en' ? product.nameEn : product.nameEs);

/**
 * The whole units typed.
 *
 * @param typed - What was typed.
 * @param least - The fewest allowed.
 * @param most - The most allowed.
 * @returns The units, or null when they are not between both limits.
 */
export function unitsOf(
  typed: string,
  least: number,
  most: number
): number | null {
  if (!/^\d{1,7}$/.test(typed)) return null;
  const units = Number(typed);
  return units >= least && units <= most ? units : null;
}

/** A step of a transfer that is already there. */
type Step = 'dispatch' | 'cancel' | 'receive';

/** The pictogram of each step. */
const ICONS = { dispatch: Send, cancel: X, receive: PackageCheck } as const;

/** What a transfer offers its reader, or what it waits for. */
function turnOf(
  transfer: TransferView,
  words: InventoryWords,
  reaches: ReachedStores['reaches']
): { steps: Step[]; waits: string | null } {
  const t = words.texts.transfers;
  const origin = reaches(transfer.fromLocationId);
  if (transfer.status === 'REQUESTED') {
    return origin
      ? { steps: ['dispatch', 'cancel'], waits: null }
      : {
          steps: ['cancel'],
          waits: fill(t.waitOrigin, { store: transfer.fromLocationName }),
        };
  }
  if (transfer.status !== 'IN_TRANSIT') return { steps: [], waits: null };
  if (!reaches(transfer.toLocationId)) {
    const store = transfer.toLocationName;
    return { steps: [], waits: fill(t.waitDestination, { store }) };
  }
  return transfer.dispatchedByYou
    ? { steps: [], waits: t.fourEyes }
    : { steps: ['receive'], waits: null };
}

/** What every form of one transfer needs. */
interface StepProps {
  words: InventoryWords;
  transfer: TransferView;
  onDone: (message: string) => void;
  onBack: () => void;
}

/** What a write of one transfer waits for, says and refuses. */
function useStep({ words, transfer }: Pick<StepProps, 'words' | 'transfer'>) {
  const { texts } = words;
  const write = useKeyedWrite<TransfersFailure>((reason) =>
    failureText(texts, reason)
  );
  const notice = (
    <WriteNotice
      write={write}
      working={fill(texts.transfers.working, { id: transfer.id })}
      dismissLabel={texts.dismiss}
    />
  );
  return { write, notice };
}

/** Sends or cancels a transfer, once the person says yes to what it will cause. */
function ConfirmStep({
  words,
  transfer,
  step,
  onDone,
  onBack,
}: Readonly<StepProps & { step: 'dispatch' | 'cancel' }>) {
  const t = words.texts.transfers;
  const { write, notice } = useStep({ words, transfer });
  const names = {
    id: transfer.id,
    from: transfer.fromLocationName,
    to: transfer.toLocationName,
  };

  async function confirm() {
    const after = await write.send((key) =>
      stepTransfer(transfer.id, step, key)
    );
    if (after) onDone(fill(t.done[step], names));
  }

  return (
    <div className="flex flex-col gap-3">
      <p>{fill(t.ask[step], names)}</p>
      {notice}
      <div className="flex flex-wrap gap-3">
        <Button
          icon={ICONS[step]}
          variant={step === 'cancel' ? 'danger' : 'primary'}
          disabled={write.busy}
          onClick={() => void confirm()}
        >
          {t.confirm}
        </Button>
        <Button icon={ArrowLeft} disabled={write.busy} onClick={onBack}>
          {t.back}
        </Button>
      </div>
    </div>
  );
}

/**
 * Receives a transfer: the units counted of each product, never filled in beforehand so they are
 * really counted, and why some are missing as soon as one count is short.
 */
function ReceiveForm({ words, transfer, onDone, onBack }: Readonly<StepProps>) {
  const t = words.texts.transfers;
  const { exampleLabel } = words;
  const base = useId();
  const [typed, setTyped] = useState<Readonly<Record<number, string>>>({});
  const [reason, setReason] = useState('');
  const { write, notice } = useStep({ words, transfer });
  const counted = transfer.items.map((item) => ({
    ...item,
    units: unitsOf(typed[item.productId] ?? '', 0, item.quantityRequested),
  }));
  const short = counted.some(
    (item) => item.units !== null && item.units < item.quantityRequested
  );
  const ready =
    counted.every((item) => item.units !== null) &&
    (!short || acceptableMovementReason(reason));

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const after = await write.send((key) =>
      receiveTransfer(
        transfer.id,
        {
          items: counted.map((item) => ({
            productId: item.productId,
            // The button is enabled only once every product has its count.
            quantityReceived: item.units as number,
          })),
          ...(short ? { discrepancyNote: reason.trim() } : {}),
        },
        key
      )
    );
    if (!after) return;
    const done = after.status === 'DISCREPANCY' ? 'discrepancy' : 'receive';
    onDone(fill(t.done[done], { id: after.id, to: after.toLocationName }));
  }

  return (
    <form
      noValidate
      aria-label={fill(t.receive.title, { id: transfer.id })}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-md flex-col gap-3"
    >
      <p>{t.receive.intro}</p>
      {counted.map((item) => (
        <TextField
          key={item.productId}
          id={`${base}-${item.productId}`}
          label={fill(t.receive.units, { sku: item.sku })}
          description={fill(t.receive.unitsDescription, {
            units: item.quantityRequested,
          })}
          example={fill(t.receive.unitsExample, {
            units: item.quantityRequested,
          })}
          exampleLabel={exampleLabel}
          input={{
            inputMode: 'numeric',
            autoComplete: 'off',
            maxLength: 7,
            value: typed[item.productId] ?? '',
            onChange: (event) => {
              write.edited();
              const units = event.target.value.trim();
              setTyped((now) => ({ ...now, [item.productId]: units }));
            },
          }}
        />
      ))}
      {short && (
        <>
          <TextField
            id={`${base}-note`}
            label={t.receive.note}
            description={t.receive.noteDescription}
            example={t.receive.noteExample}
            exampleLabel={exampleLabel}
            input={{
              value: reason,
              maxLength: REASON_MAX,
              autoComplete: 'off',
              onChange: (event) => {
                write.edited();
                setReason(event.target.value);
              },
            }}
          />
          <LossNote words={words} id={transfer.id} />
        </>
      )}
      {notice}
      <div className="flex flex-wrap gap-3">
        <Button
          icon={Check}
          type="submit"
          variant="primary"
          disabled={!ready || write.busy}
        >
          {t.receive.submit}
        </Button>
        <Button icon={ArrowLeft} disabled={write.busy} onClick={onBack}>
          {t.back}
        </Button>
      </div>
    </form>
  );
}

/** What to do, and not to do, about the units that did not arrive (C4). */
function LossNote({
  words,
  id,
}: Readonly<{ words: InventoryWords; id: number }>) {
  return (
    <p className="rounded-xl border-2 border-amber-700 bg-amber-50 p-4">
      {fill(words.texts.transfers.lossNote, { id })}
    </p>
  );
}

/** One transfer: its route, its merchandise, its dates and the step it offers its reader. */
function TransferCard({
  words,
  transfer,
  canWrite,
  reaches,
  onDone,
}: Readonly<{
  words: InventoryWords;
  transfer: TransferView;
  canWrite: boolean;
  reaches: ReachedStores['reaches'];
  onDone: (message: string) => void;
}>) {
  const t = words.texts.transfers;
  const [step, setStep] = useState<Step | null>(null);
  const when = new Intl.DateTimeFormat(words.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  });
  const turn = turnOf(transfer, words, reaches);
  const dates = (
    [
      [t.askedAt, transfer.createdAt],
      [t.sentAt, transfer.dispatchedAt],
      [t.receivedAt, transfer.receivedAt],
      [t.cancelledAt, transfer.cancelledAt],
    ] as const
  ).flatMap(([text, date]) =>
    date === null ? [] : [fill(text, { date: when.format(new Date(date)) })]
  );
  const forms: StepProps = {
    words,
    transfer,
    onBack: () => setStep(null),
    onDone: (message) => {
      setStep(null);
      onDone(message);
    },
  };

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-petroleo/20 bg-white/60 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold">
          {fill(t.number, { id: transfer.id })}
        </h3>
        <span className="rounded-full border border-petroleo/40 px-3 text-sm font-semibold">
          {t.stages[transfer.status]}
        </span>
      </div>
      <p className="font-semibold">
        {fill(t.route, {
          from: transfer.fromLocationName,
          to: transfer.toLocationName,
        })}
      </p>
      <p className="text-sm text-petroleo/80">{dates.join(' · ')}</p>
      <p>
        <span className="font-semibold">{t.reasonLabel}: </span>
        {transfer.reason}
      </p>
      <div>
        <p className="font-semibold">{t.itemsLabel}</p>
        <ul className="mt-1 flex flex-col gap-2">
          {transfer.items.map((item) => (
            <li key={item.productId}>
              <WithThumb sku={item.sku}>
                {`${item.sku} · ${nameOf(item, words.locale)} · ${
                  item.quantityReceived === null
                    ? fill(t.itemAsked, { units: item.quantityRequested })
                    : fill(t.itemReceived, {
                        received: item.quantityReceived,
                        units: item.quantityRequested,
                      })
                }`}
              </WithThumb>
            </li>
          ))}
        </ul>
      </div>
      {transfer.discrepancyNote !== null && (
        <p>
          <span className="font-semibold">{t.noteLabel}: </span>
          {transfer.discrepancyNote}
        </p>
      )}
      {transfer.status === 'DISCREPANCY' && (
        <LossNote words={words} id={transfer.id} />
      )}
      {canWrite && turn.waits !== null && <p>{turn.waits}</p>}
      {canWrite && step === null && turn.steps.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {turn.steps.map((name) => (
            <Button
              key={name}
              icon={ICONS[name]}
              variant={name === 'cancel' ? 'secondary' : 'primary'}
              onClick={() => setStep(name)}
            >
              {t.steps[name]}
            </Button>
          ))}
        </div>
      )}
      {step === 'receive' && <ReceiveForm {...forms} />}
      {(step === 'dispatch' || step === 'cancel') && (
        <ConfirmStep key={step} {...forms} step={step} />
      )}
    </li>
  );
}

/** One of the two stores of a transfer. */
function StoreField({
  words,
  end,
  stores,
  value,
  onChange,
}: Readonly<{
  words: InventoryWords;
  end: 'from' | 'to';
  stores: readonly LocationName[];
  value: number | undefined;
  onChange: (store: number | undefined) => void;
}>) {
  const id = useId();
  const t = words.texts.transfers.request;
  return (
    <Field
      id={id}
      label={t[end]}
      description={t[`${end}Description`]}
      example={t[`${end}Example`]}
      exampleLabel={words.exampleLabel}
    >
      {(control) => (
        <select
          {...control}
          value={value ?? ''}
          onChange={(event) =>
            onChange(Number(event.target.value) || undefined)
          }
          className={FIELD}
        >
          <option value="">{t.choose}</option>
          {stores.map((store) => (
            <option key={store.id} value={store.id}>
              {store.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/**
 * Finds the products to move by SKU, name or bar code; a family is one line that opens to choose the size
 * and the color (FC 148 F4). What each one has available is said only when the
 * person works at the origin: the stock of another store is not theirs to see.
 */
function ProductFinder({
  words,
  source,
  showStock,
  onAdd,
}: Readonly<{
  words: InventoryWords;
  /** The store whose list is searched. */
  source: number;
  showStock: boolean;
  onAdd: (product: StockRow) => void;
}>) {
  const { texts, locale } = words;
  const t = texts.transfers.request;
  const [found, setFound] = useState<readonly StockRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { search, query } = useServerSearch(t.search, () => undefined);

  useEffect(() => {
    setFound(null);
    setError(null);
    if (query === '') return;
    let current = true;
    void listStock({ q: query, lang: locale, locationId: source }).then(
      (result) => {
        if (!current) return;
        if (result.ok) setFound(result.data.items);
        else setError(failureText(texts, result.reason));
      }
    );
    return () => {
      current = false;
    };
  }, [query, source, locale, texts]);

  return (
    <div className="flex flex-col gap-3">
      <SearchBox search={search} />
      {error !== null && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      {found?.length === 0 && (
        <output className="block">{search.noMatches}</output>
      )}
      {found !== null && found.length > 0 && (
        <FoundProducts
          products={found}
          asked={query}
          texts={texts.variants}
          locale={locale}
          unitsOf={(product) =>
            showStock ? product.stock - product.reservedStock : undefined
          }
        >
          {(product) => (
            <>
              <WithThumb sku={product.sku}>
                {[
                  product.sku,
                  nameOf(product, locale),
                  ...(showStock
                    ? [
                        fill(t.available, {
                          n: product.stock - product.reservedStock,
                        }),
                      ]
                    : []),
                ].join(' · ')}
              </WithThumb>
              <Button
                icon={Plus}
                aria-label={`${t.add}: ${product.sku}`}
                onClick={() => onAdd(product)}
              >
                {t.add}
              </Button>
            </>
          )}
        </FoundProducts>
      )}
    </div>
  );
}

/** One product of the transfer being asked for, with the units as typed. */
interface Line {
  product: StockRow;
  units: string;
}

/**
 * Asks for a transfer. Both stores come from the directory, so a person of one store can ask any
 * other; the second list offers only what makes the pair valid: another store, and one the person
 * works in when the first is not.
 */
function RequestForm({
  words,
  directory,
  reached,
  onDone,
  onBack,
}: Readonly<{
  words: InventoryWords;
  directory: readonly LocationName[];
  reached: ReachedStores;
  onDone: (message: string) => void;
  onBack: () => void;
}>) {
  const { texts, exampleLabel, locale } = words;
  const t = texts.transfers.request;
  const base = useId();
  const [from, setFrom] = useState<number>();
  const [to, setTo] = useState<number>();
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<readonly Line[]>([]);
  const write = useKeyedWrite<TransfersFailure>((failure) =>
    failureText(texts, failure)
  );
  const fromMine = from !== undefined && reached.reaches(from);
  const destinations = directory.filter(
    (store) => store.id !== from && (fromMine || reached.reaches(store.id))
  );
  const target = destinations.find((store) => store.id === to)?.id;
  const asked = lines.map((line) => ({
    productId: line.product.productId,
    quantity: unitsOf(line.units, 1, MAX_STOCK),
  }));
  const ready =
    from !== undefined &&
    target !== undefined &&
    acceptableMovementReason(reason) &&
    asked.length > 0 &&
    asked.every((line) => line.quantity !== null);

  /** Applies an edit, which makes the next send a request of its own. */
  const edit = (apply: () => void) => {
    write.edited();
    apply();
  };

  /** Changes the units of one line. */
  const count = (productId: number, units: string) =>
    edit(() =>
      setLines((now) =>
        now.map((line) =>
          line.product.productId === productId ? { ...line, units } : line
        )
      )
    );

  /** Takes a product off the transfer. */
  const drop = (product: StockRow) =>
    edit(() =>
      setLines((now) => now.filter((line) => line.product !== product))
    );

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    // The button is enabled only with both stores and the units of every product.
    const input = {
      fromLocationId: from as number,
      toLocationId: target as number,
      reason: reason.trim(),
      items: asked as { productId: number; quantity: number }[],
    };
    const created = await write.send((key) => requestTransfer(input, key));
    if (!created) return;
    onDone(fill(t.done, { id: created.id, from: created.fromLocationName }));
  }

  return (
    <form
      noValidate
      aria-label={t.title}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-xl flex-col gap-4"
    >
      <h3 className="text-lg font-semibold">{t.title}</h3>
      <StoreField
        words={words}
        end="from"
        stores={directory}
        value={from}
        onChange={(store) => edit(() => setFrom(store))}
      />
      {from !== undefined && (
        <StoreField
          words={words}
          end="to"
          stores={destinations}
          value={target}
          onChange={(store) => edit(() => setTo(store))}
        />
      )}
      {from !== undefined && target !== undefined && (
        <ProductFinder
          words={words}
          source={fromMine ? from : target}
          showStock={fromMine}
          onAdd={(product) =>
            edit(() =>
              setLines((now) =>
                now.some((line) => line.product.productId === product.productId)
                  ? now
                  : [...now, { product, units: '' }]
              )
            )
          }
        />
      )}
      <div className="flex flex-col gap-3">
        <p className="font-semibold">{t.lines}</p>
        {lines.length === 0 && <p>{t.noLines}</p>}
        {lines.map(({ product, units }) => (
          <div key={product.productId} className="flex flex-col gap-1">
            <WithThumb sku={product.sku}>{nameOf(product, locale)}</WithThumb>
            <TextField
              id={`${base}-${product.productId}`}
              label={fill(t.units, { sku: product.sku })}
              description={t.unitsDescription}
              example={t.unitsExample}
              exampleLabel={exampleLabel}
              input={{
                inputMode: 'numeric',
                autoComplete: 'off',
                maxLength: 7,
                value: units,
                onChange: (event) =>
                  count(product.productId, event.target.value.trim()),
              }}
            />
            <Button
              icon={Trash2}
              variant="link"
              className="self-start"
              aria-label={`${t.remove}: ${product.sku}`}
              onClick={() => drop(product)}
            >
              {t.remove}
            </Button>
          </div>
        ))}
      </div>
      <TextField
        id={`${base}-reason`}
        label={t.reason}
        description={t.reasonDescription}
        example={t.reasonExample}
        exampleLabel={exampleLabel}
        input={{
          value: reason,
          maxLength: REASON_MAX,
          autoComplete: 'off',
          onChange: (event) => edit(() => setReason(event.target.value)),
        }}
      />
      <WriteNotice
        write={write}
        working={t.working}
        dismissLabel={texts.dismiss}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          icon={Send}
          type="submit"
          variant="primary"
          disabled={!ready || write.busy}
        >
          {t.submit}
        </Button>
        <Button icon={ArrowLeft} disabled={write.busy} onClick={onBack}>
          {texts.transfers.back}
        </Button>
      </div>
    </form>
  );
}

/** The way to ask for a transfer: its form, or why there is nobody to ask. */
function AskTransfer({
  words,
  reached,
  onDone,
}: Readonly<{
  words: InventoryWords;
  reached: ReachedStores;
  onDone: (message: string) => void;
}>) {
  const t = words.texts.transfers;
  const [directory, setDirectory] = useState<readonly LocationName[] | null>(
    null
  );
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let current = true;
    void listLocationDirectory().then((result) => {
      if (current && result.ok) setDirectory(result.data.items);
    });
    return () => {
      current = false;
    };
  }, []);

  if (directory === null) return null;
  if (directory.length < 2) return <p>{t.needTwo}</p>;
  if (!open) {
    return (
      <Button
        icon={Plus}
        variant="primary"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        {t.request.open}
      </Button>
    );
  }
  return (
    <RequestForm
      words={words}
      directory={directory}
      reached={reached}
      onBack={() => setOpen(false)}
      onDone={(message) => {
        setOpen(false);
        onDone(message);
      }}
    />
  );
}

/**
 * The tab «Traspasos» of the inventory: the transfers that leave or reach a store the person works
 * in, newest first, each with the step that is theirs to take, and the form that asks for one.
 *
 * @param words - The texts of the inventory and the language of the page.
 * @param canWrite - Whether the account may ask for, send, receive or cancel a transfer.
 * @param reached - The stores the session works in.
 * @param store - The store chosen above the tabs, or none for every one.
 */
export function StockTransfersPanel({
  words,
  canWrite,
  reached,
  store,
}: Readonly<{
  words: InventoryWords;
  canWrite: boolean;
  reached: ReachedStores;
  store: number | undefined;
}>) {
  const { texts } = words;
  const t = texts.transfers;
  const filterId = useId();
  const [status, setStatus] = useState<TransferStatus | ''>('');
  const [note, setNote] = useState<NoticeState>(null);
  const stack = useCursorStack();
  const list = useListPage<TransferView, TransfersFailure>(
    (cursor) =>
      listTransfers({ status: status || undefined, locationId: store, cursor }),
    stack,
    {
      describe: (reason) => failureText(texts, reason),
      invalidCursor: texts.errors.INVALID_CURSOR,
    },
    `${status}|${store}`
  );

  /** Says what a step left and reads the list again. */
  function done(message: string) {
    setNote({ tone: 'success', text: message });
    list.reload();
  }

  return (
    <section aria-label={t.title} className="flex flex-col gap-4">
      <h3 className="text-lg font-semibold">{t.title}</h3>
      <p className="text-petroleo/80">{t.intro}</p>
      {note && (
        <ActionNotice
          tone={note.tone}
          message={note.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
        />
      )}
      {canWrite && (
        <AskTransfer
          words={words}
          reached={reached}
          onDone={(message) => {
            // The new transfer is the newest: the list starts again from its first page.
            stack.reset();
            done(message);
          }}
        />
      )}
      <div className="max-w-md">
        <Field
          id={filterId}
          label={t.filterLabel}
          description={t.filterDescription}
          example={t.filterExample}
          exampleLabel={words.exampleLabel}
        >
          {(control) => (
            <select
              {...control}
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as TransferStatus | '');
                stack.reset();
              }}
              className={FIELD}
            >
              <option value="">{t.filterAll}</option>
              {TRANSFER_STATUSES.map((name) => (
                <option key={name} value={name}>
                  {t.stages[name]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <ListState loading={words.loading} error={list.error} page={list.page} />
      {list.page?.items.length === 0 && (
        <EmptyList>
          <p>{t.empty}</p>
        </EmptyList>
      )}
      {list.page && (
        <ul
          aria-busy={list.busy}
          className={`flex flex-col gap-4${list.busy ? ' opacity-60' : ''}`}
        >
          {list.page.items.map((transfer) => (
            <TransferCard
              key={transfer.id}
              words={words}
              transfer={transfer}
              canWrite={canWrite}
              reaches={reached.reaches}
              onDone={done}
            />
          ))}
        </ul>
      )}
      <CursorPager
        texts={words.pager}
        stack={stack}
        nextCursor={list.page?.nextCursor ?? null}
      />
    </section>
  );
}
