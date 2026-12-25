'use client';

import {
  ArrowLeftRight,
  Banknote,
  Lock,
  Plus,
  Printer,
  Receipt as ReceiptIcon,
  Search,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import type { z } from 'zod';
import type { Locale, Messages } from '@/app/i18n';
import type { posProductsSchema, posShiftSchema } from '@/lib/account/posTypes';
import {
  closeTill,
  listCounterProducts,
  moveTillCash,
  openTill,
  type PosFailure,
  readReceipt,
  readShift,
  sell,
} from '@/lib/api/posClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { readStoreStatus } from '@/lib/maintenance/status';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';
import { WithThumb } from '../catalog/ProductThumb';
import { Button } from '../ui/Button';
import {
  StorePicker,
  type StorePickerTexts,
  useReachedStores,
} from './StorePicker';

/** `account.pos` texts. */
export type PosTexts = Messages['account']['pos'];

type Shift = z.infer<typeof posShiftSchema>;
type Product = z.infer<typeof posProductsSchema>['items'][number];

/** One line of the sale being made. */
interface CartLine {
  product: Product;
  quantity: number;
}

const PESOS = /^\d+(\.\d{1,2})?$/;
const CONTROL =
  'min-h-11 rounded-md border border-petroleo/30 bg-white px-3 aria-invalid:border-red-700';
const PANEL = 'flex flex-col gap-3 rounded-xl border border-petroleo/20 p-5';

/** Cents of an amount typed in pesos, or null when it is not one. */
function centsOf(text: string): number | null {
  const typed = text.trim();
  return PESOS.test(typed) ? Math.round(Number(typed) * 100) : null;
}

/** The message of a refusal: the screen names each code; anything else is generic. */
function failureText(texts: PosTexts, reason: PosFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof PosTexts['errors']]
    : texts.errors.unknown;
}

/**
 * A notice as the page shows it (FC 100 F1): pending while a step runs, then what the API
 * answered. At the till every confirmation carries money to check against the drawer, so it stays
 * until it is closed.
 */
function NoteLine({
  note,
  texts,
  onDismiss,
}: Readonly<{ note: NoticeState; texts: PosTexts; onDismiss: () => void }>) {
  return note ? (
    <ActionNotice
      tone={note.tone}
      message={note.text}
      dismissLabel={texts.dismiss}
      onDismiss={onDismiss}
      autoDismissMs={null}
    />
  ) : null;
}

/** An amount field in pesos. */
function MoneyField({
  id,
  label,
  hint,
  exampleLabel,
  value,
  onChange,
}: Readonly<{
  id: string;
  label: string;
  hint: { description: string; example: string };
  exampleLabel: string;
  value: string;
  onChange: (next: string) => void;
}>) {
  return (
    <TextField
      id={id}
      label={label}
      {...hint}
      exampleLabel={exampleLabel}
      input={{
        inputMode: 'decimal',
        autoComplete: 'off',
        value,
        onChange: (event) => onChange(event.target.value),
      }}
    />
  );
}

/** The store a request names, only when it is known (FC 131). */
const inStore = (store: number | undefined) =>
  store === undefined ? {} : { locationId: store };

/** The till closed: the opening cash starts the shift. */
function OpenTill({
  texts,
  locale,
  store,
  onOpened,
}: Readonly<{
  texts: PosTexts;
  locale: Locale;
  store: number | undefined;
  onOpened: (shift: Shift) => void;
}>) {
  const base = useId();
  const [cash, setCash] = useState('');
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = centsOf(cash);
    if (cents === null) {
      setNote({ tone: 'error', text: texts.invalidAmount });
      return;
    }
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(texts.opening, { amount: formatMoney(cents, 'MXN', locale) }),
    });
    const result = await openTill({
      openingCashMxnCents: cents,
      ...inStore(store),
    });
    setBusy(false);
    if (result.ok) onOpened(result.data);
    else setNote({ tone: 'error', text: failureText(texts, result.reason) });
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-label={texts.openTitle}
      className={PANEL}
    >
      <h3 className="text-lg font-semibold">{texts.openTitle}</h3>
      <MoneyField
        id={`${base}-opening`}
        label={texts.openingCash}
        hint={texts.fields.openingCash}
        exampleLabel={texts.exampleLabel}
        value={cash}
        onChange={setCash}
      />
      <NoteLine note={note} texts={texts} onDismiss={() => setNote(null)} />
      <Button
        icon={Unlock}
        type="submit"
        disabled={busy}
        variant="primary"
        className="self-start"
      >
        {texts.open}
      </Button>
    </form>
  );
}

