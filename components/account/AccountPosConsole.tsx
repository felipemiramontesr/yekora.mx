'use client';

/**
 * The point of sale (FC 076 F4, FC 146): a closed till only asks for its opening cash; an open one
 * has three parts, one on screen at a time: «Vender», «Efectivo» and «Cerrar caja».
 *
 * @module
 */
import {
  ArrowLeftRight,
  Banknote,
  Lock,
  ShoppingCart,
  Unlock,
} from 'lucide-react';
import {
  type Dispatch,
  type SetStateAction,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { z } from 'zod';
import type { Locale } from '@/app/i18n';
import {
  arePosShiftTabsVisible,
  isCloseTillSubmitAllowed,
  isPosSellViewVisible,
  isPosSubmitAllowed,
} from '@/lib/account/posRules';
import type { posShiftSchema } from '@/lib/account/posTypes';
import {
  closeTill,
  moveTillCash,
  openTill,
  readShift,
} from '@/lib/api/posClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { readStoreStatus } from '@/lib/maintenance/status';
import type { NoticeState } from '../ui/ActionNotice';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';
import { ConsoleTabs } from './consoleParts';
import { posFailureText } from './PosReceipt';
import {
  centsOf,
  CONTROL,
  EMPTY_SALE,
  inStore,
  MoneyField,
  NoteLine,
  PANEL,
  PosSale,
  type PosTexts,
  type SaleDraft,
} from './PosSale';
import {
  StorePicker,
  type StorePickerTexts,
  useReachedStores,
} from './StorePicker';

type Shift = z.infer<typeof posShiftSchema>;

/** A movement being written. */
interface MovementDraft {
  type: 'IN' | 'OUT';
  amount: string;
  reason: string;
  note: NoticeState;
}

const EMPTY_MOVEMENT: MovementDraft = {
  type: 'OUT',
  amount: '',
  reason: '',
  note: null,
};

/** A closing being written: the blind count and the notice of the cash returns. */
interface CloseDraft {
  counted: string;
  notes: string;
  /** The box of the notice, and how many returns it said when it was ticked. */
  accepted: boolean;
  acceptedCount: number;
  note: NoticeState;
}

const EMPTY_CLOSE: CloseDraft = {
  counted: '',
  notes: '',
  accepted: false,
  acceptedCount: 0,
  note: null,
};

/** The look of a notice that informs before anything is sent. */
const WARNING = 'rounded-xl border-2 border-amber-700 bg-amber-50 p-4';

/**
 * One request at a time for every part of the till (T1.5). The mark lives above the parts: were it
 * inside one, leaving and coming back would clear it and a second tap would charge again.
 *
 * @returns Whether one is on its way, how to send one, and how to ask without waiting for a paint.
 */
function useOneSend() {
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  async function run(work: () => Promise<void>) {
    // V of T1.5 already holds: each part checks what was typed before it asks to send.
    if (!isPosSubmitAllowed(true, sending.current)) return;
    sending.current = true;
    setBusy(true);
    await work();
    sending.current = false;
    setBusy(false);
  }

  return {
    busy,
    send: (work: () => Promise<void>) => void run(work),
    isSending: () => sending.current,
  };
}

/**
 * When the till opened, in Mexico City: the hour, and the day too when it was not today.
 *
 * @param openedAt - The instant, in ISO 8601.
 * @param locale - Language of the page.
 * @returns The words after «desde».
 */
function openedSince(openedAt: string, locale: Locale): string {
  const opened = new Date(openedAt);
  const inMexico = (date: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, {
      ...options,
      timeZone: 'America/Mexico_City',
    }).format(date);
  const day = (date: Date) => inMexico(date, { dateStyle: 'short' });
  return inMexico(
    opened,
    day(opened) === day(new Date())
      ? { timeStyle: 'short' }
      : { dateStyle: 'long', timeStyle: 'short' }
  );
}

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
    else setNote({ tone: 'error', text: posFailureText(texts, result.reason) });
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
  draft,
  onDraft,
  busy,
  onSend,
}: Readonly<{
  texts: PosTexts;
  locale: Locale;
  shift: Shift;
  draft: MovementDraft;
  onDraft: Dispatch<SetStateAction<MovementDraft>>;
  busy: boolean;
  onSend: (work: () => Promise<void>) => void;
}>) {
  const base = useId();
  const { type, amount, reason, note } = draft;
  const change = (patch: Partial<MovementDraft>) =>
    onDraft((now) => ({ ...now, ...patch }));

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = centsOf(amount);
    if (cents === null || cents === 0 || reason.trim() === '') {
      change({ note: { tone: 'error', text: texts.invalidMovement } });
      return;
    }
    onSend(() => record(cents, reason.trim()));
  }

  async function record(cents: number, why: string) {
    const amountText = formatMoney(cents, 'MXN', locale);
    change({
      note: {
        tone: 'pending',
        text: fill(texts.moving, { amount: amountText }),
      },
    });
    const result = await moveTillCash({
      shiftId: shift.id,
      type,
      amountMxnCents: cents,
      reason: why,
    });
    if (!result.ok) {
      change({
        note: { tone: 'error', text: posFailureText(texts, result.reason) },
      });
      return;
    }
    change({
      amount: '',
      reason: '',
      note: {
        tone: 'success',
        text: fill(texts.moved, {
          type: type === 'IN' ? texts.movementIn : texts.movementOut,
          amount: amountText,
          reason: why,
        }),
      },
    });
  }

  return (
    <form
      noValidate
      onSubmit={submit}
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
            onChange={(event) =>
              change({ type: event.target.value as MovementDraft['type'] })
            }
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
        onChange={(value) => change({ amount: value })}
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
          onChange: (event) => change({ reason: event.target.value }),
        }}
      />
      <NoteLine
        note={note}
        texts={texts}
        onDismiss={() => change({ note: null })}
      />
      <Button
        icon={ArrowLeftRight}
        type="submit"
        disabled={busy}
        variant="primary"
        className="self-start"
      >
        {texts.recordMovement}
      </Button>
    </form>
  );
}

