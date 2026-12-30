'use client';

/**
 * «Devolución de mostrador» (FC 076 F3, FC 145): the staff types the number of the order, sees its
 * products and marks what comes back, so nobody has to know the SKU of anything. The rules only
 * explain before anything is sent (`lib/account/returnRules.ts`); the API decides every one again.
 *
 * @module
 */
import { PackageCheck, Search, Store, Undo2, X } from 'lucide-react';
import { type SubmitEvent, useEffect, useId, useRef, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  isCounterLineSelectable,
  isCrossStoreMoveAllowed,
  isLineReturnable,
  isTerminalSelectionAllowed,
  isWholeSale,
} from '@/lib/account/returnRules';
import {
  type CounterReturnOrder,
  orderNumberSchema,
  type ReturnRequest,
} from '@/lib/account/returnTypes';
import {
  readCounterReturnOrder,
  requestCounterReturn,
  type ReturnsFailure,
} from '@/lib/api/returnsClient';
import { fill } from '@/lib/catalog/format';
import { WithThumb } from '../catalog/ProductThumb';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';
import {
  type ReachedStores,
  StorePicker,
  type StorePickerTexts,
} from './StorePicker';

/** `account.returns` texts. */
export type ReturnsTexts = Messages['account']['returns'];

/** The names of the stores by id, as the directory gives them. */
export type StoreNames = ReadonlyMap<number, string>;

/** The reasons of a return, in the order the list offers them. */
const REASONS = ['DEFECT', 'NOT_AS_DESCRIBED', 'CHANGED_MIND'] as const;

const SELECT = 'min-h-11 rounded-md border border-petroleo/30 bg-white px-3';
const ASIDE = 'rounded-xl border border-petroleo/30 bg-white p-4 text-sm';

/** What is sent of an order: the units and why they come back. */
type Asked = Pick<ReturnRequest, 'items' | 'reason'>;

type CounterLine = CounterReturnOrder['lines'][number];
type OpenRequest = CounterReturnOrder['openRequests'][number];

/**
 * The message of a refusal: the board names each code; anything else is generic.
 *
 * @param texts - `account.returns` texts.
 * @param reason - Why the API or the network said no.
 * @returns What to show.
 */
export function failureText(texts: ReturnsTexts, reason: ReturnsFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof ReturnsTexts['errors']]
    : texts.errors.unknown;
}

/** Why nothing new of the order may be chosen, or null when something may. */
function blockedText(
  order: CounterReturnOrder,
  texts: ReturnsTexts
): string | null {
  if (!order.delivered) return texts.errors.ORDER_NOT_DELIVERED_REJECT;
  if (!order.withinWindow) return texts.errors.WINDOW_EXPIRED_REJECT;
  if (order.lines.every((line) => line.remainingQuantity === 0)) {
    return texts.counterNothingLeft;
  }
  return order.fullOrderOnly &&
    order.lines.some((line) => line.returnedQuantity > 0)
    ? texts.counterTerminalTaken
    : null;
}

/** What the open request of an order says to the store that receives (FC 145 T1.5). */
function openText(
  texts: ReturnsTexts,
  receiving: { store: number | undefined; several: boolean },
  elsewhere: boolean
): string {
  if (receiving.store !== undefined) {
    return elsewhere ? texts.counterOpenElsewhere : texts.counterOpenHere;
  }
  return receiving.several ? texts.counterOpenChoose : texts.counterOpenUnknown;
}

/**
 * A request the buyer already made: when it waits in another store and the merchandise came here,
 * «Recibir aquí» moves it with the same units and reason (FC 131 P1). In its own store it only says
 * that it exists, so nobody makes a second one.
 */