/** Cash put in or taken out of the drawer. */
function Movements({
  texts,
  locale,
  shift,
}: Readonly<{ texts: PosTexts; locale: Locale; shift: Shift }>) {
  const base = useId();
  const [type, setType] = useState<'IN' | 'OUT'>('OUT');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = centsOf(amount);
    if (cents === null || cents === 0 || reason.trim() === '') {
      setNote({ tone: 'error', text: texts.invalidMovement });
      return;
    }
    const amountText = formatMoney(cents, 'MXN', locale);
    const why = reason.trim();
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(texts.moving, { amount: amountText }),
    });
    const result = await moveTillCash({
      shiftId: shift.id,
      type,
      amountMxnCents: cents,
      reason: why,
    });
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    setAmount('');
    setReason('');
    setNote({
      tone: 'success',
      text: fill(texts.moved, {
        type: type === 'IN' ? texts.movementIn : texts.movementOut,
        amount: amountText,
        reason: why,
      }),
    });
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-label={texts.movementsTitle}
      className={PANEL}
    >
      <h3 className="text-lg font-semibold">{texts.movementsTitle}</h3>
      <Field
        id={`${base}-type`}
        label={texts.movementType}
        {...texts.fields.movementType}
        exampleLabel={texts.exampleLabel}
      >
        {(control) => (
          <select
            {...control}
            className={CONTROL}
            value={type}
            onChange={(event) => setType(event.target.value as 'IN' | 'OUT')}
          >
            <option value="OUT">{texts.movementOut}</option>
            <option value="IN">{texts.movementIn}</option>
          </select>
        )}
      </Field>
      <MoneyField
        id={`${base}-amount`}
        label={texts.movementAmount}
        hint={texts.fields.movementAmount}
        exampleLabel={texts.exampleLabel}
        value={amount}
        onChange={setAmount}
      />
      <TextField
        id={`${base}-reason`}
        label={texts.movementReason}
        {...texts.fields.movementReason}
        exampleLabel={texts.exampleLabel}
        input={{
          maxLength: 255,
          autoComplete: 'off',
          value: reason,
          onChange: (event) => setReason(event.target.value),
        }}
      />
      <NoteLine note={note} texts={texts} onDismiss={() => setNote(null)} />
      <Button
        icon={ArrowLeftRight}
        type="submit"
        disabled={busy}
        variant="secondary"
        className="self-start"
      >
        {texts.recordMovement}
      </Button>
    </form>
  );
}

/** The blind count that closes the shift. */
function CloseTill({
  texts,
  locale,
  shift,
  onClosed,
}: Readonly<{
  texts: PosTexts;
  locale: Locale;
  shift: Shift;
  onClosed: (message: string) => void;
}>) {
  const base = useId();
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = centsOf(counted);
    if (cents === null) {
      setNote({ tone: 'error', text: texts.invalidAmount });
      return;
    }
    const remark = notes.trim();
    setBusy(true);
    setNote({ tone: 'pending', text: texts.closing });
    const result = await closeTill(shift.id, {
      countedCashMxnCents: cents,
      ...(remark === '' ? {} : { notes: remark }),
    });
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    onClosed(
      fill(texts.closed, {
        expected: formatMoney(result.data.expectedCashMxnCents, 'MXN', locale),
        difference: formatMoney(result.data.differenceMxnCents, 'MXN', locale),
      })
    );
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-label={texts.closeTitle}
      className={PANEL}
    >
      <h3 className="text-lg font-semibold">{texts.closeTitle}</h3>
      <p className="text-sm text-petroleo/80">{texts.closeIntro}</p>
      <MoneyField
        id={`${base}-counted`}
        label={texts.counted}
        hint={texts.fields.counted}
        exampleLabel={texts.exampleLabel}
        value={counted}
        onChange={setCounted}
      />
      <TextField
        id={`${base}-notes`}
        label={texts.notes}
        {...texts.fields.notes}
        exampleLabel={texts.exampleLabel}
        input={{
          maxLength: 255,
          autoComplete: 'off',
          value: notes,
          onChange: (event) => setNotes(event.target.value),
        }}
      />
      <NoteLine note={note} texts={texts} onDismiss={() => setNote(null)} />
      <Button
        icon={Lock}
        type="submit"
        disabled={busy}
        variant="secondary"
        className="self-start"
      >
        {texts.close}
      </Button>
    </form>
  );
}