/**
 * The blind count that closes the shift. Before it is sent it says what would be left behind: a
 * half-made sale, and the cash returns whose money is still in the drawer. Those are only counted,
 * never priced: an amount would tell part of the expected cash.
 */
function CloseTill({
  texts,
  locale,
  shift,
  pendingReturns,
  saleStarted,
  draft,
  onDraft,
  busy,
  onSend,
  onClosed,
}: Readonly<{
  texts: PosTexts;
  locale: Locale;
  shift: Shift;
  pendingReturns: number;
  saleStarted: boolean;
  draft: CloseDraft;
  onDraft: Dispatch<SetStateAction<CloseDraft>>;
  busy: boolean;
  onSend: (work: () => Promise<void>) => void;
  onClosed: (message: string) => void;
}>) {
  const base = useId();
  const { counted, notes, accepted, note } = draft;
  const change = (patch: Partial<CloseDraft>) =>
    onDraft((now) => ({ ...now, ...patch }));

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = centsOf(counted);
    if (cents === null) {
      change({ note: { tone: 'error', text: texts.invalidAmount } });
      return;
    }
    if (!isCloseTillSubmitAllowed(true, pendingReturns > 0, accepted)) {
      change({ note: { tone: 'error', text: texts.pendingReturnsRequired } });
      return;
    }
    onSend(() => close(cents));
  }

  async function close(cents: number) {
    const remark = notes.trim();
    change({ note: { tone: 'pending', text: texts.closing } });
    const result = await closeTill(shift.id, {
      countedCashMxnCents: cents,
      ...(remark === '' ? {} : { notes: remark }),
    });
    if (!result.ok) {
      change({
        note: { tone: 'error', text: posFailureText(texts, result.reason) },
      });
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
      onSubmit={submit}
      aria-label={texts.closeTitle}
      className={PANEL}
    >
      <h3 className="text-lg font-semibold">{texts.closeTitle}</h3>
      <p className="text-sm text-petroleo/80">{texts.closeIntro}</p>
      {saleStarted && <p className={WARNING}>{texts.unfinishedSale}</p>}
      <div aria-live="polite">
        {pendingReturns > 0 && (
          <div className={`flex flex-col gap-2 ${WARNING}`}>
            <p>
              {pendingReturns === 1
                ? texts.pendingReturnsOne
                : fill(texts.pendingReturnsMany, { n: pendingReturns })}
            </p>
            <label className="flex min-h-11 items-center gap-3 font-medium">
              <input
                type="checkbox"
                className="size-6 shrink-0 accent-petroleo"
                checked={accepted}
                onChange={(event) =>
                  change({
                    accepted: event.target.checked,
                    acceptedCount: pendingReturns,
                  })
                }
              />
              {texts.pendingReturnsAccept}
            </label>
          </div>
        )}
      </div>
      <MoneyField
        id={`${base}-counted`}
        label={texts.counted}
        hint={texts.fields.counted}
        exampleLabel={texts.exampleLabel}
        value={counted}
        onChange={(value) => change({ counted: value })}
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
          onChange: (event) => change({ notes: event.target.value }),
        }}
      />
      <NoteLine
        note={note}
        texts={texts}
        onDismiss={() => change({ note: null })}
      />
      <Button
        icon={Lock}
        type="submit"
        disabled={busy}
        variant="primary"
        className="self-start"
      >
        {texts.close}
      </Button>
    </form>
  );
}

