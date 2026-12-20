'use client';

import {
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  Rocket,
  X,
} from 'lucide-react';
import { type FocusEvent, useEffect, useRef, useState } from 'react';
import { Button } from './Button';

/** How an action stands: still running, confirmed by the server, or refused. */
type NoticeTone = 'pending' | 'success' | 'error';

/** What a console keeps to show after an action: its tone and its words. */
export type NoticeState = { tone: NoticeTone; text: string } | null;

/** What may be done next from a notice, beside closing it (FC 116). */
export interface NoticeAction {
  /** The words of the button. */
  label: string;
  /** What it does. */
  onClick: () => void;
  /** It cannot run right now. */
  disabled?: boolean;
}

/** The least time a confirmation stays on screen before it closes itself (FC 100 T2.2). */
const SUCCESS_DISMISS_MS = 8000;

/** Props of {@link ActionNotice}. */
interface ActionNoticeProps {
  /** How the action stands. */
  tone: NoticeTone;
  /** What happened, and to whom or what: never a bare «Listo». */
  message: string;
  /** Accessible name of the close button, in the page's language. */
  dismissLabel: string;
  /** Closes the notice: by its button, or a confirmation once its time is up. */
  onDismiss: () => void;
  /**
   * How long a confirmation stays before it closes itself; `null` keeps it until the person
   * closes it (a folio or an order number to copy). Errors never close by themselves.
   */
  autoDismissMs?: number | null;
  /** What may be done next, offered only with a confirmation and outside the live region. */
  action?: NoticeAction;
}

const TONES = {
  pending: {
    Icon: LoaderCircle,
    frame: 'border-petroleo/30 bg-white text-petroleo',
    icon: 'motion-safe:animate-spin',
  },
  success: {
    Icon: CircleCheck,
    frame: 'border-ocre bg-marfil text-petroleo',
    icon: '',
  },
  error: {
    Icon: CircleAlert,
    frame: 'border-red-800 bg-red-50 text-red-800',
    icon: '',
  },
} as const;

/**
 * Brings a notice into view when it appeared outside of it, without motion for whoever asked the
 * system for less (FC 100 O7). `block: 'nearest'` leaves a notice already in view where it is, and
 * the `scroll-margin-top` of the content (app/globals.css) keeps it clear of the sticky header
 * (FC 103 F0).
 *
 * FC 103 T1.2 · `RevealScrollAllowed ⟺ U ∧ V`: U, the notice comes from `pending` (the trace of an
 * action of the person; a notice born as an error or a confirmation, as a failed read on load is,
 * never moves the page); V, the browser can scroll it into view.
 *
 * @param node - The notice.
 * @param fromPending - U: the tone before this one was `pending`.
 */
function reveal(node: HTMLElement | null, fromPending: boolean): void {
  if (!fromPending) return;
  if (!node || typeof node.scrollIntoView !== 'function') return;
  const reduce =
    typeof globalThis.matchMedia === 'function' &&
    globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
  node.scrollIntoView({
    behavior: reduce ? 'auto' : 'smooth',
    block: 'nearest',
  });
}

/**
 * The one notice of the result of an action (FC 100 F0, T1.2, T2.2): it says what happened and
 * to whom, with the store's palette, an icon for each tone and AA contrast.
 *
 * - `pending` and `success` speak through a native `<output>`, which is a polite live region by
 *   itself (Sonar S6819 asks for the element, not `role="status"`).
 * - `error` speaks through `role="alert"`, which has no native element, and never closes alone.
 * - A confirmation closes itself after {@link SUCCESS_DISMISS_MS} unless the pointer or the focus
 *   rests on it; the time starts again when they leave.
 * - The close button sits outside the live region, so only the message is announced.
 * - It scrolls into view only when an action ends: from `pending` to a result (FC 103 T1.2).
 *
 * Only text reaches the page: no markup is ever built from the message.
 *
 * @param tone - How the action stands.
 * @param message - What happened, and to whom or what.
 * @param dismissLabel - Accessible name of the close button.
 * @param onDismiss - Closes the notice.
 * @param autoDismissMs - How long a confirmation stays; `null` keeps it until it is closed.
 * @param action - What may be done next, offered beside a confirmation.
 */
export function ActionNotice({
  tone,
  message,
  dismissLabel,
  onDismiss,
  autoDismissMs = SUCCESS_DISMISS_MS,
  action,
}: Readonly<ActionNoticeProps>) {
  const box = useRef<HTMLDivElement>(null);
  // FC 103 T1.2: the tone the notice had before, so only a result of `pending` is brought into view.
  const before = useRef<NoticeTone | null>(null);
  const [held, setHeld] = useState(false);
  const { Icon, frame, icon } = TONES[tone];

  useEffect(() => {
    reveal(box.current, tone !== 'pending' && before.current === 'pending');
    before.current = tone;
  }, [tone, message]);

  useEffect(() => {
    if (tone !== 'success' || autoDismissMs === null || held) return;
    const timer = setTimeout(onDismiss, autoDismissMs);
    return () => clearTimeout(timer);
  }, [tone, message, autoDismissMs, held, onDismiss]);

  /** The focus left the notice altogether, not only moved inside it. */
  function release(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setHeld(false);
  }

  return (
    <div
      ref={box}
      data-notice={tone}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={release}
      className={`flex items-start gap-3 rounded-lg border-l-4 px-4 py-3 ${frame}`}
    >
      <Icon aria-hidden="true" className={`mt-0.5 size-5 shrink-0 ${icon}`} />
      {tone === 'error' ? (
        <div role="alert" className="flex-1 font-medium">
          {message}
        </div>
      ) : (
        <output className="block flex-1 font-medium">{message}</output>
      )}
      {tone === 'success' && action && (
        <Button
          icon={Rocket}
          type="button"
          onClick={action.onClick}
          disabled={action.disabled}
          size="sm"
          className="-my-2"
        >
          {action.label}
        </Button>
      )}
      {tone !== 'pending' && (
        <Button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          variant="ghost"
          size="sm"
          className="-my-2 -mr-2"
        >
          <X aria-hidden="true" className="size-5" />
        </Button>
      )}
    </div>
  );
}

/**
 * The place of a console's notice (FC 100 F2): nothing while there is none, else the
 * {@link ActionNotice} of its tone and words.
 *
 * @param notice - What to say, or null.
 * @param dismissLabel - Accessible name of the close button.
 * @param onDismiss - Closes the notice.
 * @param autoDismissMs - How long a confirmation stays; `null` keeps it until it is closed.
 * @param action - What may be done next, offered beside a confirmation.
 */
export function NoticeSlot({
  notice,
  dismissLabel,
  onDismiss,
  autoDismissMs,
  action,
}: Readonly<
  { notice: NoticeState } & Omit<ActionNoticeProps, 'tone' | 'message'>
>) {
  if (notice === null) return null;
  return (
    <ActionNotice
      tone={notice.tone}
      message={notice.text}
      dismissLabel={dismissLabel}
      onDismiss={onDismiss}
      action={action}
      {...(autoDismissMs === undefined ? {} : { autoDismissMs })}
    />
  );
}