/** The payment fields typed at the counter. */
interface PaymentDraft {
  method: 'POS_CASH' | 'POS_CARD_MANUAL';
  tendered: string;
  authCode: string;
  lastFour: string;
  brand: string;
  folio: string;
  email: string;
}

const EMPTY_PAYMENT: PaymentDraft = {
  method: 'POS_CASH',
  tendered: '',
  authCode: '',
  lastFour: '',
  brand: '',
  folio: '',
  email: '',
};

/** The payment as the API takes it. */
function paymentOf(draft: PaymentDraft, total: number) {
  if (draft.method === 'POS_CASH') {
    return {
      method: draft.method,
      tenderedMxnCents: centsOf(draft.tendered) ?? 0,
    };
  }
  return {
    method: draft.method,
    confirmedAmountMxnCents: total,
    terminalAuthCode: draft.authCode.trim(),
    cardLastFour: draft.lastFour.trim(),
    cardBrand: draft.brand.trim(),
    voucherFolio: draft.folio.trim(),
  };
}

/** The receipt of the last sale, ready to print. */
function Receipt({
  texts,
  orderNumber,
}: Readonly<{ texts: PosTexts; orderNumber: string }>) {
  const [lines, setLines] = useState<string[] | null>(null);
  const [note, setNote] = useState<NoticeState>(null);

  async function show() {
    const result = await readReceipt(orderNumber, 80);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    setNote(null);
    setLines(result.data.lines);
  }

  return (
    <div className="flex flex-col gap-3">
      <NoteLine note={note} texts={texts} onDismiss={() => setNote(null)} />
      {lines === null ? (
        <Button
          icon={ReceiptIcon}
          type="button"
          onClick={() => void show()}
          variant="secondary"
          className="self-start"
        >
          {texts.showReceipt}
        </Button>
      ) : (
        <>
          <pre className="overflow-x-auto bg-white p-3 text-xs">
            {lines.join('\n')}
          </pre>
          <Button
            icon={Printer}
            type="button"
            onClick={() => globalThis.print()}
            variant="secondary"
            className="self-start"
          >
            {texts.print}
          </Button>
        </>
      )}
    </div>
  );
}