/** What the API said of the till of a store: its open shift and the cash returns to be paid. */
interface TillState {
  shift: Shift;
  pendingReturns: number;
}

/**
 * An open shift and its three parts. It is mounted anew for every shift, so nothing written in one
 * (a count, a ticked box, a half-made sale) reaches the next.
 *
 * @param opened - The shift, and the cash returns to be paid when it was read.
 * @param canSell - Whether «Vender» shows, as T1.1 decided.
 * @param onClosed - The shift was closed here: what to say.
 * @param onReplaced - Someone else closed it: the shift open now, or null.
 */
function OpenShift({
  texts,
  locale,
  store,
  opened,
  canSell,
  onClosed,
  onReplaced,
}: Readonly<{
  texts: PosTexts;
  locale: Locale;
  store: number | undefined;
  opened: TillState;
  canSell: boolean;
  onClosed: (message: string) => void;
  onReplaced: (now: TillState | null) => void;
}>) {
  const { shift } = opened;
  const prefix = useId();
  const [part, setPart] = useState<'sell' | 'cash' | 'close'>(
    canSell ? 'sell' : 'cash'
  );
  const [sale, setSale] = useState(EMPTY_SALE);
  const [movement, setMovement] = useState(EMPTY_MOVEMENT);
  const [closing, setClosing] = useState(EMPTY_CLOSE);
  const [pendingReturns, setPendingReturns] = useState(opened.pendingReturns);
  const { busy, send, isSending } = useOneSend();
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /**
   * Reads the till again in the background when «Cerrar caja» opens. A failure changes nothing: what
   * was typed stays and closing is still possible.
   */
  async function refresh() {
    const result = await readShift(store);
    // The shift may have been closed here meanwhile: this answer is older than that.
    if (!result.ok || !mounted.current) return;
    const { shift: now, pendingCashReturnsCount: count = 0 } = result.data;
    if (now?.id !== shift.id) {
      // A request on its way still has to say how it ended; the next one will find out.
      if (!isSending())
        onReplaced(now && { shift: now, pendingReturns: count });
      return;
    }
    setPendingReturns(count);
    setClosing((draft) =>
      count > draft.acceptedCount ? { ...draft, accepted: false } : draft
    );
  }

  function show(next: typeof part) {
    setPart(next);
    if (next === 'close') void refresh();
  }

  const shared = { texts, locale, busy, onSend: send };
  return (
    <>
      <p className="font-medium">
        {fill(texts.shiftOpen, { since: openedSince(shift.openedAt, locale) })}
      </p>
      <ConsoleTabs
        label={texts.tabsLabel}
        prefix={prefix}
        size="lg"
        tabs={[
          ...(canSell
            ? [['sell', texts.tabs.sell, ShoppingCart] as const]
            : []),
          ['cash', texts.tabs.cash, Banknote],
          ['close', texts.tabs.close, Lock],
        ]}
        open={part}
        onOpen={show}
      >
        {part === 'sell' && (
          <PosSale {...shared} store={store} draft={sale} onDraft={setSale} />
        )}
        {part === 'cash' && (
          <Movements
            {...shared}
            shift={shift}
            draft={movement}
            onDraft={setMovement}
          />
        )}
        {part === 'close' && (
          <CloseTill
            {...shared}
            shift={shift}
            pendingReturns={pendingReturns}
            saleStarted={sale.cart.length > 0}
            draft={closing}
            onDraft={setClosing}
            onClosed={onClosed}
          />
        )}
      </ConsoleTabs>
    </>
  );
}

/**
 * The till of one store, for whoever handles it (`pos:shift`): closed it only opens a shift, open it
 * shows its parts.
 *
 * @param texts - `account.pos` texts.
 * @param locale - Language of the page, for names and amounts.
 * @param store - The store, or none when the session did not say: the API then takes the only one
 *   the person reaches.
 * @param canSell - Whether the session also sells.
 * @param canShift - Whether it handles the till: always so here, and the gates ask for it.
 */
