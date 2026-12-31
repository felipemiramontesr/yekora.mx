'use client';

/**
 * The parts the panel's consoles share (FC 084 inventory, FC 085 pricing, FC 087 CRM): the open
 * page of a list that goes by cursor, what a list says while it arrives or fails, a table that
 * turns into cards where its columns do not fit, a write sent once per request and the tabs of a
 * console.
 *
 * @module
 */
import type { LucideIcon } from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ActionNotice } from '../ui/ActionNotice';
import type { CursorStack } from '../ui/CursorPager';

/** A page of a list as the API answers it. */
export interface Page<Row> {
  items: Row[];
  nextCursor: string | null;
  /** Its search stopped at the cap before the page filled (FC 105 T1.4). */
  truncated?: boolean;
}

/** A page, or why there is none. */
type Answer<Row, Reason> =
  { ok: true; data: Page<Row> } | { ok: false; reason: Reason };

/** How a list reads a refusal, and the notice of a cursor that is no longer valid. */
interface ListRefusals<Reason> {
  describe: (reason: Reason) => string;
  invalidCursor: string;
}

/**
 * The open page of one list. It asks again when the filters or the cursor change, ignores an
 * answer that arrives after a newer question, and goes back to the first page when the cursor is
 * no longer valid, keeping the notice that says so.
 *
 * @param ask - Asks the API for the page after a cursor.
 * @param stack - The cursors walked so far.
 * @param refusals - How a refusal reads, and the notice of a stale cursor.
 * @param filtersKey - The filters, as one string: a change asks again from the first page.
 * @returns The page, whether a newer one is on its way (the shown page stays meanwhile, FC 105
 *   F2), the error and the ways to reload or clear it.
 */
export function useListPage<Row, Reason>(
  ask: (cursor: string | undefined) => Promise<Answer<Row, Reason>>,
  stack: CursorStack,
  refusals: ListRefusals<Reason>,
  filtersKey: string
) {
  const [page, setPage] = useState<Page<Row> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(true);
  const latest = useRef(0);
  const { cursor } = stack;

  useEffect(() => {
    latest.current += 1;
    const mine = latest.current;
    setBusy(true);
    void ask(cursor).then((result) => {
      if (mine !== latest.current) return;
      setBusy(false);
      if (result.ok) {
        setPage(result.data);
        // The notice that sent the list back to its first page stays with that page.
        setError((shown) => (shown === refusals.invalidCursor ? shown : null));
        return;
      }
      setError(refusals.describe(result.reason));
      if (result.reason === 'INVALID_CURSOR') stack.reset();
    });
    // The question is named by its filters, its cursor and the reloads asked for, not by the
    // functions that ask it, which are new on every render.
  }, [filtersKey, cursor, round]);

  return {
    page,
    busy,
    error,
    reload: () => setRound((value) => value + 1),
    clear: () => {
      setPage(null);
      setError(null);
    },
  };
}

/**
 * What a list says while it arrives, when it failed and when nothing matches.
 *
 * @param loading - The words shown while it arrives.
 * @param empty - The words of an empty list.
 * @param error - Why it failed, or null.
 * @param page - The page, or null while it arrives.
 */
export function ListState({
  loading,
  empty,
  error,
  page,
}: Readonly<{
  loading: string;
  /** The words of an empty list; left out where the table says it itself (FC 105 F2). */
  empty?: string;
  error: string | null;
  page: Page<unknown> | null;
}>) {
  return (
    <>
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      {page === null && !error && <output className="block">{loading}</output>}
      {empty !== undefined && page?.items.length === 0 && <p>{empty}</p>}
    </>
  );
}

/** The answer of a write: what was saved, or why not. */
type WriteAnswer<T, Reason> =
  { ok: true; data: T } | { ok: false; reason: Reason };

/**
 * Sends a write once per request (FC 085 T2.7, FC 087 T2.7): the key is kept only to repeat
 * exactly what got no answer (offline or a timeout), so nothing is done twice; any answer, or any
 * edit, starts a new request with a new key.
 *
 * @param describe - The words of a refusal.
 * @returns The error and whether it waits, and the ways to send, fail, close the error and mark
 *   an edit.
 */
export function useKeyedWrite<Reason>(describe: (reason: Reason) => string) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unanswered = useRef<string | null>(null);
  return {
    error,
    busy,
    fail: (text: string) => setError(text),
    dismiss: () => setError(null),
    edited: () => {
      unanswered.current = null;
    },
    async send<T>(
      run: (key: string) => Promise<WriteAnswer<T, Reason>>
    ): Promise<T | null> {
      setError(null);
      setBusy(true);
      const key = unanswered.current ?? crypto.randomUUID();
      const result = await run(key);
      setBusy(false);
      const lost =
        !result.ok &&
        (result.reason === 'offline' || result.reason === 'timeout');
      unanswered.current = lost ? key : null;
      if (result.ok) return result.data;
      setError(describe(result.reason));
      return null;
    },
  };
}