/** The sale: search a product, add it, take the payment. */
function Sale({
  texts,
  locale,
  store,
}: Readonly<{ texts: PosTexts; locale: Locale; store: number | undefined }>) {
  const base = useId();
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [draft, setDraft] = useState<PaymentDraft>(EMPTY_PAYMENT);
  const [note, setNote] = useState<NoticeState>(null);
  const [sold, setSold] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const total = cart.reduce(
    (sum, line) => sum + line.product.priceMxnCents * line.quantity,
    0
  );
  // FC 126 O2: a terminal charge only goes back whole, so a final sale on it blocks the rest.
  const finalSales = cart.filter((line) => line.product.allowsReturn === false);
  const mixed = finalSales.length > 0 && finalSales.length < cart.length;
  const money = (cents: number) => formatMoney(cents, 'MXN', locale);
  const nameOf = (product: Product) =>
    locale === 'en' ? product.nameEn : product.nameEs;
  const set = (key: keyof PaymentDraft, value: string) =>
    setDraft((now) => ({ ...now, [key]: value }));

  async function find(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await listCounterProducts(search, store);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    setNote(null);
    setProducts(result.data.items);
  }

  function add(product: Product) {
    setSold(null);
    setCart((lines) => {
      const found = lines.find((line) => line.product.sku === product.sku);
      if (!found) return [...lines, { product, quantity: 1 }];
      return lines.map((line) =>
        line === found ? { ...line, quantity: line.quantity + 1 } : line
      );
    });
  }

  async function charge(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = draft.email.trim();
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(texts.chargingNotice, { total: money(total) }),
    });
    const result = await sell({
      items: cart.map((line) => ({
        sku: line.product.sku,
        quantity: line.quantity,
      })),
      payment: paymentOf(draft, total),
      ...inStore(store),
      ...(email === '' ? {} : { customerEmail: email }),
    });
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    setCart([]);
    setProducts([]);
    setDraft(EMPTY_PAYMENT);
    setSold(result.data.orderNumber);
    setNote({
      tone: 'success',
      text: fill(texts.sold, {
        number: result.data.orderNumber,
        total: money(result.data.totalMxnCents),
        change: money(result.data.changeMxnCents),
      }),
    });
  }

  const text = (key: 'authCode' | 'lastFour' | 'brand' | 'folio' | 'email') => (
    <TextField
      id={`${base}-${key}`}
      label={texts[key]}
      {...texts.fields[key]}
      exampleLabel={texts.exampleLabel}
      input={{
        autoComplete: 'off',
        value: draft[key],
        onChange: (event) => set(key, event.target.value),
      }}
    />
  );

  return (
    <div className={PANEL}>
      <h3 className="text-lg font-semibold">{texts.saleTitle}</h3>
      <form
        onSubmit={(event) => void find(event)}
        aria-label={texts.searchTitle}
        className="flex flex-col gap-3"
      >
        <TextField
          id={`${base}-search`}
          label={texts.search}
          {...texts.fields.search}
          exampleLabel={texts.exampleLabel}
          input={{
            value: search,
            onChange: (event) => setSearch(event.target.value),
          }}
        />
        <Button
          icon={Search}
          type="submit"
          variant="secondary"
          className="self-start"
        >
          {texts.searchButton}
        </Button>
      </form>
      <ul className="flex flex-col gap-2">
        {products.map((product) => (
          <li
            key={product.sku}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <WithThumb sku={product.sku}>
              {nameOf(product)} · {product.sku} · {money(product.priceMxnCents)}{' '}
              · {fill(texts.available, { n: product.available })}
            </WithThumb>
            <Button
              icon={Plus}
              type="button"
              disabled={product.available < 1}
              onClick={() => add(product)}
              variant="secondary"
              className="self-start"
              aria-label={`${texts.add}: ${product.sku}`}
            >
              {texts.add}
            </Button>
          </li>
        ))}
      </ul>
      <NoteLine note={note} texts={texts} onDismiss={() => setNote(null)} />
      {sold && <Receipt key={sold} texts={texts} orderNumber={sold} />}
      {cart.length > 0 && (
        <form
          noValidate
          onSubmit={(event) => void charge(event)}
          aria-label={texts.chargeTitle}
          className="flex flex-col gap-3"
        >
          <ul>
            {cart.map((line) => (
              <li
                key={line.product.sku}
                className="flex items-center justify-between gap-2"
              >
                <WithThumb sku={line.product.sku}>
                  {line.quantity} × {nameOf(line.product)}
                </WithThumb>
                <span>
                  {money(line.product.priceMxnCents * line.quantity)}{' '}
                  <Button
                    icon={Trash2}
                    type="button"
                    variant="link"
                    aria-label={`${texts.remove}: ${line.product.sku}`}
                    onClick={() =>
                      setCart((lines) => lines.filter((l) => l !== line))
                    }
                  >
                    {texts.remove}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xl font-semibold">
            {texts.total}: {money(total)}
          </p>
          <Field
            id={`${base}-method`}
            label={texts.method}
            {...texts.fields.method}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <select
                {...control}
                className={CONTROL}
                value={draft.method}
                onChange={(event) => set('method', event.target.value)}
              >
                <option value="POS_CASH">{texts.cash}</option>
                <option value="POS_CARD_MANUAL">{texts.card}</option>
              </select>
            )}
          </Field>
          {draft.method === 'POS_CASH' ? (
            <>
              <MoneyField
                id={`${base}-tendered`}
                label={texts.tendered}
                hint={texts.fields.tendered}
                exampleLabel={texts.exampleLabel}
                value={draft.tendered}
                onChange={(value) => set('tendered', value)}
              />
              <p>
                {texts.change}:{' '}
                {money(Math.max(0, (centsOf(draft.tendered) ?? 0) - total))}
              </p>
            </>
          ) : (
            <>
              {mixed && (
                <output className="block rounded-xl border-2 border-amber-700 bg-amber-50 p-4">
                  {texts.mixedFinalSale}
                </output>
              )}
              <p>{fill(texts.chargeOnTerminal, { total: money(total) })}</p>
              {text('authCode')}
              {text('lastFour')}
              {text('brand')}
              {text('folio')}
            </>
          )}
          {text('email')}
          <Button
            icon={Banknote}
            type="submit"
            disabled={busy}
            variant="primary"
            className="self-start"
          >
            {busy ? texts.charging : texts.charge}
          </Button>
        </form>
      )}
    </div>
  );
}