function Till({
  texts,
  locale,
  store,
  canSell,
  canShift,
}: Readonly<{
  texts: PosTexts;
  locale: Locale;
  store: number | undefined;
  canSell: boolean;
  canShift: boolean;
}>) {
  const [till, setTill] = useState<TillState | null | undefined>(undefined);
  const [note, setNote] = useState<NoticeState>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const open = Boolean(till);

  const load = useCallback(async () => {
    const result = await readShift(store);
    if (!result.ok) {
      setFailed(posFailureText(texts, result.reason));
      return;
    }
    const { shift, pendingCashReturnsCount: pendingReturns = 0 } = result.data;
    setTill(shift && { shift, pendingReturns });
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
      {till === undefined && failed === null && (
        <output className="block">{texts.loading}</output>
      )}
      {till === null && (
        <OpenTill
          texts={texts}
          locale={locale}
          store={store}
          onOpened={(shift) => {
            setNote({
              tone: 'success',
              text: fill(texts.opened, {
                amount: formatMoney(shift.openingCashMxnCents, 'MXN', locale),
              }),
            });
            setTill({ shift, pendingReturns: 0 });
          }}
        />
      )}
      {till && arePosShiftTabsVisible(canShift, open) && (
        <OpenShift
          key={till.shift.id}
          texts={texts}
          locale={locale}
          store={store}
          opened={till}
          canSell={isPosSellViewVisible(canSell, canShift, open)}
          onClosed={(message) => {
            setNote({ tone: 'success', text: message });
            setTill(null);
          }}
          onReplaced={(now) => {
            setNote({
              tone: 'error',
              text:
                now === null ? texts.closedElsewhere : texts.changedElsewhere,
            });
            setTill(now);
          }}
        />
      )}
    </>
  );
}

/**
 * The counter of whoever sells but does not handle the till (`pos:sell` alone): only the sale. The
 * state of the till is not theirs to read, so it is never asked; when it is closed the API says so,
 * and the message sends them to whoever opens it.
 */
function SellerCounter({
  texts,
  locale,
  store,
}: Readonly<{ texts: PosTexts; locale: Locale; store: number | undefined }>) {
  const [sale, setSale] = useState<SaleDraft>(EMPTY_SALE);
  const { busy, send } = useOneSend();
  return (
    <PosSale
      texts={{
        ...texts,
        errors: {
          ...texts.errors,
          POS_SHIFT_CLOSED_REJECT: texts.sellerTillClosed,
        },
      }}
      locale={locale}
      store={store}
      draft={sale}
      onDraft={setSale}
      busy={busy}
      onSend={send}
    />
  );
}

/**
 * The point of sale of `{area}pos/` (FC 076 F4, K-79): shown only to an account with `pos:sell` or
 * `pos:shift`, and only as a convenience, since the API refuses everyone else. With the till
 * closed it opens a shift; with it open it has three parts (FC 146): it sells from the shared stock
 * (cash with its change, or the Banorte terminal with the voucher data) and prints the receipt,
 * moves cash in and out, and closes with a blind count. Each permission shows its own parts. Each step says what it does while it runs and, once the API
 * answered, the amounts it recorded, until the cashier closes the notice (FC 100 F1). Whoever
 * works in several stores says in which one before seeing a till (FC 131): it is never guessed,
 * because the money of one drawer would be counted in another.
 *
 * @param texts - `account.pos` texts.
 * @param storeTexts - `account.locations.picker` texts.
 * @param locale - Language of the page, for names and amounts.
 * @param canSell - Whether the session holds `pos:sell`.
 * @param canShift - Whether it holds `pos:shift`.
 */
export function AccountPosConsole({
  texts,
  storeTexts,
  locale,
  canSell,
  canShift,
}: Readonly<{
  texts: PosTexts;
  storeTexts: StorePickerTexts;
  locale: Locale;
  canSell: boolean;
  canShift: boolean;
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
      {ready && !choosing && canShift && (
        <Till
          key={store}
          texts={texts}
          locale={locale}
          store={store}
          canSell={canSell}
          canShift={canShift}
        />
      )}
      {ready && !choosing && isPosSellViewVisible(canSell, canShift, false) && (
        <SellerCounter
          key={store}
          texts={texts}
          locale={locale}
          store={store}
        />
      )}
    </section>
  );
}