function OpenRequestNote({
  request,
  texts,
  receiving,
  names,
  busy,
  onReceive,
}: Readonly<{
  request: OpenRequest;
  texts: ReturnsTexts;
  receiving: { store: number | undefined; several: boolean };
  names: StoreNames;
  busy: boolean;
  onReceive: () => void;
}>) {
  const { store } = receiving;
  const elsewhere = store !== undefined && request.locationId !== store;
  return (
    <li className={`flex flex-col gap-3 ${ASIDE}`}>
      <p>
        {fill(openText(texts, receiving, elsewhere), {
          store: names.get(request.locationId) ?? texts.otherStore,
          items: request.items
            .map((item) => `${item.quantity} × ${item.sku}`)
            .join(', '),
        })}
      </p>
      {isCrossStoreMoveAllowed(true, elsewhere) && (
        <Button
          icon={PackageCheck}
          type="button"
          variant="primary"
          className="self-start"
          disabled={busy}
          onClick={onReceive}
        >
          {texts.counterReceiveHere}
        </Button>
      )}
    </li>
  );
}

/** One product of the order: its photo, name and SKU, and how many units of it come back. */
function LineChoice({
  line,
  name,
  texts,
  finalNote,
  selectable,
  units,
  fixed,
  onUnits,
}: Readonly<{
  line: CounterLine;
  name: string;
  texts: ReturnsTexts;
  /** What a final sale allows, or null for any other product. */
  finalNote: string | null;
  selectable: boolean;
  /** Units chosen; 0 while the line is not marked. */
  units: number;
  /** A terminal sale: the line is marked whole and does not change. */
  fixed: boolean;
  onUnits: (units: number) => void;
}>) {
  const id = useId();
  const offered = Array.from(
    { length: line.remainingQuantity },
    (_, index) => index + 1
  );
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-petroleo/20 p-4">
      <div className="flex items-center gap-3">
        <input
          id={`${id}-mark`}
          type="checkbox"
          className="size-6 shrink-0 accent-petroleo"
          checked={units > 0}
          disabled={fixed || !selectable}
          aria-describedby={`${id}-facts`}
          onChange={(event) => onUnits(event.target.checked ? 1 : 0)}
        />
        <WithThumb sku={line.sku} size="md">
          <label
            htmlFor={`${id}-mark`}
            className="flex min-h-11 items-center font-medium"
          >
            {name}
          </label>
        </WithThumb>
      </div>
      <div id={`${id}-facts`} className="flex flex-col gap-1 text-sm">
        <p className="font-mono text-xs break-all text-petroleo/80">
          {fill(texts.counterLineSku, { sku: line.sku })}
        </p>
        <p>
          {fill(texts.counterLeft, {
            bought: line.quantity,
            left: line.remainingQuantity,
          })}
        </p>
        {finalNote !== null && <p className="font-medium">{finalNote}</p>}
      </div>
      {units > 0 && !fixed && (
        <Field
          id={`${id}-units`}
          label={fill(texts.counterUnits, { name })}
          {...texts.fields.counterUnits}
          exampleLabel={texts.exampleLabel}
        >
          {(control) => (
            <select
              {...control}
              className={`${SELECT} self-start`}
              value={units}
              onChange={(event) => onUnits(Number(event.target.value))}
            >
              {offered.map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </li>
  );
}

/** What a new request takes back: the reason first, since it decides which lines may come. */
function NewRequest({
  order,
  texts,
  locale,
  busy,
  onInvalid,
  onSend,
}: Readonly<{
  order: CounterReturnOrder;
  texts: ReturnsTexts;
  locale: Locale;
  busy: boolean;
  onInvalid: (text: string) => void;
  onSend: (asked: Asked) => void;
}>) {
  const base = useId();
  const [reason, setReason] = useState('');
  const [marked, setMarked] = useState<Record<string, number>>({});
  const whole = order.fullOrderOnly;
  const lines = order.lines.map((line) => {
    const selectable = isCounterLineSelectable(order, line, reason);
    const units = whole ? line.quantity : (marked[line.sku] ?? 0);
    return { line, selectable, units: selectable ? units : 0 };
  });
  const items = lines
    .filter(({ units }) => units > 0)
    .map(({ line, units }) => ({ sku: line.sku, quantity: units }));

  /** What a final sale allows today; nothing to say of any other product (FC 142). */
  const finalNoteOf = (line: CounterLine) => {
    if (line.allowsReturn) return null;
    const revocable = isLineReturnable({
      allowsReturn: false,
      reason: 'CHANGED_MIND',
      onlineChannel: order.channel === 'online',
      withinRevocation: order.withinRevocation,
    });
    return revocable ? texts.counterFinalOnline : texts.counterFinal;
  };

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const why = REASONS.find((name) => name === reason);
    if (why === undefined) {
      onInvalid(texts.counterInvalid);
      return;
    }
    if (!isTerminalSelectionAllowed(whole, isWholeSale(order.lines, items))) {
      // Its lines are marked by themselves: only a final sale can be left out.
      onInvalid(texts.errors.PRODUCT_NON_RETURNABLE_REJECT);
      return;
    }
    if (items.length === 0) {
      onInvalid(texts.counterInvalid);
      return;
    }
    onSend({ items, reason: why });
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label={texts.counterTitle}
      className="flex flex-col gap-3"
    >
      <Field
        id={`${base}-reason`}
        label={texts.reasonLabel}
        {...texts.fields.counterReason}
        exampleLabel={texts.exampleLabel}
      >
        {(control) => (
          <select
            {...control}
            className={SELECT}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            <option value="">{texts.refundMethodChoose}</option>
            {REASONS.map((name) => (
              <option key={name} value={name}>
                {texts.reasons[name]}
              </option>
            ))}
          </select>
        )}
      </Field>
      {whole && <p className={ASIDE}>{texts.counterWholeNote}</p>}
      <ul className="flex flex-col gap-3">
        {lines.map(({ line, selectable, units }) => (
          <LineChoice
            key={line.sku}
            line={line}
            name={locale === 'en' ? line.nameEn : line.nameEs}
            texts={texts}
            finalNote={finalNoteOf(line)}
            selectable={selectable}
            units={units}
            fixed={whole}
            onUnits={(next) =>
              setMarked((now) => ({ ...now, [line.sku]: next }))
            }
          />
        ))}
      </ul>
      <Button
        icon={Undo2}
        type="submit"
        disabled={busy}
        variant="primary"
        className="self-start"
      >
        {texts.counterSubmit}
      </Button>
    </form>
  );
}

/**
 * The staff receives a return at the counter: looks the order up by its number, of any store or of
 * the online one, and marks its products (FC 145). A terminal sale is marked whole, as the bank only
 * refunds it whole (FC 126 D10). The request then follows the board like any other, in the store
 * chosen here (FC 131).
 *
 * @param texts - `account.returns` texts.
 * @param storeTexts - `account.locations.picker` texts.
 * @param locale - Language of the page, for the names of the products.
 * @param stores - The stores the session reaches.
 * @param names - The names of every store, to say where a request waits.
 * @param onCreated - Called after a request was made or moved, so the board is read again.
 */
export function CounterReturn({
  texts,
  storeTexts,
  locale,
  stores,
  names,
  onCreated,
}: Readonly<{
  texts: ReturnsTexts;
  storeTexts: StorePickerTexts;
  locale: Locale;
  stores: ReachedStores['stores'];
  names: StoreNames;
  onCreated: () => void;
}>) {
  const base = useId();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<number>();
  const store = stores.length === 1 ? stores[0].id : picked;
  const [typed, setTyped] = useState('');
  const [order, setOrder] = useState<CounterReturnOrder | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // What was found appears below the button: the focus goes there, and a screen reader says it.
  useEffect(() => {
    if (order !== null) heading.current?.focus();
  }, [order]);

  function restart() {
    setOrder(null);
    setTyped('');
  }

  async function find(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const number = orderNumberSchema.safeParse(typed.trim().toUpperCase());
    if (!number.success) {
      setNote({ tone: 'error', text: texts.counterBadNumber });
      return;
    }
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(texts.counterSearching, { number: number.data }),
    });
    const result = await readCounterReturnOrder(number.data);
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    setNote(null);
    setOrder(result.data);
  }

  /** Sends the units of the order to the store that receives, with the words of each case. */
  async function send(
    orderNumber: string,
    asked: Asked,
    words: { pending: string; done: string }
  ) {
    if (stores.length > 1 && store === undefined) {
      setNote({ tone: 'error', text: texts.receivingRequired });
      return;
    }
    const number = { number: orderNumber };
    setBusy(true);
    setNote({ tone: 'pending', text: fill(words.pending, number) });
    const result = await requestCounterReturn({
      orderNumber,
      ...asked,
      ...(store === undefined ? {} : { locationId: store }),
    });
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    restart();
    setNote({ tone: 'success', text: fill(words.done, number) });
    onCreated();
  }

  if (!open) {
    return (
      <Button
        icon={Store}
        type="button"
        onClick={() => setOpen(true)}
        variant="secondary"
        className="self-start"
      >
        {texts.counterTitle}
      </Button>
    );
  }
  const blocked = order === null ? null : blockedText(order, texts);
  return (
    <section
      aria-label={texts.counterTitle}
      className="flex max-w-md flex-col gap-3"
    >
      <h3 className="font-semibold">{texts.counterTitle}</h3>
      {note && (
        <ActionNotice
          tone={note.tone}
          message={note.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
          autoDismissMs={null}
        />
      )}
      <StorePicker
        texts={storeTexts}
        exampleLabel={texts.exampleLabel}
        stores={stores}
        value={store}
        onChange={setPicked}
        label={texts.receivingStore}
      />
      {order === null ? (
        <form
          noValidate
          onSubmit={(event) => void find(event)}
          aria-label={texts.counterFind}
          className="flex flex-col gap-3"
        >
          <TextField
            id={`${base}-order`}
            label={texts.counterOrder}
            {...texts.fields.counterOrder}
            exampleLabel={texts.exampleLabel}
            input={{
              autoComplete: 'off',
              autoCapitalize: 'characters',
              value: typed,
              onChange: (event) => setTyped(event.target.value),
            }}
          />
          <Button
            icon={Search}
            type="submit"
            disabled={busy}
            variant="primary"
            className="self-start"
          >
            {texts.counterFind}
          </Button>
        </form>
      ) : (
        <>
          <h4 ref={heading} tabIndex={-1} className="font-semibold">
            {fill(blocked === null ? texts.counterFound : texts.order, {
              number: order.orderNumber,
            })}
          </h4>
          {order.openRequests.length > 0 && (
            <ul
              aria-label={texts.counterOpenTitle}
              className="flex flex-col gap-3"
            >
              {order.openRequests.map((request) => (
                <OpenRequestNote
                  key={request.id}
                  request={request}
                  texts={texts}
                  receiving={{ store, several: stores.length > 1 }}
                  names={names}
                  busy={busy}
                  onReceive={() =>
                    void send(
                      order.orderNumber,
                      { items: request.items, reason: request.reason },
                      {
                        pending: texts.counterMoving,
                        done: texts.counterMoved,
                      }
                    )
                  }
                />
              ))}
            </ul>
          )}
          {blocked === null ? (
            <NewRequest
              order={order}
              texts={texts}
              locale={locale}
              busy={busy}
              onInvalid={(text) => setNote({ tone: 'error', text })}
              onSend={(asked) =>
                void send(order.orderNumber, asked, {
                  pending: texts.counterCreating,
                  done: texts.counterDone,
                })
              }
            />
          ) : (
            // An open request already says what happens with its pieces.
            (order.openRequests.length === 0 ||
              blocked !== texts.counterNothingLeft) && (
              <p className={ASIDE}>{blocked}</p>
            )
          )}
          <Button
            icon={Search}
            type="button"
            variant="link"
            className="self-start"
            onClick={() => {
              restart();
              setNote(null);
            }}
          >
            {texts.counterAnother}
          </Button>
        </>
      )}
      <Button
        icon={X}
        type="button"
        onClick={() => {
          restart();
          setNote(null);
          setOpen(false);
        }}
        variant="secondary"
        className="self-start"
      >
        {texts.cancel}
      </Button>
    </section>
  );
}