/**
 * The till of one store: closed it opens a shift, open it sells, moves cash and closes.
 *
 * @param texts - `account.pos` texts.
 * @param locale - Language of the page, for names and amounts.
 * @param store - The store, or none when the session did not say: the API then takes the only one
 *   the person reaches.
 */
function Till({
  texts,
  locale,
  store,
}: Readonly<{ texts: PosTexts; locale: Locale; store: number | undefined }>) {
  const [shift, setShift] = useState<Shift | null | undefined>(undefined);
  const [note, setNote] = useState<NoticeState>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await readShift(store);
    if (result.ok) setShift(result.data.shift);
    else setFailed(failureText(texts, result.reason));
  }, [texts, store]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <NoteLine note={note} texts={texts} onDismiss={() => setNote(null)} />
      {failed !== null && (
        <p role="alert" className="text-red-800">
          {failed}
        </p>
      )}
      {shift === undefined && failed === null && (
        <output className="block">{texts.loading}</output>
      )}
      {shift === null && (
        <OpenTill
          texts={texts}
          locale={locale}
          store={store}
          onOpened={(opened) => {
            setNote({
              tone: 'success',
              text: fill(texts.opened, {
                amount: formatMoney(opened.openingCashMxnCents, 'MXN', locale),
              }),
            });
            setShift(opened);
          }}
        />
      )}
      {shift && (
        <>
          <p>
            {fill(texts.shiftOpen, {
              amount: formatMoney(shift.openingCashMxnCents, 'MXN', locale),
            })}
          </p>
          <Sale texts={texts} locale={locale} store={store} />
          <Movements texts={texts} locale={locale} shift={shift} />
          <CloseTill
            texts={texts}
            locale={locale}
            shift={shift}
            onClosed={(message) => {
              setNote({ tone: 'success', text: message });
              setShift(null);
            }}
          />
        </>
      )}
    </>
  );
}

/**
 * The point of sale of `{area}pos/` (FC 076 F4, K-79): shown only to an account with `pos:sell` or
 * `pos:shift`, and only as a convenience, since the API refuses everyone else. With the till
 * closed it opens a shift; with it open it sells from the shared stock (cash with its change, or
 * the Banorte terminal with the voucher data), prints the receipt, moves cash in and out and
 * closes with a blind count. Each step says what it does while it runs and, once the API
 * answered, the amounts it recorded, until the cashier closes the notice (FC 100 F1). Whoever
 * works in several stores says in which one before seeing a till (FC 131): it is never guessed,
 * because the money of one drawer would be counted in another.
 *
 * @param texts - `account.pos` texts.
 * @param storeTexts - `account.locations.picker` texts.
 * @param locale - Language of the page, for names and amounts.
 */
export function AccountPosConsole({
  texts,
  storeTexts,
  locale,
}: Readonly<{
  texts: PosTexts;
  storeTexts: StorePickerTexts;
  locale: Locale;
}>) {
  const { ready, stores } = useReachedStores();
  const [picked, setPicked] = useState<number>();
  const store = stores.length === 1 ? stores[0].id : picked;
  const choosing = stores.length > 1 && store === undefined;
  // FC 099 T2.2: during a maintenance window the sale and the return wait; the till goes on.
  const [closedUntil, setClosedUntil] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void readStoreStatus().then((status) => {
      if (live && status.active) setClosedUntil(status.endsAt);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <section aria-label={texts.title} className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">{texts.title}</h2>
      {closedUntil !== null && (
        <output
          aria-live="polite"
          className="block rounded-xl border-2 border-amber-700 bg-amber-50 p-4"
        >
          {fill(texts.maintenanceNotice, {
            time: new Intl.DateTimeFormat(locale, {
              timeStyle: 'short',
              timeZone: 'America/Mexico_City',
            }).format(new Date(closedUntil)),
          })}
        </output>
      )}
      {!ready && <output className="block">{texts.loading}</output>}
      <StorePicker
        texts={storeTexts}
        exampleLabel={texts.exampleLabel}
        stores={stores}
        value={store}
        onChange={setPicked}
      />
      {choosing && <p>{texts.chooseStore}</p>}
      {ready && !choosing && (
        <Till key={store} texts={texts} locale={locale} store={store} />
      )}
    </section>
  );
}