/**
 * What a keyed write says while it waits, and its refusal (FC 100 F2): the pending notice names
 * what is being saved; the error can be closed.
 *
 * @param write - The write: whether it waits, its error and how to close it.
 * @param working - What is being saved, by name.
 * @param dismissLabel - Accessible name of the close button.
 */
export function WriteNotice({
  write,
  working,
  dismissLabel,
}: Readonly<{
  write: Pick<ReturnType<typeof useKeyedWrite>, 'busy' | 'error' | 'dismiss'>;
  working: string;
  dismissLabel: string;
}>) {
  if (write.busy) {
    return (
      <ActionNotice
        tone="pending"
        message={working}
        dismissLabel={dismissLabel}
        onDismiss={write.dismiss}
      />
    );
  }
  return write.error ? (
    <ActionNotice
      tone="error"
      message={write.error}
      dismissLabel={dismissLabel}
      onDismiss={write.dismiss}
    />
  ) : null;
}

/** Where a key takes the focus from a tab, by its place and the last place of the list. */
const TAB_KEYS: Readonly<
  Record<string, ((at: number, last: number) => number) | undefined>
> = {
  ArrowLeft: (at, last) => (at === 0 ? last : at - 1),
  ArrowRight: (at, last) => (at === last ? 0 : at + 1),
  Home: () => 0,
  End: (_at, last) => last,
};

/** The look of the tabs by size: `lg` shares the row in big equal parts (FC 146). */
const TAB_SIZES = {
  md: { list: 'flex flex-wrap gap-2', tab: 'px-4' },
  lg: {
    list: 'flex gap-2',
    tab: 'min-h-16 flex-1 flex-col justify-center gap-1 px-2 text-center font-semibold sm:flex-row sm:gap-2 sm:text-lg',
  },
} as const;

/**
 * The tabs of a console: a tab list whose open tab is marked, and the panel it controls. With the
 * keyboard the list is one stop: the left and right arrows, Home and End move the focus and open the
 * tab it lands on (WAI-ARIA tabs, FC 146). A key with Alt, Ctrl or Meta is the browser's.
 *
 * @param label - The name of the tab list.
 * @param prefix - What the ids of the tabs and the panel start with.
 * @param tabs - Each tab's name, its words and, if it has one, its decorative icon.
 * @param open - The open tab.
 * @param onOpen - Opens a tab.
 * @param size - `md` by default; `lg` for the few parts of a whole screen.
 * @param children - The open tab's panel.
 */
export function ConsoleTabs<Name extends string>({
  label,
  prefix,
  tabs,
  open,
  onOpen,
  size = 'md',
  children,
}: Readonly<{
  label: string;
  prefix: string;
  tabs: readonly (readonly [Name, string, LucideIcon?])[];
  open: Name;
  onOpen: (name: Name) => void;
  size?: keyof typeof TAB_SIZES;
  children: ReactNode;
}>) {
  const look = TAB_SIZES[size];

  function move(event: KeyboardEvent<HTMLButtonElement>, at: number) {
    const target = TAB_KEYS[event.key]?.(at, tabs.length - 1);
    if (target === undefined || event.altKey || event.ctrlKey || event.metaKey)
      return;
    event.preventDefault();
    const list = event.currentTarget.parentElement as HTMLElement;
    (list.children[target] as HTMLElement).focus();
    onOpen(tabs[target][0]);
  }

  return (
    <>
      <div role="tablist" aria-label={label} className={look.list}>
        {tabs.map(([name, text, Icon], at) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`${prefix}-tab-${name}`}
            aria-selected={open === name}
            aria-controls={`${prefix}-panel-${name}`}
            tabIndex={open === name ? 0 : -1}
            onClick={() => onOpen(name)}
            onKeyDown={(event) => move(event, at)}
            className={`tap-target rounded-lg ${look.tab} ${open === name ? 'bg-petroleo text-marfil' : 'border border-petroleo/40'}`}
          >
            {Icon && (
              <Icon
                aria-hidden="true"
                focusable="false"
                size={20}
                className="shrink-0"
              />
            )}
            {text}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${prefix}-panel-${open}`}
        aria-labelledby={`${prefix}-tab-${open}`}
      >
        {children}
      </div>
    </>
  );
}
